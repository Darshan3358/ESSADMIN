const mongoose = require('mongoose');

const catalogDraftSchema = mongoose.Schema({
    filename: {
        type: String,
        required: true,
    },
    relativePath: {
        type: String,
        required: true,
    },
    sha256: {
        type: String,
        required: true,
        unique: true,
        index: true,
    },
    fileSize: {
        type: Number,
        default: 0,
    },
    mimeType: {
        type: String,
        default: 'image/jpeg',
    },
    duplicateFiles: {
        type: [String],
        default: [],
    },
    galleryFiles: {
        type: [String], // Additional relativePaths grouped into this product's gallery
        default: [],
    },
    // AI-generated & admin-editable product metadata
    name: {
        type: String,
        default: '',
    },
    description: {
        type: String,
        default: '',
    },
    category: {
        type: String,
        default: '',
    },
    brand: {
        type: String,
        default: '',
    },
    features: {
        type: [String],
        default: [],
    },
    color: {
        type: String,
        default: '',
    },
    material: {
        type: String,
        default: '',
    },
    keywords: {
        type: [String],
        default: [],
    },
    visualGroupKey: {
        type: String,
        default: '',
    },
    isNonProduct: {
        type: Boolean,
        default: false,
    },
    nonProductReason: {
        type: String,
        default: '',
    },
    aiConfidence: {
        type: Number,
        min: 0,
        max: 100,
        default: 0,
    },
    aiProvider: {
        type: String,
        default: '',
    },
    // Admin pricing (kept at 0 until admin enters values)
    price: {
        type: Number,
        default: 0,
    },
    selling_price: {
        type: Number,
        default: 0,
    },
    profit: {
        type: Number,
        default: 0,
    },
    // Workflow & review state
    status: {
        type: String,
        enum: [
            'pending_ai',
            'analyzed',
            'excluded_non_product',
            'approved',
            'rejected',
            'imported',
            'failed',
        ],
        default: 'pending_ai',
        index: true,
    },
    reviewNotes: {
        type: String,
        default: '',
    },
    errorMessage: {
        type: String,
        default: '',
    },
    retryCount: {
        type: Number,
        default: 0,
    },
    // Cached Cloudinary URLs once uploaded
    cloudinaryUrl: {
        type: String,
        default: '',
    },
    cloudinaryGalleryUrls: {
        type: [String],
        default: [],
    },
    importedProductId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Product',
        default: null,
    },
    analyzedAt: {
        type: Date,
        default: null,
    },
    importedAt: {
        type: Date,
        default: null,
    },
}, {
    timestamps: true,
});

const CatalogDraft = mongoose.model('CatalogDraft', catalogDraftSchema);

module.exports = CatalogDraft;
