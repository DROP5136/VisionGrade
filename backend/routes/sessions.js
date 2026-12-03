const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const {
  finalizeSession,
  getAnswerDraft,
  generateAnswerDraft,
  saveAnswerDraft,
  approveAnswerDraft,
  approveAllAnswerDrafts,
  listSessions,
  getSession,
  exportQuestionPaper,
  exportAnswerKey,
} = require('../controllers/sessionController');

router.get('/', protect, listSessions);
router.get('/answer-key/:projectId', protect, getAnswerDraft);
router.post('/answer-key/:projectId/generate', protect, generateAnswerDraft);
router.post('/answer-key/:projectId/approve-all', protect, approveAllAnswerDrafts);
router.patch('/answer-key/:projectId/:questionId', protect, saveAnswerDraft);
router.post('/answer-key/:projectId/:questionId/approve', protect, approveAnswerDraft);
router.post('/finalize/:projectId', protect, finalizeSession);
router.get('/:sessionId/export/question-paper', protect, exportQuestionPaper);
router.get('/:sessionId/export/answer-key', protect, exportAnswerKey);
router.get('/:sessionId', protect, getSession);

module.exports = router;
