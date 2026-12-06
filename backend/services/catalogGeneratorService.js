const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const CatalogDraft = require('../models/CatalogDraft');
const Product = require('../models/Product');
const ProductImage = require('../models/ProductImage');

const PRODUCT_IMAGES_DIR = path.resolve(__dirname, '../../product_images');
const SUPPORTED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const IGNORED_FILES = new Set(['no_product.png', '.ds_store', 'thumbs.db']);

const MIME_BY_EXT = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Recursively collect supported image files inside product_images/,
 * skipping macOS metadata (__MACOSX, ._*, .DS_Store) and placeholder files.
 */
function walkImageFiles(dir, baseDir = dir) {
    if (!fs.existsSync(dir)) return [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const results = [];

    for (const entry of entries) {
        const nameLower = entry.name.toLowerCase();
        if (entry.name === '__MACOSX' || entry.name.startsWith('._') || IGNORED_FILES.has(nameLower)) {
            continue;
        }
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            results.push(...walkImageFiles(fullPath, baseDir));
        } else if (entry.isFile()) {
            const ext = path.extname(entry.name).toLowerCase();
            if (SUPPORTED_EXTS.has(ext)) {
                const stat = fs.statSync(fullPath);
                if (stat.size > 0) {
                    results.push({
                        fullPath,
                        filename: entry.name,
                        relativePath: path.relative(baseDir, fullPath).replace(/\\/g, '/'),
                        ext,
                        size: stat.size,
                        mimeType: MIME_BY_EXT[ext] || 'image/jpeg',
                    });
                }
            }
        }
    }
    return results;
}

function computeSha256(filePath) {
    const hash = crypto.createHash('sha256');
    hash.update(fs.readFileSync(filePath));
    return hash.digest('hex');
}

/**
 * Scan product_images/ recursively, deduplicate by SHA-256,
 * and upsert CatalogDraft records without overwriting existing AI/review progress.
 */
async function scanProductImages() {
    if (!fs.existsSync(PRODUCT_IMAGES_DIR)) {
        throw new Error(`product_images directory not found at ${PRODUCT_IMAGES_DIR}`);
    }

    const files = walkImageFiles(PRODUCT_IMAGES_DIR);
    const byHash = new Map();

    for (const file of files) {
        const sha256 = computeSha256(file.fullPath);
        if (!byHash.has(sha256)) {
            byHash.set(sha256, { primary: file, duplicates: [] });
        } else {
            byHash.get(sha256).duplicates.push(file.relativePath);
        }
    }

    let created = 0;
    let updatedDuplicates = 0;
    let skippedExisting = 0;

    for (const [sha256, group] of byHash.entries()) {
        const existing = await CatalogDraft.findOne({ sha256 });
        if (existing) {
            const dupChanged =
                JSON.stringify(existing.duplicateFiles || []) !== JSON.stringify(group.duplicates);
            if (dupChanged) {
                existing.duplicateFiles = group.duplicates;
                await existing.save();
                updatedDuplicates++;
            } else {
                skippedExisting++;
            }
        } else {
            await CatalogDraft.create({
                filename: group.primary.filename,
                relativePath: group.primary.relativePath,
                sha256,
                fileSize: group.primary.size,
                mimeType: group.primary.mimeType,
                duplicateFiles: group.duplicates,
                status: 'pending_ai',
            });
            created++;
        }
    }

    const stats = await getCatalogStats();
    return {
        totalFilesScanned: files.length,
        uniqueImages: byHash.size,
        exactDuplicatesFound: files.length - byHash.size,
        newlyQueued: created,
        updatedDuplicates,
        skippedExisting,
        stats,
    };
}

const VISION_PROMPT = `You are an e-commerce catalog analyst. Inspect this single image carefully and return ONLY valid JSON (no markdown fences).

Rules:
1. If the image is a logo, promotional banner, advertisement, text-only graphic, or non-product image, set "isNonProduct": true and explain briefly in "nonProductReason".
2. Only include "brand" if a brand name or logo is clearly visible and readable in the image; otherwise use "".
3. Only include "material" if clearly identifiable from the image (e.g., Leather, Cotton, Stainless Steel, Plastic, Ceramic, Wood); otherwise use "".
4. Do NOT invent model numbers, technical specifications, dimensions, or prices that are not visibly shown.
5. Set "confidence" from 0 to 100 based on how clearly the product can be identified.
6. Provide "visualGroupKey" as a lowercase pipe-separated signature: "<brand_or_generic>|<category>|<specific_item_type>|<primary_color>" so multiple angles of the same item can be grouped.

JSON schema:
{
  "isNonProduct": false,
  "nonProductReason": "",
  "name": "Concise, accurate product title",
  "description": "Detailed 2-4 sentence description of visible product features and appearance",
  "category": "One of: Electronics, Watches, Clothing, Footwear, Jewelry, Home & Kitchen, Bags & Accessories, Beauty & Personal Care, Sports & Outdoors, Other",
  "brand": "",
  "features": ["visible feature 1", "visible feature 2"],
  "color": "Primary visible color",
  "material": "",
  "keywords": ["keyword1", "keyword2", "keyword3", "keyword4", "keyword5"],
  "visualGroupKey": "generic|electronics|wireless headphones|black",
  "confidence": 88
}`;

function parseVisionJson(rawText) {
    const cleaned = String(rawText || '')
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```$/i, '')
        .trim();
    return JSON.parse(cleaned);
}

async function callGeminiVision(base64Data, mimeType) {
    const apiKey = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_VISION_MODEL || 'gemini-3.5-flash-lite';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            contents: [{
                parts: [
                    { text: VISION_PROMPT },
                    { inline_data: { mime_type: mimeType, data: base64Data } },
                ],
            }],
            generationConfig: {
                temperature: 0.2,
                responseMimeType: 'application/json',
            },
        }),
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Gemini API ${response.status}: ${errText.slice(0, 300)}`);
    }

    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
        throw new Error('Gemini API returned empty response');
    }
    return { parsed: parseVisionJson(text), provider: `gemini:${model}` };
}

async function callOpenAIVision(base64Data, mimeType) {
    const apiKey = process.env.OPENAI_API_KEY;
    const model = process.env.OPENAI_VISION_MODEL || 'gpt-4o-mini';

    const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
            model,
            temperature: 0.2,
            response_format: { type: 'json_object' },
            messages: [{
                role: 'user',
                content: [
                    { type: 'text', text: VISION_PROMPT },
                    { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64Data}` } },
                ],
            }],
        }),
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`OpenAI API ${response.status}: ${errText.slice(0, 300)}`);
    }

    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content;
    if (!text) {
        throw new Error('OpenAI API returned empty response');
    }
    return { parsed: parseVisionJson(text), provider: `openai:${model}` };
}

async function analyzeImageWithRetry(filePath, mimeType, maxRetries = 3) {
    if (!process.env.GEMINI_API_KEY && !process.env.OPENAI_API_KEY) {
        throw new Error('Missing AI Vision API key. Set GEMINI_API_KEY or OPENAI_API_KEY in backend/.env');
    }

    const base64Data = fs.readFileSync(filePath).toString('base64');
    let lastError;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            if (process.env.GEMINI_API_KEY) {
                return await callGeminiVision(base64Data, mimeType);
            }
            return await callOpenAIVision(base64Data, mimeType);
        } catch (err) {
            lastError = err;
            if (attempt < maxRetries) {
                await sleep(1000 * Math.pow(2, attempt - 1));
            }
        }
    }
    throw lastError;
}

/**
 * Analyze a batch of pending (or failed) CatalogDrafts.
 * Supports resume: already analyzed/approved/imported drafts are skipped.
 */
async function analyzeCatalogBatch({ batchSize = 10, includeFailed = false } = {}) {
    if (!process.env.GEMINI_API_KEY && !process.env.OPENAI_API_KEY) {
        throw new Error('Missing AI Vision API key. Please set GEMINI_API_KEY or OPENAI_API_KEY in backend/.env');
    }

    const statuses = includeFailed ? ['pending_ai', 'failed'] : ['pending_ai'];
    const limit = Math.min(50, Math.max(1, Number(batchSize) || 10));
    const drafts = await CatalogDraft.find({ status: { $in: statuses } })
        .sort({ createdAt: 1 })
        .limit(limit);

    let processed = 0;
    let succeeded = 0;
    let excluded = 0;
    let failed = 0;

    for (const draft of drafts) {
        processed++;
        const fullPath = path.join(PRODUCT_IMAGES_DIR, draft.relativePath);
        if (!fs.existsSync(fullPath)) {
            draft.status = 'failed';
            draft.errorMessage = `Image file missing: ${draft.relativePath}`;
            draft.retryCount = (draft.retryCount || 0) + 1;
            await draft.save();
            failed++;
            continue;
        }

        try {
            const { parsed, provider } = await analyzeImageWithRetry(fullPath, draft.mimeType);
            draft.isNonProduct = Boolean(parsed.isNonProduct);
            draft.nonProductReason = String(parsed.nonProductReason || '').trim();
            draft.name = String(parsed.name || '').trim();
            draft.description = String(parsed.description || '').trim();
            draft.category = String(parsed.category || 'Other').trim() || 'Other';
            draft.brand = String(parsed.brand || '').trim();
            draft.features = Array.isArray(parsed.features) ? parsed.features.map(String).filter(Boolean) : [];
            draft.color = String(parsed.color || '').trim();
            draft.material = String(parsed.material || '').trim();
            draft.keywords = Array.isArray(parsed.keywords) ? parsed.keywords.map(String).filter(Boolean) : [];
            draft.visualGroupKey = String(parsed.visualGroupKey || '').trim().toLowerCase();
            draft.aiConfidence = Math.min(100, Math.max(0, Number(parsed.confidence) || 0));
            draft.aiProvider = provider;
            draft.errorMessage = '';
            draft.analyzedAt = new Date();
            draft.status = draft.isNonProduct ? 'excluded_non_product' : 'analyzed';
            await draft.save();

            if (draft.isNonProduct) excluded++;
            else succeeded++;
        } catch (err) {
            draft.status = 'failed';
            draft.errorMessage = err.message;
            draft.retryCount = (draft.retryCount || 0) + 1;
            await draft.save();
            failed++;
        }
    }

    const stats = await getCatalogStats();
    return { processed, succeeded, excluded, failed, stats };
}

/**
 * Conservatively group multiple analyzed images belonging to the same product
 * into the primary draft's galleryFiles (only when high confidence + exact visualGroupKey).
 */
async function groupRelatedImages() {
    const candidates = await CatalogDraft.find({
        status: 'analyzed',
        isNonProduct: false,
        aiConfidence: { $gte: 80 },
        visualGroupKey: { $ne: '' },
    }).sort({ aiConfidence: -1, createdAt: 1 });

    const groups = new Map();
    for (const draft of candidates) {
        const key = draft.visualGroupKey.trim().toLowerCase();
        const parts = key.split('|').map((s) => s.trim()).filter(Boolean);
        if (parts.length < 4) continue;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(draft);
    }

    let mergedCount = 0;
    for (const [, list] of groups.entries()) {
        if (list.length < 2) continue;
        const primary = list[0];
        const gallerySet = new Set(primary.galleryFiles || []);

        for (let i = 1; i < list.length; i++) {
            const secondary = list[i];
            if (secondary.brand && primary.brand && secondary.brand.toLowerCase() !== primary.brand.toLowerCase()) {
                continue;
            }
            gallerySet.add(secondary.relativePath);
            secondary.status = 'rejected';
            secondary.reviewNotes = `Grouped into gallery of ${primary.filename} (${primary._id})`;
            await secondary.save();
            mergedCount++;
        }

        primary.galleryFiles = Array.from(gallerySet);
        await primary.save();
    }

    return { mergedCount, stats: await getCatalogStats() };
}

function getCloudinaryClient() {
    if (!process.env.CLOUDINARY_URL && !(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY)) {
        throw new Error('Cloudinary is not configured. Set CLOUDINARY_URL in backend/.env');
    }
    const cloudinary = require('cloudinary').v2;
    if (process.env.CLOUDINARY_CLOUD_NAME) {
        cloudinary.config({
            cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
            api_key: process.env.CLOUDINARY_API_KEY,
            api_secret: process.env.CLOUDINARY_API_SECRET,
        });
    }
    return cloudinary;
}

async function uploadLocalImageToCloudinary(relativePath) {
    const fullPath = path.join(PRODUCT_IMAGES_DIR, relativePath);
    if (!fs.existsSync(fullPath)) {
        throw new Error(`Image not found on disk: ${relativePath}`);
    }
    const cloudinary = getCloudinaryClient();
    const result = await cloudinary.uploader.upload(fullPath, {
        folder: 'esseller_products',
        use_filename: true,
        unique_filename: true,
        resource_type: 'image',
    });
    return result.secure_url;
}

/**
 * Import approved (or specified) CatalogDrafts into existing Product + ProductImage models.
 * Keeps price, selling_price, profit at 0 and status: 0 unless admin entered prices.
 */
async function importApprovedDrafts({ draftIds } = {}) {
    const query = Array.isArray(draftIds) && draftIds.length > 0
        ? { _id: { $in: draftIds }, status: { $in: ['approved', 'analyzed'] } }
        : { status: 'approved' };

    const drafts = await CatalogDraft.find(query);
    let imported = 0;
    let failed = 0;
    const errors = [];

    for (const draft of drafts) {
        try {
            if (!draft.name || !draft.description || !draft.category) {
                throw new Error('Name, description, and category are required before import');
            }

            // Upload primary image to Cloudinary (cached on draft for safe retries)
            if (!draft.cloudinaryUrl) {
                draft.cloudinaryUrl = await uploadLocalImageToCloudinary(draft.relativePath);
                await draft.save();
            }

            // Upload gallery images to Cloudinary
            const galleryUrls = [...(draft.cloudinaryGalleryUrls || [])];
            if (Array.isArray(draft.galleryFiles) && draft.galleryFiles.length > galleryUrls.length) {
                for (let i = galleryUrls.length; i < draft.galleryFiles.length; i++) {
                    const url = await uploadLocalImageToCloudinary(draft.galleryFiles[i]);
                    galleryUrls.push(url);
                }
                draft.cloudinaryGalleryUrls = galleryUrls;
                await draft.save();
            }

            const price = Math.max(0, Number(draft.price) || 0);
            const sellingPrice = Math.max(0, Number(draft.selling_price) || 0);
            const profit = sellingPrice > 0 && price > 0 ? Math.max(0, sellingPrice - price) : 0;
            const isPriced = price > 0 && sellingPrice > 0;

            const product = await Product.create({
                id: `AI-${draft.sha256.slice(0, 12)}`,
                name: draft.name,
                description: draft.description,
                price,
                selling_price: sellingPrice,
                profit,
                category: draft.category,
                brand: draft.brand || undefined,
                image: draft.cloudinaryUrl,
                gallery: galleryUrls,
                status: isPriced ? 1 : 0, // Inactive until reviewed & priced
                isDeleted: false,
            });

            // Save primary + gallery image records in ProductImage (preserving Base64 support)
            await ProductImage.create({
                product_id: product._id,
                filename: `${product.id}-${draft.filename}`,
                imageUrl: draft.cloudinaryUrl,
                contentType: draft.mimeType || 'image/jpeg',
            });

            for (let i = 0; i < galleryUrls.length; i++) {
                const gFile = path.basename(draft.galleryFiles[i] || `gallery-${i}.jpg`);
                await ProductImage.create({
                    product_id: product._id,
                    filename: `${product.id}-g${i}-${gFile}`,
                    imageUrl: galleryUrls[i],
                    contentType: 'image/jpeg',
                });
            }

            draft.status = 'imported';
            draft.importedProductId = product._id;
            draft.importedAt = new Date();
            draft.errorMessage = '';
            await draft.save();
            imported++;
        } catch (err) {
            draft.errorMessage = err.message;
            await draft.save();
            failed++;
            errors.push({ draftId: draft._id, filename: draft.filename, error: err.message });
        }
    }

    return { imported, failed, errors, stats: await getCatalogStats() };
}

async function getCatalogStats() {
    const counts = await CatalogDraft.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 }, duplicates: { $sum: { $size: { $ifNull: ['$duplicateFiles', []] } } } } },
    ]);

    const byStatus = {};
    let totalDuplicates = 0;
    let totalUnique = 0;

    for (const row of counts) {
        byStatus[row._id] = row.count;
        totalUnique += row.count;
        totalDuplicates += row.duplicates || 0;
    }

    return {
        totalFiles: totalUnique + totalDuplicates,
        uniqueImages: totalUnique,
        duplicates: totalDuplicates,
        pending: byStatus.pending_ai || 0,
        analyzed: byStatus.analyzed || 0,
        excludedNonProduct: byStatus.excluded_non_product || 0,
        approved: byStatus.approved || 0,
        rejected: byStatus.rejected || 0,
        imported: byStatus.imported || 0,
        failed: byStatus.failed || 0,
        remaining: (byStatus.pending_ai || 0) + (byStatus.failed || 0),
        aiConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY),
        aiProvider: process.env.GEMINI_API_KEY ? 'gemini' : (process.env.OPENAI_API_KEY ? 'openai' : 'none'),
    };
}

function escapeCsvCell(val) {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

async function exportCatalogPreview(format = 'json') {
    const drafts = await CatalogDraft.find({
        status: { $in: ['analyzed', 'approved', 'imported'] },
    }).sort({ category: 1, name: 1 }).lean();

    if (format === 'csv') {
        const headers = [
            'id', 'status', 'filename', 'name', 'category', 'brand', 'color',
            'material', 'features', 'keywords', 'aiConfidence', 'price',
            'selling_price', 'profit', 'galleryCount', 'description',
        ];
        const lines = [headers.join(',')];
        for (const d of drafts) {
            lines.push([
                d._id,
                d.status,
                d.relativePath,
                d.name,
                d.category,
                d.brand,
                d.color,
                d.material,
                (d.features || []).join('; '),
                (d.keywords || []).join('; '),
                d.aiConfidence,
                d.price || 0,
                d.selling_price || 0,
                d.profit || 0,
                (d.galleryFiles || []).length,
                d.description,
            ].map(escapeCsvCell).join(','));
        }
        return lines.join('\n');
    }

    return drafts;
}

module.exports = {
    PRODUCT_IMAGES_DIR,
    scanProductImages,
    analyzeCatalogBatch,
    groupRelatedImages,
    importApprovedDrafts,
    getCatalogStats,
    exportCatalogPreview,
};
