const asyncHandler = require('express-async-handler');
const Product = require('../models/Product');
const {
    getPriceFinderSettings,
    updatePriceFinderSettings,
    researchProductMarketPrice,
    updateSupplierCost,
    approveProductPrice,
    bulkFindPrices,
} = require('../services/priceFinderService');

const getSettings = asyncHandler(async (req, res) => {
    const settings = await getPriceFinderSettings();
    res.json({ success: true, settings });
});

const saveSettings = asyncHandler(async (req, res) => {
    const settings = await updatePriceFinderSettings(req.body || {});
    res.json({ success: true, settings });
});

const listProductsForPricing = asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || 'all');

    const query = { isDeleted: { $ne: true } };
    if (status && status !== 'all') {
        query.price_review_status = status;
    }
    if (search) {
        const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        query.$or = [{ name: regex }, { brand: regex }, { category: regex }, { model_number: regex }, { gtin: regex }];
    }

    const [total, products, settings, uncheckedCount] = await Promise.all([
        Product.countDocuments(query),
        Product.find(query).sort({ market_price_checked_at: 1, createdAt: -1 }).skip((page - 1) * limit).limit(limit),
        getPriceFinderSettings(),
        Product.countDocuments({ isDeleted: { $ne: true }, market_price_checked_at: null }),
    ]);

    res.json({
        success: true,
        products,
        settings,
        uncheckedCount,
        pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 },
    });
});

const researchSingleProduct = asyncHandler(async (req, res) => {
    const { forceRefresh = false } = req.body || {};
    const result = await researchProductMarketPrice(req.params.id, { forceRefresh: Boolean(forceRefresh) });
    res.json({ success: true, ...result });
});

const saveSupplierCost = asyncHandler(async (req, res) => {
    const product = await updateSupplierCost(req.params.id, req.body || {});
    res.json({ success: true, product });
});

const approvePrice = asyncHandler(async (req, res) => {
    const product = await approveProductPrice(req.params.id, req.body || {});
    res.json({ success: true, product });
});

const bulkResearch = asyncHandler(async (req, res) => {
    const { productIds, forceRefresh = false, batchSize = 10 } = req.body || {};
    const result = await bulkFindPrices({ productIds, forceRefresh: Boolean(forceRefresh), batchSize });
    res.json({ success: true, ...result });
});

module.exports = {
    getSettings,
    saveSettings,
    listProductsForPricing,
    researchSingleProduct,
    saveSupplierCost,
    approvePrice,
    bulkResearch,
};
