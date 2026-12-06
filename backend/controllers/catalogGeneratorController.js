const asyncHandler = require('express-async-handler');
const CatalogDraft = require('../models/CatalogDraft');
const {
    scanProductImages,
    analyzeCatalogBatch,
    groupRelatedImages,
    importApprovedDrafts,
    getCatalogStats,
    exportCatalogPreview,
} = require('../services/catalogGeneratorService');

const getStats = asyncHandler(async (req, res) => {
    const stats = await getCatalogStats();
    res.json({ success: true, stats });
});

const getDrafts = asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 24));
    const status = req.query.status && req.query.status !== 'all' ? String(req.query.status) : null;
    const category = req.query.category && req.query.category !== 'all' ? String(req.query.category) : null;
    const search = req.query.search ? String(req.query.search).trim() : '';

    const query = {};
    if (status) query.status = status;
    if (category) query.category = category;
    if (search) {
        const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        query.$or = [
            { name: regex },
            { filename: regex },
            { category: regex },
            { brand: regex },
            { keywords: regex },
        ];
    }

    const [total, drafts, categories, stats] = await Promise.all([
        CatalogDraft.countDocuments(query),
        CatalogDraft.find(query)
            .sort({ status: 1, aiConfidence: -1, createdAt: 1 })
            .skip((page - 1) * limit)
            .limit(limit),
        CatalogDraft.distinct('category', { category: { $ne: '' } }),
        getCatalogStats(),
    ]);

    res.json({
        success: true,
        drafts,
        categories: categories.filter(Boolean).sort(),
        pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 },
        stats,
    });
});

const triggerScan = asyncHandler(async (req, res) => {
    const result = await scanProductImages();
    res.json({ success: true, ...result });
});

const triggerAnalyze = asyncHandler(async (req, res) => {
    const { batchSize = 10, includeFailed = false } = req.body || {};
    const result = await analyzeCatalogBatch({ batchSize, includeFailed });
    res.json({ success: true, ...result });
});

const triggerGroup = asyncHandler(async (req, res) => {
    const result = await groupRelatedImages();
    res.json({ success: true, ...result });
});

const updateDraft = asyncHandler(async (req, res) => {
    const draft = await CatalogDraft.findById(req.params.id);
    if (!draft) {
        res.status(404);
        throw new Error('Catalog draft not found');
    }

    const editableStringFields = ['name', 'description', 'category', 'brand', 'color', 'material', 'reviewNotes'];
    for (const field of editableStringFields) {
        if (req.body[field] !== undefined) {
            draft[field] = String(req.body[field]).trim();
        }
    }

    if (Array.isArray(req.body.features)) {
        draft.features = req.body.features.map(String).map((s) => s.trim()).filter(Boolean);
    }
    if (Array.isArray(req.body.keywords)) {
        draft.keywords = req.body.keywords.map(String).map((s) => s.trim()).filter(Boolean);
    }
    if (Array.isArray(req.body.galleryFiles)) {
        draft.galleryFiles = req.body.galleryFiles.map(String).map((s) => s.trim()).filter(Boolean);
    }

    if (req.body.price !== undefined) draft.price = Math.max(0, Number(req.body.price) || 0);
    if (req.body.selling_price !== undefined) draft.selling_price = Math.max(0, Number(req.body.selling_price) || 0);
    draft.profit = draft.selling_price > 0 && draft.price > 0 ? Math.max(0, draft.selling_price - draft.price) : 0;

    if (req.body.status && ['pending_ai', 'analyzed', 'excluded_non_product', 'approved', 'rejected'].includes(req.body.status)) {
        draft.status = req.body.status;
    }

    await draft.save();
    res.json({ success: true, draft, stats: await getCatalogStats() });
});

const bulkUpdateStatus = asyncHandler(async (req, res) => {
    const { draftIds, status } = req.body || {};
    if (!Array.isArray(draftIds) || draftIds.length === 0) {
        res.status(400);
        throw new Error('draftIds array is required');
    }
    if (!['approved', 'rejected', 'analyzed', 'pending_ai'].includes(status)) {
        res.status(400);
        throw new Error('Invalid status');
    }

    const result = await CatalogDraft.updateMany(
        { _id: { $in: draftIds }, status: { $ne: 'imported' } },
        { $set: { status } }
    );

    res.json({
        success: true,
        modifiedCount: result.modifiedCount,
        stats: await getCatalogStats(),
    });
});

const triggerImport = asyncHandler(async (req, res) => {
    const { draftIds } = req.body || {};
    const result = await importApprovedDrafts({ draftIds });
    res.json({ success: true, ...result });
});

const exportPreview = asyncHandler(async (req, res) => {
    const format = String(req.query.format || 'json').toLowerCase();
    const data = await exportCatalogPreview(format);

    if (format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="catalog-preview.csv"');
        return res.send(data);
    }

    res.setHeader('Content-Disposition', 'attachment; filename="catalog-preview.json"');
    return res.json({ success: true, count: data.length, products: data });
});

module.exports = {
    getStats,
    getDrafts,
    triggerScan,
    triggerAnalyze,
    triggerGroup,
    updateDraft,
    bulkUpdateStatus,
    triggerImport,
    exportPreview,
};
