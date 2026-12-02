/**
 * ocrController.js — Module 2: upload and store a student answer sheet.
 * Scoring reads the photo directly with a vision LLM (Gemini, then Groq as
 * fallback). No OCR is performed at upload time.
 */

const fs          = require('fs');
const mongoose    = require('mongoose');
const AnswerSheet = require('../models/answer-sheet');
const ExamSession = require('../models/ExamSession');
const EvaluationReport = require('../models/evaluation-report');
const { uploadAnswerSheetFile, deleteAnswerSheetFile } = require('../services/documentService');
const { validateStoredSheet } = require('../utils/fileValidation');
const { detectStudentIdentity } = require('../services/studentIdentityService');
const { limits } = require('../config/runtime');

const assertOwnedSession = async (sessionId, teacherId) => {
  if (!sessionId) return null;
  if (!mongoose.Types.ObjectId.isValid(sessionId)) {
    const err = new Error('Invalid session ID');
    err.statusCode = 400;
    throw err;
  }
  const session = await ExamSession.findById(sessionId).select('teacherId examTitle questionCount');
  if (!session) {
    const err = new Error('Exam session not found');
    err.statusCode = 404;
    throw err;
  }
  if (session.teacherId.toString() !== teacherId.toString()) {
    const err = new Error('Not authorised for this exam session');
    err.statusCode = 403;
    throw err;
  }
  return session;
};

const detectAnswerSheetIdentity = async (req, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ success: false, error: 'Select an answer sheet first.' });
  try {
    if (file.size > limits.maxAnswerSheetBytes) {
      return res.status(413).json({ success: false, error: 'Answer sheet exceeds the supported size limit.' });
    }
    const mimeType = await validateStoredSheet(file.path, file.originalname, file.mimetype);
    const buffer = await fs.promises.readFile(file.path);
    const identity = await detectStudentIdentity({ mimeType, base64: buffer.toString('base64') });
    return res.json({ success: true, data: identity });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
    console.error('[ocrController] Identity detection failed:', error.message);
    return res.json({ success: true, data: { studentName: '', rollNumber: '' } });
  } finally {
    _cleanFile(file.path);
  }
};

const extractAnswerSheet = async (req, res, next) => {
  const file = req.file;

  if (!file) {
    return res.status(400).json({ success: false, error: 'No file uploaded. Send the file under the field name "pdf".' });
  }

  const { rollNumber, studentName, sessionId } = req.body || {};

  if (typeof rollNumber !== 'string' || !rollNumber.trim()) {
    _cleanFile(file.path);
    return res.status(400).json({ success: false, error: 'Roll number is required as text.' });
  }

  if (typeof studentName !== 'string' || !studentName.trim()) {
    _cleanFile(file.path);
    return res.status(400).json({ success: false, error: 'Student name is required as text.' });
  }

  if (!sessionId) {
    _cleanFile(file.path);
    return res.status(400).json({ success: false, error: 'Session ID is required. Select a finalized exam session first.' });
  }

  let storedFile = null;
  let previousSheet = null;
  const identity = { teacherId: req.teacher._id, sessionId, rollNumber: rollNumber.trim() };

  try {
    if (file.size > limits.maxAnswerSheetBytes) {
      const err = new Error('Answer sheet exceeds the supported size limit.');
      err.statusCode = 413;
      throw err;
    }
    const verifiedMime = await validateStoredSheet(file.path, file.originalname, file.mimetype);
    await assertOwnedSession(sessionId, req.teacher._id);
    previousSheet = await AnswerSheet.findOne(identity);
    if (previousSheet && (previousSheet.status !== 'uploaded' ||
        await EvaluationReport.exists({ answerSheetId: previousSheet._id }))) {
      _cleanFile(file.path);
      return res.status(409).json({ success: false, error: 'This submission has an evaluation. Keep its report and use a separate submission for a new attempt.' });
    }

    storedFile = await uploadAnswerSheetFile(file.path, {
      originalName: file.originalname,
      rollNumber: rollNumber.trim(),
      sessionId: sessionId || 'unassigned',
    });
    const fields = {
      studentName: studentName?.trim() || '',
      originalFilename: file.originalname,
      mimeType: verifiedMime,
      fileSize: file.size,
      fileUrl: storedFile.url,
      filePublicId: storedFile.publicId,
      fileResourceType: storedFile.resourceType,
      status: 'uploaded',
      evaluationId: null,
    };
    const sheetDoc = previousSheet
      ? await AnswerSheet.findOneAndUpdate(
          { ...identity, _id: previousSheet._id, status: 'uploaded', filePublicId: previousSheet.filePublicId },
          { $set: fields }, { new: true }
        )
      : await AnswerSheet.create({ ...identity, ...fields });
    if (!sheetDoc) {
      const conflict = new Error('Submission changed while uploading. Retry with the latest sheet.');
      conflict.statusCode = 409;
      throw conflict;
    }
    if (previousSheet?.filePublicId) {
      try {
        await deleteAnswerSheetFile({ publicId: previousSheet.filePublicId, resourceType: previousSheet.fileResourceType });
      } catch (cleanupErr) {
        console.warn('[ocrController] Old uploaded asset cleanup failed:', previousSheet.filePublicId, cleanupErr.message);
      }
    }
    _cleanFile(file.path);
    return res.status(200).json({
      success: true,
      message: 'Answer sheet saved and ready for review.',
      data: { answerSheetId: sheetDoc._id, rollNumber: sheetDoc.rollNumber,
        studentName: sheetDoc.studentName, sessionId: sheetDoc.sessionId, fileUrl: sheetDoc.fileUrl },
    });
  } catch (err) {
    if (storedFile) {
      try { await deleteAnswerSheetFile(storedFile); }
      catch (cleanupErr) { console.error('[ocrController] Orphaned asset requires cleanup:', storedFile.publicId, cleanupErr.message); }
    }
    _cleanFile(file.path);
    if (err.statusCode) {
      return res.status(err.statusCode).json({ success: false, error: err.message });
    }
    console.error('[ocrController] Upload failed:', err.message);
    return next(err);
  }

};

const listAnswerSheets = async (req, res, next) => {
  try {
    const session = await assertOwnedSession(req.params.sessionId, req.teacher._id);
    const sheets = await AnswerSheet.find({
      teacherId: req.teacher._id,
      sessionId: session._id,
    })
      .sort({ createdAt: 1 });

    return res.json({
      success: true,
      sheets: sheets.map((s) => ({
        id: s._id,
        rollNumber: s.rollNumber,
        studentName: s.studentName,
        status: s.status,
        fileUrl: s.fileUrl,
        mimeType: s.mimeType,
        originalFilename: s.originalFilename,
        evaluationId: s.evaluationId,
        evaluationLeaseUntil: s.evaluationLeaseUntil,
        createdAt: s.createdAt,
      })),
    });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, error: err.message });
    next(err);
  }
};

const getAnswerSheet = async (req, res, next) => {
  try {
    const sheet = await AnswerSheet.findById(req.params.sheetId).lean();
    if (!sheet) {
      res.status(404);
      return next(new Error('Answer sheet not found.'));
    }
    if (sheet.teacherId && sheet.teacherId.toString() !== req.teacher._id.toString()) {
      return res.status(403).json({ success: false, error: 'Not authorised' });
    }
    return res.json({ success: true, data: sheet });
  } catch (err) {
    return next(err);
  }
};

function _cleanFile(filePath) {
  try { if (filePath) fs.unlinkSync(filePath); } catch { /* ignore */ }
}

module.exports = {
  detectAnswerSheetIdentity,
  extractAnswerSheet,
  listAnswerSheets,
  getAnswerSheet,
};
