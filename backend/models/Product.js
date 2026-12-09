const mongoose = require('mongoose');

const productSchema = mongoose.Schema({
    seller_id: {
        type: mongoose.Schema.Types.Mixed,
        ref: 'Seller',
        required: false, // Optional for admin products or if seller deleted
    },
    id: {
        type: String, // Matching the existing data format
        required: false,
        unique: true,
        sparse: true
    },
    name: {
        type: String,
        required: true,
    },
    description: {
        type: String,
        required: true,
    },
    price: {
        type: Number,
        required: true,
        default: 0,
    },
    selling_price: {
        type: Number,
        required: true,
        default: 0,
    },
    profit: {
        type: Number,
        required: true,
        default: 0,
    },
    category: {
        type: String,
        required: true,
    },
    brand: {
        type: String,
        required: false,
    },
    image: {
        type: String,
        required: true,
    },
    gallery: [String],
    status: {
        type: Number, // 0 = inactive, 1 = active (inferred)
        default: 1,
    },
    isDeleted: {
        type: Boolean,
        default: false,
    },
    isFeatured: {
        type: Boolean,
        default: false,
    },
    inStorehouseCarousel: {
        type: Boolean,
        default: false,
    },
    // AI Product Identification fields (optional, never invented)
    model_number: { type: String, default: '' },
    gtin: { type: String, default: '' },
    specifications: { type: String, default: '' },
    condition: { type: String, default: 'New' },
    color: { type: String, default: '' },
    size: { type: String, default: '' },
    variant: { type: String, default: '' },
    identification_confidence: { type: Number, default: 0 },

    // USA Market Price Research (eBay Browse API active listing references)
    market_price: { type: Number, default: 0 },
    market_price_currency: { type: String, default: 'USD' },
    market_price_min: { type: Number, default: 0 },
    market_price_max: { type: Number, default: 0 },
    market_price_median: { type: Number, default: 0 },
    market_price_comparables_count: { type: Number, default: 0 },
    market_price_source: { type: String, default: 'EBAY_US' },
    market_price_checked_at: { type: Date, default: null },
    recommended_selling_price: { type: Number, default: 0 },
    minimum_viable_selling_price: { type: Number, default: 0 },
    market_comparables: {
        type: [{
            itemId: String,
            title: String,
            price: Number,
            shippingCost: Number,
            totalCost: Number,
            currency: String,
            condition: String,
            itemWebUrl: String,
            imageUrl: String,
        }],
        default: [],
    },
    market_price_history: {
        type: [{
            checkedAt: Date,
            source: String,
            minPrice: Number,
            maxPrice: Number,
            medianPrice: Number,
            recommendedSellingPrice: Number,
            comparablesCount: Number,
            confidence: Number,
        }],
        default: [],
    },

    // Supplier Cost & Pricing Review Status
    supplier_cost_status: {
        type: String,
        enum: ['MISSING', 'ENTERED', 'IMPORTED', 'VERIFIED'],
        default: 'MISSING',
    },
    supplier_cost_source: { type: String, default: '' },
    supplier_cost_currency: { type: String, default: 'USD' },
    supplier_cost_original: { type: Number, default: 0 },
    supplier_cost_exchange_rate: { type: Number, default: 1 },
    supplier_cost_converted_at: { type: Date, default: null },
    allocated_shipping_cost: { type: Number, default: 0 },
    other_landed_costs: { type: Number, default: 0 },
    price_confidence: { type: Number, default: 0 },
    price_review_status: {
        type: String,
        enum: ['UNVERIFIED', 'NEEDS_REVIEW', 'NOT_PROFITABLE', 'APPROVED'],
        default: 'UNVERIFIED',
    },
    price_warning: { type: String, default: '' },
}, {
    timestamps: true,
});

// Indexes for high-performance dashboard aggregations and storehouse queries
productSchema.index({ seller_id: 1, isDeleted: 1 });
productSchema.index({ isFeatured: 1, isDeleted: 1 });
productSchema.index({ inStorehouseCarousel: 1, isDeleted: 1 });

const Product = mongoose.model('Product', productSchema);

module.exports = Product;
