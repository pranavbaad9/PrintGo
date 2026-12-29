const express = require('express');
const router = express.Router();
const paymentsController = require('./payments.controller');
const { requireSessionOrUser } = require('../../middlewares/session');
const { protect, restrictTo } = require('../../middlewares/auth');

router.post('/order/:id', requireSessionOrUser, paymentsController.createOrder);
router.get('/verify/:id', requireSessionOrUser, paymentsController.verifyPayment);
router.post('/verify/:id', requireSessionOrUser, paymentsController.verifyPayment);
router.post('/webhook', paymentsController.razorpayWebhook);
router.post('/webhook/razorpay', paymentsController.razorpayWebhook);
router.post('/refund/:id', protect, restrictTo('SUPERADMIN', 'FRANCHISEE'), paymentsController.refundOrder);

module.exports = router;
