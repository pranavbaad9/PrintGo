const express = require('express');
const rateLimit = require('express-rate-limit');
const enquiriesController = require('./enquiries.controller');

const router = express.Router();

const enquiryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many submissions. Please wait a few minutes and try again.' },
});

router.post('/', enquiryLimiter, enquiriesController.createEnquiry);

module.exports = router;
