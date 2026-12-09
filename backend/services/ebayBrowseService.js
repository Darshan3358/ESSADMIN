const EBAY_BASE_URL = 'https://api.ebay.com';

let cachedToken = null;
let tokenExpiry = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isEbayConfigured() {
    return Boolean(process.env.EBAY_CLIENT_ID && process.env.EBAY_CLIENT_SECRET);
}

async function getEbayToken() {
    if (!isEbayConfigured()) {
        throw new Error('eBay API credentials missing. Set EBAY_CLIENT_ID and EBAY_CLIENT_SECRET in backend/.env');
    }
    if (cachedToken && Date.now() < tokenExpiry) {
        return cachedToken;
    }

    const credentials = Buffer.from(
        `${process.env.EBAY_CLIENT_ID}:${process.env.EBAY_CLIENT_SECRET}`
    ).toString('base64');

    const response = await fetch(`${EBAY_BASE_URL}/identity/v1/oauth2/token`, {
        method: 'POST',
        headers: {
            Authorization: `Basic ${credentials}`,
            'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
            grant_type: 'client_credentials',
            scope: 'https://api.ebay.com/oauth/api_scope',
        }),
    });

    if (!response.ok) {
        const text = await response.text();
        throw new Error(`eBay authentication failed (${response.status}): ${text.slice(0, 250)}`);
    }

    const data = await response.json();
    cachedToken = data.access_token;
    tokenExpiry = Date.now() + Math.max(60, (data.expires_in || 7200) - 60) * 1000;
    return cachedToken;
}

function buildEbayHeaders(token, destinationZip = '10001') {
    const marketplaceId = process.env.EBAY_MARKETPLACE_ID || 'EBAY_US';
    const cleanZip = String(destinationZip || '10001').replace(/[^0-9A-Za-z-]/g, '') || '10001';
    return {
        Authorization: `Bearer ${token}`,
        'X-EBAY-C-MARKETPLACE-ID': marketplaceId,
        'X-EBAY-C-ENDUSERCTX': `contextualLocation=country%3DUS%2Czip%3D${encodeURIComponent(cleanZip)}`,
    };
}

async function fetchWithRetry(url, options, maxRetries = 3) {
    let lastErr;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            const res = await fetch(url, options);
            if (res.status === 429 || res.status >= 500) {
                const txt = await res.text();
                throw new Error(`eBay API ${res.status}: ${txt.slice(0, 200)}`);
            }
            return res;
        } catch (err) {
            lastErr = err;
            if (attempt < maxRetries) {
                await sleep(800 * Math.pow(2, attempt - 1));
            }
        }
    }
    throw lastErr;
}

function normalizeEbaySummary(item) {
    const priceVal = Number(item?.price?.value || 0);
    const currency = item?.price?.currency || 'USD';
    let shippingCost = 0;
    if (Array.isArray(item?.shippingOptions) && item.shippingOptions.length > 0) {
        const opt = item.shippingOptions[0];
        if (opt?.shippingCostType === 'FIXED' && opt?.shippingCost?.value !== undefined) {
            shippingCost = Number(opt.shippingCost.value) || 0;
        }
    }
    const totalCost = Number((priceVal + shippingCost).toFixed(2));
    return {
        itemId: item.itemId || '',
        title: item.title || '',
        price: Number(priceVal.toFixed(2)),
        shippingCost: Number(shippingCost.toFixed(2)),
        totalCost,
        currency,
        condition: item.condition || 'Unspecified',
        itemWebUrl: item.itemWebUrl || '',
        imageUrl: item?.image?.imageUrl || '',
    };
}

/**
 * Filter out non-USD listings, accessory-only mismatches, and IQR price outliers.
 */
function filterAndRankComparables(listings, referenceTitle = '') {
    const usdOnly = listings.filter((l) => l.currency === 'USD' && l.totalCost > 0 && l.itemWebUrl);
    if (usdOnly.length === 0) return [];

    // Exclude obvious accessory-only listings when searching for a main product
    const accessoryWords = ['case only', 'box only', 'manual only', 'replacement cable', 'charger only', 'strap only', 'empty box'];
    const refLower = referenceTitle.toLowerCase();
    const cleaned = usdOnly.filter((l) => {
        const t = l.title.toLowerCase();
        return !accessoryWords.some((w) => t.includes(w) && !refLower.includes(w));
    });

    const pool = cleaned.length >= 3 ? cleaned : usdOnly;
    if (pool.length < 4) return pool;

    // IQR outlier removal on totalCost
    const sorted = [...pool].sort((a, b) => a.totalCost - b.totalCost);
    const q1 = sorted[Math.floor(sorted.length * 0.25)].totalCost;
    const q3 = sorted[Math.floor(sorted.length * 0.75)].totalCost;
    const iqr = q3 - q1;
    const lower = Math.max(0, q1 - 1.5 * iqr);
    const upper = q3 + 1.5 * iqr;

    const inliers = sorted.filter((l) => l.totalCost >= lower && l.totalCost <= upper);
    return inliers.length > 0 ? inliers : sorted;
}

async function searchEbayComparables({ query, gtin, imageBase64, destinationZip = '10001', limit = 20 }) {
    const token = await getEbayToken();
    const headers = buildEbayHeaders(token, destinationZip);
    const safeLimit = Math.min(20, Math.max(1, Number(limit) || 20));
    const filter = 'buyingOptions:{FIXED_PRICE},priceCurrency:USD';

    let rawItems = [];
    let searchMethod = 'keyword';

    // 1. Prefer GTIN search when GTIN/UPC is available
    if (gtin && String(gtin).trim()) {
        const params = new URLSearchParams({
            gtin: String(gtin).trim(),
            filter,
            limit: String(safeLimit),
        });
        const res = await fetchWithRetry(`${EBAY_BASE_URL}/buy/browse/v1/item_summary/search?${params}`, { headers });
        if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data.itemSummaries) && data.itemSummaries.length > 0) {
                rawItems = data.itemSummaries;
                searchMethod = 'gtin';
            }
        }
    }

    // 2. Keyword search (brand + model + product name)
    if (rawItems.length < 5 && query && String(query).trim()) {
        const params = new URLSearchParams({
            q: String(query).trim(),
            filter,
            limit: String(safeLimit),
        });
        const res = await fetchWithRetry(`${EBAY_BASE_URL}/buy/browse/v1/item_summary/search?${params}`, { headers });
        if (!res.ok) {
            const errText = await res.text();
            throw new Error(`eBay Browse search failed (${res.status}): ${errText.slice(0, 250)}`);
        }
        const data = await res.json();
        const found = Array.isArray(data.itemSummaries) ? data.itemSummaries : [];
        if (found.length > rawItems.length) {
            rawItems = found;
            searchMethod = 'keyword';
        }
    }

    // 3. Image search fallback (supported on EBAY_US) if still fewer than 3 matches
    if (rawItems.length < 3 && imageBase64 && (process.env.EBAY_MARKETPLACE_ID || 'EBAY_US') === 'EBAY_US') {
        const params = new URLSearchParams({
            filter,
            limit: String(safeLimit),
        });
        const res = await fetchWithRetry(`${EBAY_BASE_URL}/buy/browse/v1/item_summary/search_by_image?${params}`, {
            method: 'POST',
            headers: {
                ...headers,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ image: imageBase64 }),
        });
        if (res.ok) {
            const data = await res.json();
            const found = Array.isArray(data.itemSummaries) ? data.itemSummaries : [];
            if (found.length > rawItems.length) {
                rawItems = found;
                searchMethod = 'image';
            }
        }
    }

    const normalized = rawItems.map(normalizeEbaySummary);
    const filtered = filterAndRankComparables(normalized, query || '');

    return {
        marketplace: process.env.EBAY_MARKETPLACE_ID || 'EBAY_US',
        searchMethod,
        totalRaw: normalized.length,
        comparables: filtered.slice(0, safeLimit),
    };
}

module.exports = {
    isEbayConfigured,
    searchEbayComparables,
};
