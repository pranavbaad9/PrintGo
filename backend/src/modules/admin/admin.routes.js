const express = require('express');
const { protect, restrictTo } = require('../../middlewares/auth');
const adminController = require('./admin.controller');
const enquiriesController = require('../enquiries/enquiries.controller');

const router = express.Router();

// Apply auth middleware to all admin routes
router.use(protect);
router.use(restrictTo('SUPERADMIN'));

router.get('/stats', adminController.getStats);
router.get('/companies', adminController.getAllCompanies);
router.get('/machines', adminController.getAllMachines);
router.get('/settings', adminController.getSettings);

// Lead enquiries CRM
router.get('/enquiries', enquiriesController.listEnquiries);
router.get('/enquiries/export.csv', enquiriesController.exportEnquiriesCsv);
router.patch('/enquiries/:id', enquiriesController.updateEnquiry);
router.delete('/enquiries/:id', enquiriesController.deleteEnquiry);

module.exports = router;
