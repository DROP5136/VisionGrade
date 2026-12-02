jest.mock('../models/answer-sheet', () => ({ create: jest.fn(), findOne: jest.fn(), findById: jest.fn(), findOneAndUpdate: jest.fn(), find: jest.fn(), updateOne: jest.fn() }));
jest.mock('../models/evaluation-report', () => ({ exists: jest.fn(), findOne: jest.fn(), findById: jest.fn(), find: jest.fn(), findOneAndUpdate: jest.fn() }));
jest.mock('../models/evaluation-history', () => ({ create: jest.fn() }));
jest.mock('../models/ExamSession', () => ({ findById: jest.fn(), findOne: jest.fn(), create: jest.fn() }));
jest.mock('../models/Project', () => ({ findById: jest.fn(), findOneAndUpdate: jest.fn() }));
jest.mock('../models/sourceDocument', () => ({ create: jest.fn(), deleteMany: jest.fn(), find: jest.fn() }));
jest.mock('../config/multer', () => ({ uploadPDFAsync: jest.fn() }));
jest.mock('../services/pdfService', () => ({ uploadAndParsePDF: jest.fn() }));
jest.mock('../config/cloudinary', () => ({ uploader: { destroy: jest.fn() } }));
jest.mock('../services/documentService', () => ({ uploadAnswerSheetFile: jest.fn(), deleteAnswerSheetFile: jest.fn(), fetchAnswerSheetMedia: jest.fn() }));
jest.mock('../utils/fileValidation', () => ({ validateStoredSheet: jest.fn().mockResolvedValue('image/png'), validateCoursePdf: jest.fn(), validateCourseDocument: jest.fn() }));
jest.mock('../services/evaluationService', () => ({ evaluateAnswerSheet: jest.fn() }));
jest.mock('../services/answerGenerationService', () => ({ generateModelAnswers: jest.fn() }));
jest.mock('../services/studentIdentityService', () => ({ detectStudentIdentity: jest.fn() }));

const AnswerSheet = require('../models/answer-sheet');
const EvaluationReport = require('../models/evaluation-report');
const EvaluationHistory = require('../models/evaluation-history');
const ExamSession = require('../models/ExamSession');
const Project = require('../models/Project');
const SourceDocument = require('../models/sourceDocument');
const { uploadPDFAsync } = require('../config/multer');
const { uploadAndParsePDF } = require('../services/pdfService');
const cloudinary = require('../config/cloudinary');
const media = require('../services/documentService');
const grading = require('../services/evaluationService');
const answers = require('../services/answerGenerationService');
const { extractAnswerSheet, detectAnswerSheetIdentity } = require('../controllers/ocrController');
const { detectStudentIdentity } = require('../services/studentIdentityService');
const fs = require('fs');
const { evaluateAllSheets, evaluateOneSheet, listReports, overrideMarks } = require('../controllers/evaluationController');
const { finalizeSession } = require('../controllers/sessionController');
const { uploadPDFs } = require('../controllers/questionController');
const mongoose = require('mongoose');

const teacherId = '507f1f77bcf86cd799439011';
const sessionId = '507f1f77bcf86cd799439012';
const sheetId = '507f1f77bcf86cd799439013';
const makeResponse = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() });
const session = { _id: sessionId, teacherId, questions: [{ questionNumber: 1, marks: 1, questionText: 'Explain the concept',
  type: 'ShortAnswer', modelAnswer: 'Correct answer', markingCriteria: [{ point: 'Correct idea', marks: 1 }] }], totalMarks: 1 };

test('Module 2 refuses a finalized session with an incomplete answer key', async () => {
  const invalid = { ...session, questions: [{ questionNumber: 1, type: 'ShortAnswer', marks: 1 }] };
  ExamSession.findById.mockResolvedValue(invalid);
  const res = makeResponse();
  await evaluateAllSheets({ params: { sessionId }, teacher: { _id: teacherId } }, res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(400);
  expect(AnswerSheet.find).not.toHaveBeenCalled();
});

beforeEach(() => {
  jest.clearAllMocks();
  ExamSession.findById.mockReturnValue({ select: jest.fn().mockResolvedValue(session), then: (resolve) => Promise.resolve(session).then(resolve) });
  EvaluationReport.exists.mockResolvedValue(false);
  EvaluationReport.findOne.mockResolvedValue(null);
  media.uploadAnswerSheetFile.mockResolvedValue({ url: 'cloud-url', publicId: 'asset', resourceType: 'image' });
  media.deleteAnswerSheetFile.mockResolvedValue({});
});

test('identity check returns suggested details without storing a sheet', async () => {
  const readFile = jest.spyOn(fs.promises, 'readFile').mockResolvedValue(Buffer.from('image'));
  const unlink = jest.spyOn(fs, 'unlinkSync').mockImplementation(() => {});
  detectStudentIdentity.mockResolvedValue({ studentName: 'Aarav Sharma', rollNumber: 'CS-014' });
  const res = makeResponse();
  await detectAnswerSheetIdentity({ file: { path: 'temporary-sheet', originalname: 'sheet.png', mimetype: 'image/png', size: 5 } }, res);
  expect(res.json).toHaveBeenCalledWith({ success: true,
    data: { studentName: 'Aarav Sharma', rollNumber: 'CS-014' } });
  expect(AnswerSheet.create).not.toHaveBeenCalled();
  expect(unlink).toHaveBeenCalledWith('temporary-sheet');
  readFile.mockRestore();
  unlink.mockRestore();
});

test('failed sheet persistence returns an error and cleans the newly uploaded asset', async () => {
  AnswerSheet.findOne.mockResolvedValue(null);
  AnswerSheet.create = jest.fn().mockRejectedValue(new Error('database unavailable'));
  const res = makeResponse();
  const next = jest.fn();
  await extractAnswerSheet({ file: { path: '', originalname: 'sheet.png', mimetype: 'image/png', size: 5 },
    body: { rollNumber: 'R1', studentName: 'Student One', sessionId }, teacher: { _id: teacherId } }, res, next);
  expect(res.json).not.toHaveBeenCalled();
  expect(media.deleteAnswerSheetFile).toHaveBeenCalledWith(expect.objectContaining({ publicId: 'asset' }));
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'database unavailable' }));
});

test('completed sheet replacement is rejected before uploading a new asset', async () => {
  AnswerSheet.findOne.mockResolvedValue({ _id: sheetId, status: 'evaluated' });
  const res = makeResponse();
  await extractAnswerSheet({ file: { path: '', originalname: 'sheet.png' },
    body: { rollNumber: 'R1', studentName: 'Student One', sessionId }, teacher: { _id: teacherId } }, res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(409);
  expect(media.uploadAnswerSheetFile).not.toHaveBeenCalled();
});

test('a successful upload returns its persisted sheet ID', async () => {
  AnswerSheet.findOne.mockResolvedValue(null);
  AnswerSheet.create = jest.fn().mockResolvedValue({ _id: sheetId, rollNumber: 'R1', studentName: '', sessionId, fileUrl: 'cloud-url' });
  const res = makeResponse();
  await extractAnswerSheet({ file: { path: '', originalname: 'sheet.png', mimetype: 'image/png', size: 5 },
    body: { rollNumber: 'R1', studentName: 'Student One', sessionId }, teacher: { _id: teacherId } }, res, jest.fn());
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true,
    data: expect.objectContaining({ answerSheetId: sheetId }) }));
  expect(media.deleteAnswerSheetFile).not.toHaveBeenCalled();
});

test('malformed sheet identity returns 400 before storage or database work', async () => {
  for (const body of [{ rollNumber: 123, sessionId }, { rollNumber: 'R1', studentName: {}, sessionId },
    { rollNumber: 'R1', studentName: '', sessionId }]) {
    const res = makeResponse();
    await extractAnswerSheet({ file: { path: '', originalname: 'sheet.png' }, body,
      teacher: { _id: teacherId } }, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(400);
  }
  expect(media.uploadAnswerSheetFile).not.toHaveBeenCalled();
  expect(AnswerSheet.findOne).not.toHaveBeenCalled();
});

test('a competing replacement leaves the existing sheet intact and removes the losing upload', async () => {
  AnswerSheet.findOne.mockResolvedValue({ _id: sheetId, status: 'uploaded', filePublicId: 'old' });
  AnswerSheet.findOneAndUpdate.mockResolvedValue(null);
  const res = makeResponse();
  await extractAnswerSheet({ file: { path: '', originalname: 'sheet.png', mimetype: 'image/png', size: 5 },
    body: { rollNumber: 'R1', studentName: 'Student One', sessionId }, teacher: { _id: teacherId } }, res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(409);
  expect(media.deleteAnswerSheetFile).toHaveBeenCalledWith(expect.objectContaining({ publicId: 'asset' }));
});

test('bulk scoring selects pending sheets only', async () => {
  AnswerSheet.find.mockReturnValue({ sort: jest.fn().mockResolvedValue([]) });
  const res = makeResponse();
  await evaluateAllSheets({ params: { sessionId }, teacher: { _id: teacherId } }, res, jest.fn());
  expect(AnswerSheet.find).toHaveBeenCalledWith(expect.objectContaining({ status: 'uploaded' }));
  expect(res.status).toHaveBeenCalledWith(400);
  expect(grading.evaluateAnswerSheet).not.toHaveBeenCalled();
});

test('a legacy stale report is excluded from current class results', async () => {
  EvaluationReport.find.mockReturnValue({ sort: jest.fn().mockResolvedValue([
    { _id: '507f1f77bcf86cd799439014', percentage: 90 },
  ]) });
  AnswerSheet.find.mockResolvedValue([{ _id: sheetId, status: 'evaluated', evaluationId: null }]);
  const res = makeResponse();
  await listReports({ params: { sessionId }, teacher: { _id: teacherId } }, res, jest.fn());
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reports: [],
    summary: expect.objectContaining({ evaluated: 0, averagePercentage: 0 }) }));
});

test('a concurrent scorer cannot grade when the atomic claim fails', async () => {
  AnswerSheet.findById.mockResolvedValue({ _id: sheetId, teacherId, sessionId, filePublicId: 'asset' });
  AnswerSheet.findOneAndUpdate.mockResolvedValue(null);
  const res = makeResponse();
  await evaluateOneSheet({ params: { sheetId }, teacher: { _id: teacherId }, body: {} }, res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(409);
  expect(grading.evaluateAnswerSheet).not.toHaveBeenCalled();
});

test('failed grading releases its claim so a pending sheet can be retried', async () => {
  AnswerSheet.findById.mockResolvedValue({ _id: sheetId, teacherId, sessionId, filePublicId: 'asset' });
  AnswerSheet.findOneAndUpdate.mockImplementation(async (_filter, update) => ({
    _id: sheetId, teacherId, sessionId, filePublicId: 'asset', evaluationRunId: update.$set.evaluationRunId,
  }));
  media.fetchAnswerSheetMedia.mockRejectedValue(new Error('download failed'));
  AnswerSheet.updateOne.mockResolvedValue({ modifiedCount: 1 });
  const next = jest.fn();
  await evaluateOneSheet({ params: { sheetId }, teacher: { _id: teacherId }, body: {} }, makeResponse(), next);
  expect(grading.evaluateAnswerSheet).not.toHaveBeenCalled();
  expect(AnswerSheet.updateOne).toHaveBeenCalledWith(
    expect.objectContaining({ status: 'evaluating', evaluationRunId: expect.any(String) }),
    expect.objectContaining({ $set: { status: 'uploaded' } })
  );
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'download failed' }));
});

test('successful scoring commits report and sheet status together', async () => {
  const dbSession = { withTransaction: jest.fn(async (work) => work()), endSession: jest.fn() };
  const startSession = jest.spyOn(mongoose, 'startSession').mockResolvedValue(dbSession);
  AnswerSheet.findById.mockResolvedValue({ _id: sheetId, teacherId, sessionId, filePublicId: 'asset' });
  AnswerSheet.findOneAndUpdate.mockImplementation(async (_filter, update) => ({
    _id: sheetId, teacherId, sessionId, filePublicId: 'asset', evaluationRunId: update.$set.evaluationRunId,
  }));
  media.fetchAnswerSheetMedia.mockResolvedValue({ base64: 'image' });
  grading.evaluateAnswerSheet.mockResolvedValue({ totalMarks: 1, marksObtained: 1, percentage: 100, questionEvals: [], provider: 'mock' });
  EvaluationReport.findOne.mockResolvedValueOnce(null)
    .mockReturnValueOnce({ session: jest.fn().mockResolvedValue(null) });
  EvaluationReport.findOneAndUpdate.mockResolvedValue({ _id: '507f1f77bcf86cd799439014', questionEvals: [] });
  AnswerSheet.updateOne.mockResolvedValue({ modifiedCount: 1 });
  const res = makeResponse();
  try {
    await evaluateOneSheet({ params: { sheetId }, teacher: { _id: teacherId }, body: {} }, res, jest.fn());
    expect(dbSession.withTransaction).toHaveBeenCalledTimes(1);
    expect(AnswerSheet.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'evaluating', filePublicId: 'asset' }),
      expect.objectContaining({ $set: expect.objectContaining({ status: 'evaluated' }) }),
      { session: dbSession }
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  } finally {
    startSession.mockRestore();
  }
});

test('a changed submission aborts evaluation persistence and releases the claim', async () => {
  const dbSession = { withTransaction: jest.fn(async (work) => work()), endSession: jest.fn() };
  const startSession = jest.spyOn(mongoose, 'startSession').mockResolvedValue(dbSession);
  AnswerSheet.findById.mockResolvedValue({ _id: sheetId, teacherId, sessionId, filePublicId: 'asset' });
  AnswerSheet.findOneAndUpdate.mockImplementation(async (_filter, update) => ({
    _id: sheetId, teacherId, sessionId, filePublicId: 'asset', evaluationRunId: update.$set.evaluationRunId,
  }));
  media.fetchAnswerSheetMedia.mockResolvedValue({ base64: 'image' });
  grading.evaluateAnswerSheet.mockResolvedValue({ totalMarks: 1, marksObtained: 1, percentage: 100, questionEvals: [] });
  EvaluationReport.findOne.mockResolvedValueOnce(null)
    .mockReturnValueOnce({ session: jest.fn().mockResolvedValue(null) });
  EvaluationReport.findOneAndUpdate.mockResolvedValue({ _id: '507f1f77bcf86cd799439014' });
  AnswerSheet.updateOne.mockResolvedValueOnce({ modifiedCount: 0 }).mockResolvedValueOnce({ modifiedCount: 1 });
  const res = makeResponse();
  try {
    await evaluateOneSheet({ params: { sheetId }, teacher: { _id: teacherId }, body: {} }, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).not.toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(AnswerSheet.updateOne).toHaveBeenCalledTimes(2);
  } finally {
    startSession.mockRestore();
  }
});

test('explicit reevaluation archives the previous AI report in the same transaction', async () => {
  const dbSession = { withTransaction: jest.fn(async (work) => work()), endSession: jest.fn() };
  const startSession = jest.spyOn(mongoose, 'startSession').mockResolvedValue(dbSession);
  const oldReport = { _id: '507f1f77bcf86cd799439014', status: 'evaluated', teacherId,
    sessionId, answerSheetId: sheetId, toObject: () => ({ marksObtained: 0 }) };
  AnswerSheet.findById.mockResolvedValue({ _id: sheetId, teacherId, sessionId, filePublicId: 'asset' });
  AnswerSheet.findOneAndUpdate.mockImplementation(async (_filter, update) => ({
    _id: sheetId, teacherId, sessionId, filePublicId: 'asset', evaluationRunId: update.$set.evaluationRunId,
  }));
  media.fetchAnswerSheetMedia.mockResolvedValue({ base64: 'image' });
  grading.evaluateAnswerSheet.mockResolvedValue({ totalMarks: 1, marksObtained: 1, percentage: 100, questionEvals: [], provider: 'mock' });
  EvaluationReport.findOne.mockResolvedValueOnce(oldReport)
    .mockReturnValueOnce({ session: jest.fn().mockResolvedValue(oldReport) });
  EvaluationReport.findOneAndUpdate.mockResolvedValue({ ...oldReport, questionEvals: [] });
  EvaluationHistory.create.mockResolvedValue([]);
  AnswerSheet.updateOne.mockResolvedValue({ modifiedCount: 1 });
  try {
    await evaluateOneSheet({ params: { sheetId }, teacher: { _id: teacherId }, body: { reevaluate: true } }, makeResponse(), jest.fn());
    expect(EvaluationHistory.create).toHaveBeenCalledWith([
      expect.objectContaining({ previousReportId: oldReport._id, report: { marksObtained: 0 } }),
    ], { session: dbSession });
  } finally {
    startSession.mockRestore();
  }
});

test('an override loses safely when another write changed the report version', async () => {
  const reportId = '507f1f77bcf86cd799439014';
  EvaluationReport.findById.mockResolvedValue({ _id: reportId, teacherId, answerSheetId: sheetId,
    __v: 2, totalMarks: 1, questionEvals: [{ questionNumber: 1, maxMarks: 1, marksAwarded: 0 }] });
  AnswerSheet.findById.mockResolvedValue({ status: 'evaluated', evaluationId: reportId });
  EvaluationReport.findOneAndUpdate.mockResolvedValue(null);
  const res = makeResponse();
  await overrideMarks({ params: { reportId }, teacher: { _id: teacherId },
    body: { overrides: [{ questionNumber: 1, marksAwarded: 1 }] } }, res, jest.fn());
  expect(EvaluationReport.findOneAndUpdate).toHaveBeenCalledWith(
    expect.objectContaining({ _id: reportId, __v: 2 }), expect.any(Object), { new: true }
  );
  expect(res.status).toHaveBeenCalledWith(409);
});

test('saving several marks flags only rows whose scores changed', async () => {
  const reportId = '507f1f77bcf86cd799439014';
  const report = { _id: reportId, teacherId, answerSheetId: sheetId, __v: 0, totalMarks: 4,
    questionEvals: [
      { questionNumber: 1, maxMarks: 2, marksAwarded: 1, originalMarksAwarded: 1, isOverridden: false },
      { questionNumber: 2, maxMarks: 2, marksAwarded: 1, originalMarksAwarded: 1, isOverridden: false },
    ] };
  EvaluationReport.findById.mockResolvedValue(report);
  AnswerSheet.findById.mockResolvedValue({ status: 'evaluated', evaluationId: reportId });
  EvaluationReport.findOneAndUpdate.mockImplementation(async () => report);
  await overrideMarks({ params: { reportId }, teacher: { _id: teacherId }, body: {
    overrides: [{ questionNumber: 1, marksAwarded: 1 }, { questionNumber: 2, marksAwarded: 2 }],
  } }, makeResponse(), jest.fn());
  expect(report.questionEvals.map((row) => row.isOverridden)).toEqual([false, true]);
  expect(report.questionEvals.map((row) => row.originalMarksAwarded)).toEqual([1, 1]);
});

test('restoring the original score clears its override label', async () => {
  const reportId = '507f1f77bcf86cd799439014';
  const report = { _id: reportId, teacherId, answerSheetId: sheetId, __v: 0, totalMarks: 2,
    questionEvals: [{ questionNumber: 1, maxMarks: 2, marksAwarded: 2,
      originalMarksAwarded: 1, overriddenMarks: 2, isOverridden: true }] };
  EvaluationReport.findById.mockResolvedValue(report);
  AnswerSheet.findById.mockResolvedValue({ status: 'evaluated', evaluationId: reportId });
  EvaluationReport.findOneAndUpdate.mockImplementation(async () => report);
  await overrideMarks({ params: { reportId }, teacher: { _id: teacherId }, body: {
    overrides: [{ questionNumber: 1, marksAwarded: 1 }],
  } }, makeResponse(), jest.fn());
  expect(report.questionEvals[0].isOverridden).toBe(false);
  expect(report.questionEvals[0].overriddenMarks).toBeUndefined();
});

test('finalizing an existing project returns its original session without generating or writing', async () => {
  Project.findById.mockResolvedValue({ _id: sessionId, teacherId, generatedQuestions: [] });
  ExamSession.findOne.mockResolvedValue({ _id: sessionId, projectId: sessionId, questions: [], status: 'finalized' });
  const res = makeResponse();
  await finalizeSession({ params: { projectId: sessionId }, teacher: { _id: teacherId } }, res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(200);
  expect(answers.generateModelAnswers).not.toHaveBeenCalled();
});

test('new finalization saves only a teacher-approved answer key in one transaction', async () => {
  const dbSession = { withTransaction: jest.fn(async (work) => work()), endSession: jest.fn() };
  const startSession = jest.spyOn(mongoose, 'startSession').mockResolvedValue(dbSession);
  Project.findById.mockResolvedValue({ _id: sessionId, teacherId, title: 'Exam', __v: 0,
    generatedQuestions: [{ approved: true, answerStatus: 'approved', marks: 1, questionText: 'Question?', type: 'ShortAnswer',
      modelAnswer: 'Answer', markingCriteria: [{ point: 'Correct idea', marks: 1 }] }] });
  Project.findOneAndUpdate.mockResolvedValue({ _id: sessionId });
  ExamSession.findOne.mockResolvedValue(null);
  SourceDocument.find.mockResolvedValue([]);
  answers.generateModelAnswers.mockResolvedValue({ provider: 'mock', answers: [{ questionNumber: 1,
    modelAnswer: 'Answer', markingCriteria: [{ point: 'Correct idea', marks: 1 }] }] });
  ExamSession.create.mockResolvedValue([{ _id: sheetId, projectId: sessionId, teacherId,
    questions: [{ questionNumber: 1, marks: 1 }], status: 'finalized' }]);
  try {
    const res = makeResponse();
    await finalizeSession({ params: { projectId: sessionId }, teacher: { _id: teacherId } }, res, jest.fn());
    expect(ExamSession.create).toHaveBeenCalledWith([expect.objectContaining({ projectId: sessionId })], { session: dbSession });
    expect(Project.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ _id: sessionId, __v: 0, answerKeyFinalizedAt: null }),
      expect.objectContaining({ $inc: { __v: 1 } }),
      expect.objectContaining({ session: dbSession })
    );
    expect(res.status).toHaveBeenCalledWith(200);
  } finally {
    startSession.mockRestore();
  }
});

test('failed multi-PDF upload rolls back only records and assets created in that request', async () => {
  uploadPDFAsync.mockResolvedValue();
  Project.create = jest.fn().mockResolvedValue({ _id: sessionId, save: jest.fn() });
  Project.deleteOne = jest.fn().mockResolvedValue({ deletedCount: 1 });
  SourceDocument.create.mockResolvedValue({ _id: sheetId });
  SourceDocument.deleteMany.mockResolvedValue({ deletedCount: 1 });
  uploadAndParsePDF.mockResolvedValueOnce({ url: 'cloud-url', publicId: 'new-pdf', resourceType: 'image', extractedText: 'text', pages: [], pageCount: 1 })
    .mockRejectedValueOnce(new Error('second PDF failed'));
  cloudinary.uploader.destroy.mockResolvedValue({});
  const next = jest.fn();
  await uploadPDFs({ files: { pdfs: [{ buffer: Buffer.from('%PDF-one'), originalname: 'one.pdf' },
    { buffer: Buffer.from('%PDF-two'), originalname: 'two.pdf' }] }, body: {}, teacher: { _id: teacherId } },
  makeResponse(), next);
  expect(SourceDocument.deleteMany).toHaveBeenCalledWith({ _id: { $in: [sheetId] }, projectId: sessionId });
  expect(Project.deleteOne).toHaveBeenCalledWith({ _id: sessionId, status: 'uploaded' });
  expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('new-pdf', { resource_type: 'image' });
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'second PDF failed' }));
});
