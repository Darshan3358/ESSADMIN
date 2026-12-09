const express = require('express');
const router = express.Router();
const { protect, admin } = require('../middleware/authMiddleware');
const upload = require('../middleware/uploadMiddleware');
const {
    getDashboardStats,
    getAllUsers,
    getUserById,
    updateUser,
    deleteUser,
    getAllPackages,
    updatePackageStatus,
    getAllRecharges,
    updateRechargeStatus,
    getAllWithdrawals,
    updateWithdrawalStatus,
    getAllOrders,
    createOrder,
    updateOrderStatus,
    deleteOrder,
    getSellerStoreProducts,
    getSellerStatsForAdmin,
    getAllProducts,
    createProduct,
    updateProduct,
    deleteProduct,
    permanentDeleteProduct,
    getAllAdminSpreadPackages,
    createSpreadPackage,
    updateSpreadPackage,
    deleteSpreadPackage,
    getAllSupportTickets,
    updateSupportTicketStatus,
    getAllPackagePlans,
    createPackagePlan,
    updatePackagePlan,
    deletePackagePlan,
    getSpreadPackagePurchases
} = require('../controllers/adminController');
const {
    getStats: getCatalogGeneratorStats,
    getDrafts: getCatalogGeneratorDrafts,
    triggerScan: scanCatalogImages,
    triggerAnalyze: analyzeCatalogImages,
    triggerGroup: groupCatalogImages,
    updateDraft: updateCatalogDraft,
    bulkUpdateStatus: bulkUpdateCatalogStatus,
    triggerImport: importCatalogDrafts,
    exportPreview: exportCatalogPreview,
} = require('../controllers/catalogGeneratorController');
const {
    getSettings: getPriceFinderSettings,
    saveSettings: savePriceFinderSettings,
    listProductsForPricing,
    researchSingleProduct,
    saveSupplierCost,
    approvePrice,
    bulkResearch,
} = require('../controllers/priceFinderController');

// All routes are protected by admin middleware
router.use(protect, admin);

// Dashboard
router.get('/stats', getDashboardStats);
router.get('/seller-stats/:sellerId', getSellerStatsForAdmin);

// User Management
router.get('/users', getAllUsers);
router.get('/users/:id', getUserById);
router.put('/users/:id', updateUser);
router.delete('/users/:id', deleteUser);

// Package Management
router.get('/packages', getAllPackages);
router.put('/packages/:id', updatePackageStatus);

// Recharge Management
router.get('/recharges', getAllRecharges);
router.put('/recharges/:id', updateRechargeStatus);

// Withdrawal Management
router.get('/withdrawals', getAllWithdrawals);
router.put('/withdrawals/:id', updateWithdrawalStatus);

// Order Management
router.get('/orders', getAllOrders);
router.post('/orders', createOrder);
router.put('/orders/:id', updateOrderStatus);
router.delete('/orders/:id', deleteOrder);

// Product Management (Storehouse)
router.get('/seller-store-products/:sellerId', getSellerStoreProducts);
router.get('/products', getAllProducts);
router.post('/products', upload.fields([{ name: 'image', maxCount: 1 }]), createProduct);
router.put('/products/:id', upload.fields([{ name: 'image', maxCount: 1 }]), updateProduct);
router.delete('/products/:id', deleteProduct);
router.delete('/products/:id/permanent', permanentDeleteProduct);

// Spread Package Management
router.get('/spread-packages', getAllAdminSpreadPackages);
router.post('/spread-packages', createSpreadPackage);
router.put('/spread-packages/:id', updateSpreadPackage);
router.delete('/spread-packages/:id', deleteSpreadPackage);
router.get('/spread-packages/purchases', getSpreadPackagePurchases);

// Support Management
router.get('/support', getAllSupportTickets);
router.put('/support/:id', updateSupportTicketStatus);

// Package Plan Management (The plans themselves)
router.get('/package-plans', getAllPackagePlans);
router.post('/package-plans', createPackagePlan);
router.put('/package-plans/:id', updatePackagePlan);
router.delete('/package-plans/:id', deletePackagePlan);

// AI Bulk Catalog Generator
router.get('/catalog-generator/stats', getCatalogGeneratorStats);
router.get('/catalog-generator/drafts', getCatalogGeneratorDrafts);
router.post('/catalog-generator/scan', scanCatalogImages);
router.post('/catalog-generator/analyze', analyzeCatalogImages);
router.post('/catalog-generator/group', groupCatalogImages);
router.put('/catalog-generator/drafts/:id', updateCatalogDraft);
router.post('/catalog-generator/bulk-status', bulkUpdateCatalogStatus);
router.post('/catalog-generator/import', importCatalogDrafts);
router.get('/catalog-generator/export', exportCatalogPreview);

// AI Product Price Finder (USA eBay Browse API + Supplier Cost & Margin)
router.get('/price-finder/settings', getPriceFinderSettings);
router.put('/price-finder/settings', savePriceFinderSettings);
router.get('/price-finder/products', listProductsForPricing);
router.post('/price-finder/products/:id/research', researchSingleProduct);
router.put('/price-finder/products/:id/supplier-cost', saveSupplierCost);
router.post('/price-finder/products/:id/approve', approvePrice);
router.post('/price-finder/bulk-research', bulkResearch);

module.exports = router;
