const fs = require('fs');
const path = require('path');
const Product = require('../models/Product');
const SiteSetting = require('../models/SiteSetting');
const { isEbayConfigured, searchEbayComparables } = require('./ebayBrowseService');

const SETTINGS_KEY = 'price_finder_settings';

const DEFAULT_SETTINGS = {
    marketplaceId: 'EBAY_US',
    currency: 'USD',
    destinationZip: '10001',
    targetProfitMarginPct: 25,
    marketplaceFeePct: 13,
    shippingCost: 0,
    packagingCost: 0,
    additionalFixedCosts: 0,
    pricingStrategy: 'match_median', // 'match_median' | 'undercut_median' | 'custom'
    undercutAmountUsd: 1,
    cacheTtlHours: 6,
    exchangeRates: {
        USD: 1,
        EUR: 1.08,
        GBP: 1.27,
        CNY: 0.14,
        INR: 0.012,
        CAD: 0.73,
    },
};

async function getPriceFinderSettings() {
    const doc = await SiteSetting.findOne({ key: SETTINGS_KEY }).lean();
    const saved = doc?.value || {};
    return {
        ...DEFAULT_SETTINGS,
        ...saved,
        exchangeRates: {
            ...DEFAULT_SETTINGS.exchangeRates,
            ...(saved.exchangeRates || {}),
        },
        ebayConfigured: isEbayConfigured(),
        aiConfigured: Boolean(process.env.GEMINI_API_KEY),
    };
}

async function updatePriceFinderSettings(updates = {}) {
    const current = await getPriceFinderSettings();
    const next = {
        marketplaceId: 'EBAY_US',
        currency: 'USD',
        destinationZip: String(updates.destinationZip ?? current.destinationZip).trim() || '10001',
        targetProfitMarginPct: Math.max(0, Math.min(85, Number(updates.targetProfitMarginPct ?? current.targetProfitMarginPct))),
        marketplaceFeePct: Math.max(0, Math.min(50, Number(updates.marketplaceFeePct ?? current.marketplaceFeePct))),
        shippingCost: Math.max(0, Number(updates.shippingCost ?? current.shippingCost) || 0),
        packagingCost: Math.max(0, Number(updates.packagingCost ?? current.packagingCost) || 0),
        additionalFixedCosts: Math.max(0, Number(updates.additionalFixedCosts ?? current.additionalFixedCosts) || 0),
        pricingStrategy: ['match_median', 'undercut_median', 'custom'].includes(updates.pricingStrategy)
            ? updates.pricingStrategy
            : current.pricingStrategy,
        undercutAmountUsd: Math.max(0, Number(updates.undercutAmountUsd ?? current.undercutAmountUsd) || 0),
        cacheTtlHours: Math.max(1, Math.min(6, Number(updates.cacheTtlHours ?? current.cacheTtlHours) || 6)),
        exchangeRates: {
            ...current.exchangeRates,
            ...(updates.exchangeRates && typeof updates.exchangeRates === 'object' ? updates.exchangeRates : {}),
        },
    };

    await SiteSetting.findOneAndUpdate(
        { key: SETTINGS_KEY },
        { key: SETTINGS_KEY, value: next },
        { upsert: true, new: true }
    );
    return getPriceFinderSettings();
}

async function loadImageAsBase64(imageUrl) {
    if (!imageUrl) return null;
    try {
        if (imageUrl.startsWith('http://') || imageUrl.startsWith('https://')) {
            const res = await fetch(imageUrl);
            if (!res.ok) return null;
            const buf = Buffer.from(await res.arrayBuffer());
            const mimeType = res.headers.get('content-type') || 'image/jpeg';
            return { base64: buf.toString('base64'), mimeType };
        }
        const rel = imageUrl.replace(/^\/+/, '');
        const localPath = path.resolve(__dirname, '../../', rel);
        if (fs.existsSync(localPath)) {
            const ext = path.extname(localPath).toLowerCase();
            const mimeMap = { '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };
            return {
                base64: fs.readFileSync(localPath).toString('base64'),
                mimeType: mimeMap[ext] || 'image/jpeg',
            };
        }
    } catch {
        return null;
    }
    return null;
}

async function identifyProductWithAI(product, imageObj) {
    if (!process.env.GEMINI_API_KEY) {
        return {
            exactName: product.name,
            brand: product.brand || '',
            modelNumber: product.model_number || '',
            gtin: product.gtin || '',
            specifications: product.specifications || '',
            condition: product.condition || 'New',
            color: product.color || '',
            size: product.size || '',
            variant: product.variant || '',
            searchQuery: [product.brand, product.model_number, product.name].filter(Boolean).join(' ').trim(),
            confidence: product.identification_confidence || 50,
        };
    }

    const model = process.env.GEMINI_VISION_MODEL || 'gemini-3.5-flash-lite';
    const prompt = `You are a US e-commerce product identification specialist.
Existing product context:
- Name: ${product.name || ''}
- Category: ${product.category || ''}
- Brand: ${product.brand || ''}
- Description: ${product.description || ''}

Inspect the product image and context and return ONLY valid JSON:
{
  "exactName": "Precise US product name",
  "brand": "Only if clearly identifiable, else empty string",
  "modelNumber": "Only if clearly visible/known, else empty string",
  "gtin": "Only if barcode/UPC/GTIN is visibly readable, else empty string",
  "specifications": "Visible specs only (never invent)",
  "condition": "New",
  "color": "Visible color",
  "size": "Only if clearly identifiable, else empty string",
  "variant": "Only if clearly identifiable, else empty string",
  "searchQuery": "Best concise US eBay Browse search query (brand + model + item type)",
  "confidence": 85
}`;

    const parts = [{ text: prompt }];
    if (imageObj?.base64) {
        parts.push({ inline_data: { mime_type: imageObj.mimeType, data: imageObj.base64 } });
    }

    const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts }],
                generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
            }),
        }
    );

    if (!res.ok) {
        throw new Error(`AI identification failed (${res.status})`);
    }
    const data = await res.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const cleaned = raw.trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned);

    return {
        exactName: String(parsed.exactName || product.name || '').trim(),
        brand: String(parsed.brand || product.brand || '').trim(),
        modelNumber: String(parsed.modelNumber || product.model_number || '').trim(),
        gtin: String(parsed.gtin || product.gtin || '').trim(),
        specifications: String(parsed.specifications || product.specifications || '').trim(),
        condition: String(parsed.condition || product.condition || 'New').trim(),
        color: String(parsed.color || product.color || '').trim(),
        size: String(parsed.size || product.size || '').trim(),
        variant: String(parsed.variant || product.variant || '').trim(),
        searchQuery: String(parsed.searchQuery || [parsed.brand, parsed.modelNumber, product.name].filter(Boolean).join(' ')).trim(),
        confidence: Math.min(100, Math.max(0, Number(parsed.confidence) || 0)),
    };
}

function computeMedian(values) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 0) {
        return Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2));
    }
    return Number(sorted[mid].toFixed(2));
}

function calculatePricingMetrics(product, settings, marketMedianOverride = null) {
    const marketMedian = marketMedianOverride !== null ? marketMedianOverride : (Number(product.market_price_median) || 0);
    const hasVerifiedCost = product.supplier_cost_status && product.supplier_cost_status !== 'MISSING' && Number(product.price) > 0;
    const supplierCost = hasVerifiedCost ? Number(product.price) : 0;
    const allocatedShipping = Number(product.allocated_shipping_cost ?? settings.shippingCost ?? 0);
    const otherLanded = Number(product.other_landed_costs ?? 0);
    const landedCost = hasVerifiedCost ? Number((supplierCost + allocatedShipping + otherLanded).toFixed(2)) : 0;

    const fixedSellingCosts = Number((Number(settings.packagingCost || 0) + Number(settings.additionalFixedCosts || 0)).toFixed(2));
    const pctFees = Number(settings.marketplaceFeePct || 0) / 100;
    const targetMargin = Number(settings.targetProfitMarginPct || 0) / 100;
    const denom = Math.max(0.05, 1 - pctFees - targetMargin);

    const minimumViableSellingPrice = hasVerifiedCost
        ? Number(((landedCost + fixedSellingCosts) / denom).toFixed(2))
        : 0;

    let recommendedSellingPrice = 0;
    if (marketMedian > 0) {
        if (settings.pricingStrategy === 'undercut_median') {
            recommendedSellingPrice = Number(Math.max(0.01, marketMedian - Number(settings.undercutAmountUsd || 1)).toFixed(2));
        } else if (settings.pricingStrategy === 'custom' && Number(product.selling_price) > 0) {
            recommendedSellingPrice = Number(product.selling_price);
        } else {
            recommendedSellingPrice = marketMedian;
        }
    } else if (minimumViableSellingPrice > 0) {
        recommendedSellingPrice = minimumViableSellingPrice;
    }

    let priceWarning = '';
    let reviewStatus = product.price_review_status || 'UNVERIFIED';

    if (hasVerifiedCost && marketMedian > 0 && marketMedian < minimumViableSellingPrice) {
        priceWarning = 'Not profitable at current market price.';
        reviewStatus = 'NOT_PROFITABLE';
    } else if (!hasVerifiedCost) {
        priceWarning = 'Supplier cost is MISSING.';
        if (reviewStatus === 'APPROVED') reviewStatus = 'NEEDS_REVIEW';
    } else if (reviewStatus !== 'APPROVED') {
        reviewStatus = 'NEEDS_REVIEW';
    }

    const activeSelling = Number(product.selling_price) > 0 ? Number(product.selling_price) : recommendedSellingPrice;
    const expectedGrossProfit = hasVerifiedCost && activeSelling > 0
        ? Number((activeSelling - landedCost).toFixed(2))
        : 0;

    return {
        hasVerifiedCost,
        landedCost,
        minimumViableSellingPrice,
        recommendedSellingPrice,
        expectedGrossProfit,
        priceWarning,
        reviewStatus,
    };
}

async function researchProductMarketPrice(productId, { forceRefresh = false } = {}) {
    const product = await Product.findById(productId);
    if (!product || product.isDeleted) {
        throw new Error('Product not found');
    }

    const settings = await getPriceFinderSettings();
    const cacheMs = (settings.cacheTtlHours || 6) * 60 * 60 * 1000;

    if (!forceRefresh && product.market_price_checked_at && (Date.now() - new Date(product.market_price_checked_at).getTime()) < cacheMs && product.market_price_comparables_count > 0) {
        return { product, cached: true };
    }

    const imageObj = await loadImageAsBase64(product.image);
    const idInfo = await identifyProductWithAI(product, imageObj);

    if (idInfo.brand && !product.brand) product.brand = idInfo.brand;
    if (idInfo.modelNumber) product.model_number = idInfo.modelNumber;
    if (idInfo.gtin) product.gtin = idInfo.gtin;
    if (idInfo.specifications) product.specifications = idInfo.specifications;
    if (idInfo.condition) product.condition = idInfo.condition;
    if (idInfo.color) product.color = idInfo.color;
    if (idInfo.size) product.size = idInfo.size;
    if (idInfo.variant) product.variant = idInfo.variant;
    product.identification_confidence = idInfo.confidence;

    const ebayResult = await searchEbayComparables({
        query: idInfo.searchQuery || product.name,
        gtin: product.gtin,
        imageBase64: imageObj?.base64,
        destinationZip: settings.destinationZip,
        limit: 20,
    });

    const totals = ebayResult.comparables.map((c) => c.totalCost).filter((n) => n > 0);
    const minPrice = totals.length ? Math.min(...totals) : 0;
    const maxPrice = totals.length ? Math.max(...totals) : 0;
    const medianPrice = computeMedian(totals);

    // Combined confidence: AI identification confidence + sample size confidence
    const sampleScore = Math.min(100, Math.round((ebayResult.comparables.length / 10) * 100));
    const priceConfidence = Math.round((idInfo.confidence * 0.5) + (sampleScore * 0.5));

    const metrics = calculatePricingMetrics(product, settings, medianPrice);

    product.market_price = medianPrice;
    product.market_price_currency = 'USD';
    product.market_price_min = minPrice;
    product.market_price_max = maxPrice;
    product.market_price_median = medianPrice;
    product.market_price_comparables_count = ebayResult.comparables.length;
    product.market_price_source = ebayResult.marketplace;
    product.market_price_checked_at = new Date();
    product.recommended_selling_price = metrics.recommendedSellingPrice;
    product.minimum_viable_selling_price = metrics.minimumViableSellingPrice;
    product.market_comparables = ebayResult.comparables;
    product.price_confidence = priceConfidence;
    product.price_review_status = metrics.reviewStatus;
    product.price_warning = metrics.priceWarning;

    product.market_price_history = [
        {
            checkedAt: product.market_price_checked_at,
            source: ebayResult.marketplace,
            minPrice,
            maxPrice,
            medianPrice,
            recommendedSellingPrice: metrics.recommendedSellingPrice,
            comparablesCount: ebayResult.comparables.length,
            confidence: priceConfidence,
        },
        ...(product.market_price_history || []).slice(0, 19),
    ];

    await product.save();
    return { product, cached: false, searchMethod: ebayResult.searchMethod };
}

async function updateSupplierCost(productId, { cost, currency = 'USD', source = 'Admin Entry', allocatedShipping = 0, otherLandedCosts = 0 }) {
    const product = await Product.findById(productId);
    if (!product || product.isDeleted) {
        throw new Error('Product not found');
    }

    const settings = await getPriceFinderSettings();
    const upperCurrency = String(currency || 'USD').toUpperCase();
    const rate = Number(settings.exchangeRates?.[upperCurrency] ?? 1);
    const originalCost = Math.max(0, Number(cost) || 0);
    if (originalCost <= 0) {
        throw new Error('Supplier cost must be greater than 0');
    }

    const usdCost = Number((originalCost * rate).toFixed(2));
    product.price = usdCost;
    product.supplier_cost_original = originalCost;
    product.supplier_cost_currency = upperCurrency;
    product.supplier_cost_exchange_rate = rate;
    product.supplier_cost_converted_at = new Date();
    product.supplier_cost_source = String(source || 'Admin Entry').trim();
    product.supplier_cost_status = 'VERIFIED';
    product.allocated_shipping_cost = Math.max(0, Number(allocatedShipping) || 0);
    product.other_landed_costs = Math.max(0, Number(otherLandedCosts) || 0);

    const metrics = calculatePricingMetrics(product, settings);
    product.minimum_viable_selling_price = metrics.minimumViableSellingPrice;
    product.recommended_selling_price = metrics.recommendedSellingPrice;
    product.price_warning = metrics.priceWarning;
    product.price_review_status = metrics.reviewStatus;
    if (Number(product.selling_price) > 0) {
        product.profit = Number((Number(product.selling_price) - metrics.landedCost).toFixed(2));
    }

    await product.save();
    return product;
}

async function approveProductPrice(productId, { sellingPrice, publish = false }) {
    const product = await Product.findById(productId);
    if (!product || product.isDeleted) {
        throw new Error('Product not found');
    }
    if (product.supplier_cost_status === 'MISSING' || Number(product.price) <= 0) {
        throw new Error('Cannot approve selling price while supplier cost is MISSING');
    }

    const settings = await getPriceFinderSettings();
    const finalSelling = Number(sellingPrice ?? product.recommended_selling_price ?? product.selling_price) || 0;
    if (finalSelling <= 0) {
        throw new Error('Selling price must be greater than 0');
    }

    const metrics = calculatePricingMetrics(product, settings);
    if (finalSelling < metrics.minimumViableSellingPrice) {
        product.price_review_status = 'NOT_PROFITABLE';
        product.price_warning = 'Not profitable at current market price.';
        await product.save();
        throw new Error(`Selling price $${finalSelling} is below Minimum Viable Selling Price ($${metrics.minimumViableSellingPrice}). Not profitable.`);
    }

    product.selling_price = Number(finalSelling.toFixed(2));
    product.profit = Number((product.selling_price - metrics.landedCost).toFixed(2));
    product.price_review_status = 'APPROVED';
    product.price_warning = '';
    if (publish) {
        product.status = 1;
    }

    await product.save();
    return product;
}

async function bulkFindPrices({ productIds, forceRefresh = false, batchSize = 10 } = {}) {
    const query = { isDeleted: { $ne: true } };
    if (Array.isArray(productIds) && productIds.length > 0) {
        query._id = { $in: productIds };
    }
    const products = await Product.find(query).select('_id name market_price_checked_at market_price_comparables_count').limit(Math.min(50, Math.max(1, Number(batchSize) || 10)));

    let checked = 0;
    let cached = 0;
    let failed = 0;
    const errors = [];

    for (const p of products) {
        try {
            const res = await researchProductMarketPrice(p._id, { forceRefresh });
            if (res.cached) cached++;
            else checked++;
        } catch (err) {
            failed++;
            errors.push({ productId: p._id, name: p.name, error: err.message });
        }
    }

    return { totalInBatch: products.length, checked, cached, failed, errors };
}

module.exports = {
    getPriceFinderSettings,
    updatePriceFinderSettings,
    researchProductMarketPrice,
    updateSupplierCost,
    approveProductPrice,
    bulkFindPrices,
};
