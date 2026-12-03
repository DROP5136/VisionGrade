/**
 * routes/ocr.js — Module 2: upload and store student answer sheets.
 */

const express  = require('express');
const multer   = require('multer');
const path     = require('path');
const os       = require('os');
const fs       = require('fs');
const { randomUUID } = require('crypto');
const { limits } = require('../config/runtime');

const { protect } = require('../middleware/authMiddleware');
const {
  extractAnswerSheet,
  detectAnswerSheetIdentity,
  listAnswerSheets,
  getAnswerSheet,
} = require('../controllers/ocrController');

const router = express.Router();

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      const dest = path.join(os.tmpdir(), 'vg_ocr_uploads');
      fs.mkdirSync(dest, { recursive: true });
      cb(null, dest);
    },
    filename: (_req, file, cb) => {
      cb(null, randomUUID());
    },
  }),
  limits: { fileSize: limits.maxAnswerSheetBytes, files: 1, fields: 10, fieldSize: 1024 },
  fileFilter: (_req, file, cb) => {
    const allowedTypes = [
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp',
    ];
    const ext = path.extname(file.originalname).toLowerCase();
    const allowedExtensions = ['.pdf', '.jpg', '.jpeg', '.png', '.webp'];
    if (allowedTypes.includes(file.mimetype) && allowedExtensions.includes(ext)) {
      cb(null, true);
    } else {
      cb(Object.assign(new Error('Unsupported file type: accepted formats are PDF, JPEG, PNG, WEBP.'), { statusCode: 415 }), false);
    }
  },
});

router.get('/session/:sessionId', protect, listAnswerSheets);
router.post('/detect-identity', protect, upload.single('pdf'), detectAnswerSheetIdentity);
router.post('/extract', protect, upload.single('pdf'), extractAnswerSheet);
router.get('/:sheetId', protect, getAnswerSheet);

module.exports = router;
