const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const { publicLimits } = require('../config/runtime');

router.get('/limits', (_req, res) => res.json({ success: true, limits: publicLimits() }));

router.get('/', (req, res) => {
  res.json({
    success: true,
    message: 'Vision-Grade API is running',
    mongodb: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    environment: process.env.NODE_ENV || 'development',
    timestamp: new Date().toISOString(),
  });
});

module.exports = router;
