const Project = require('../models/Project');
const mongoose = require('mongoose');
const ExamSession = require('../models/ExamSession');
const SourceDocument = require('../models/sourceDocument');
const { generateModelAnswers } = require('../services/answerGenerationService');
const { validateAnswer, validateAnswerKey, applyDraft, mcqLetter } = require('../utils/answerKey');
const { buildQuestionPaperLatex, buildAnswerKeyLatex } = require('../services/latexExportService');
const { compileLatexToPdf } = require('../services/latexCompileService');
const { sanitizeFilename } = require('../utils/latexEscape');

const VALID_SESSION_DIFFICULTY = ['Easy', 'Medium', 'Hard'];
const sanitizeDifficulty = (d) => (VALID_SESSION_DIFFICULTY.includes(d) ? d : 'Medium');

const loadOwnedProject = async (projectId, teacherId) => {
  const project = await Project.findById(projectId);
  if (!project) {
    const err = new Error('Project not found');
    err.statusCode = 404;
    throw err;
  }
  if (project.teacherId.toString() !== teacherId.toString()) {
    const err = new Error('Not authorised');
    err.statusCode = 403;
    throw err;
  }
  return project;
};

const loadOwnedSession = async (sessionId, teacherId) => {
  const session = await ExamSession.findById(sessionId);
  if (!session) {
    const err = new Error('Session not found');
    err.statusCode = 404;
    throw err;
  }
  if (session.teacherId.toString() !== teacherId.toString()) {
    const err = new Error('Not authorised');
    err.statusCode = 403;
    throw err;
  }
  if (!session.questions?.length) {
    const err = new Error('Session has no questions to export');
    err.statusCode = 400;
    throw err;
  }
  return session;
};

const sendPdfExport = async (res, session, texBuilder, suffix) => {
  const tex = texBuilder(session);
  const base = sanitizeFilename(`${session.examTitle || 'exam'}-${suffix}`);
  const pdf = await compileLatexToPdf(tex, base);
  const filename = `${base}.pdf`;

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Length', pdf.length);
  return res.status(200).send(pdf);
};

/** Source documents in the shape the retrieval layer expects. */
const collectSourceDocuments = async (project) => {
  const docs = await SourceDocument.find({ projectId: project._id });

  const documents = docs
    .filter((d) => d.isSelected !== false)
    .map((d) => ({
      filename:      d.filename || 'Source document',
      pages:         (d.pages || []).map((p) => ({ num: p.num, text: p.text })),
      extractedText: (d.extractedText || '').trim(),
    }))
    .filter((d) => d.extractedText.length || d.pages.length);

  if (project.extractedText?.trim()) {
    documents.push({
      filename: project.title || 'Project text',
      pages: [],
      extractedText: project.extractedText.trim(),
    });
  }

  return documents;
};

const formatSession = (session) => ({
  id:              session._id,
  projectId:       session.projectId,
  examTitle:       session.examTitle,
  subject:         session.subject,
  totalMarks:      session.totalMarks,
  durationMinutes: session.durationMinutes,
  questionCount:   session.questionCount,
  status:          session.status,
  answerProvider:  session.answerProvider,
  finalizedAt:     session.finalizedAt,
  createdAt:       session.createdAt,
  questions:       session.questions.map((q) => ({
    id:             q._id?.toString(),
    questionNumber: q.questionNumber,
    topicName:      q.topicName,
    type:           q.type,
    difficulty:     q.difficulty,
    marks:          q.marks,
    questionText:   q.questionText,
    options:        q.options?.length ? q.options : null,
    correctAnswer:  q.correctAnswer,
    modelAnswer:    q.modelAnswer,
    markingScheme:  q.markingScheme,
    markingCriteria: q.markingCriteria || [],
    acceptedAnswers: q.acceptedAnswers || [],
    answerSource:   q.answerSource || null,
    answerProvider: q.answerProvider || null,
    explanation:    q.explanation,
  })),
});

const answerDraft = (project) => ({
  projectId: project._id,
  version: project.__v,
  finalizedAt: project.answerKeyFinalizedAt || null,
  finalized: Boolean(project.answerKeyFinalizedAt),
  questions: project.generatedQuestions.filter((q) => q.approved).map((q) => ({
    id: String(q._id),
    questionText: q.questionText,
    type: q.type,
    marks: q.marks,
    options: q.options || [],
    correctAnswer: q.correctAnswer || '',
    acceptedAnswers: q.acceptedAnswers || [],
    modelAnswer: q.modelAnswer || '',
    markingCriteria: q.markingCriteria || [],
    explanation: q.explanation || '',
    answerStatus: q.answerStatus || 'pending',
    answerSource: q.answerSource || null,
    answerProvider: q.answerProvider || null,
    errors: validateAnswer(q),
  })),
});

const errorWithStatus = (message, statusCode) => Object.assign(new Error(message), { statusCode });
const ensureNotFinalized = async (project) => {
  if (project.answerKeyFinalizedAt || await ExamSession.exists({ projectId: project._id })) {
    throw errorWithStatus('This exam is finalized; its answer key cannot be changed.', 409);
  }
};
const saveDraftVersion = async (project) => {
  const saved = await Project.findOneAndUpdate(
    { _id: project._id, teacherId: project.teacherId, __v: project.__v, answerKeyFinalizedAt: null },
    { $set: { generatedQuestions: project.generatedQuestions }, $inc: { __v: 1 } },
    { new: true, runValidators: true }
  );
  if (!saved) throw errorWithStatus('The project changed. Reload the answer key and retry.', 409);
  return saved;
};
const handleAnswerError = (err, res, next) => {
  if (err.statusCode) return res.status(err.statusCode).json({ success: false, error: err.message });
  return next(err);
};

const getAnswerDraft = async (req, res, next) => {
  try {
    const project = await loadOwnedProject(req.params.projectId, req.teacher._id);
    const draft = answerDraft(project);
    draft.finalized = draft.finalized || Boolean(await ExamSession.exists({ projectId: project._id }));
    res.json({ success: true, draft });
  } catch (err) { handleAnswerError(err, res, next); }
};

const generateAnswerDraft = async (req, res, next) => {
  try {
    const project = await loadOwnedProject(req.params.projectId, req.teacher._id);
    await ensureNotFinalized(project);
    const approved = project.generatedQuestions.filter((q) => q.approved);
    if (!approved.length) throw errorWithStatus('Approve questions before generating answers.', 400);
    const reusable = approved.filter((q) => (q.answerStatus || 'pending') === 'pending' && !validateAnswer(q).length);
    for (const q of reusable) q.answerStatus = 'draft';
    let localDrafts = 0;
    for (const q of approved) {
      if (q.type !== 'MCQ' || q.answerSource === 'teacher' || q.answerStatus === 'approved' ||
          ((q.answerStatus || 'pending') !== 'pending' && !validateAnswer(q).length)) continue;
      const letter = mcqLetter(q.correctAnswer, q.options || []);
      if (!letter) continue;
      const option = q.options[letter.charCodeAt(0) - 65];
      const answer = {
        correctAnswer: letter,
        modelAnswer: String(option).replace(/^[A-D][.):]\s*/i, '').trim(),
        markingCriteria: [{ point: 'Correct option identified', marks: Number(q.marks) }],
        explanation: q.explanation || '',
        acceptedAnswers: [],
      };
      if (validateAnswer({ ...q.toObject(), ...answer }).length) continue;
      applyDraft(q, answer, 'generated');
      q.answerProvider = 'local';
      localDrafts += 1;
    }
    const missing = approved.filter((q) => q.answerSource !== 'teacher' && q.answerStatus !== 'approved' &&
      ((q.answerStatus || 'pending') === 'pending' || validateAnswer(q).length));
    if (!missing.length) {
      const saved = reusable.length || localDrafts ? await saveDraftVersion(project) : project;
      return res.json({ success: true, draft: answerDraft(saved), message: 'No answers need generation; review the saved drafts.' });
    }
    const sourceDocuments = await collectSourceDocuments(project);
    if (!sourceDocuments.length) {
      throw errorWithStatus('No readable source material is available. Enter and approve answers manually.', 400);
    }
    const examInfo = {
      examTitle: project.examInfo?.examTitle || project.title,
      subject: project.examInfo?.subject || project.subject || project.detectedSubject || '',
      totalMarks: approved.reduce((sum, q) => sum + Number(q.marks), 0),
    };
    let generated;
    try {
      generated = await generateModelAnswers(missing.map((q) => ({
        _id: q._id, topicName: q.topicName, type: q.type, difficulty: q.difficulty,
        marks: q.marks, questionText: q.questionText, options: q.options,
        correctAnswer: q.correctAnswer, sourceEvidence: q.sourceEvidence,
      })), sourceDocuments, examInfo);
    } catch (err) {
      console.error('[sessionController] Answer generation failed:', err.message);
      throw errorWithStatus('Answer generation failed. Retry or enter answers manually.', 502);
    }
    const byId = new Map(generated.answers.map((a) => [String(a.sourceQuestionId), a]));
    if (byId.size !== missing.length || generated.answers.length !== missing.length) {
      throw errorWithStatus('Answer generation returned missing or duplicate question IDs.', 502);
    }
    for (const q of missing) {
      const answer = byId.get(String(q._id));
      if (!answer) throw errorWithStatus(`Answer generation omitted question ${q._id}.`, 502);
      const errors = validateAnswer({ ...q.toObject(), ...answer });
      if (errors.length) throw errorWithStatus(errors.join('; '), 502);
    }
    for (const q of missing) {
      applyDraft(q, byId.get(String(q._id)), 'generated');
      q.answerProvider = generated.provider;
    }
    const saved = await saveDraftVersion(project);
    res.json({ success: true, draft: answerDraft(saved), message: 'Generated answers saved as drafts for teacher review.' });
  } catch (err) { handleAnswerError(err, res, next); }
};

const saveAnswerDraft = async (req, res, next) => {
  try {
    const project = await loadOwnedProject(req.params.projectId, req.teacher._id);
    await ensureNotFinalized(project);
    if (Number(req.body.version) !== project.__v) throw errorWithStatus('The project changed. Reload the answer key and retry.', 409);
    const question = project.generatedQuestions.find((q) => String(q._id) === req.params.questionId && q.approved);
    if (!question) throw errorWithStatus('Approved question not found.', 404);
    const merged = {
      correctAnswer: req.body.correctAnswer ?? question.correctAnswer,
      modelAnswer: req.body.modelAnswer ?? question.modelAnswer,
      markingCriteria: req.body.markingCriteria ?? question.markingCriteria,
      acceptedAnswers: req.body.acceptedAnswers ?? question.acceptedAnswers ?? [],
      explanation: req.body.explanation ?? question.explanation,
    };
    if (!Array.isArray(merged.markingCriteria) ||
      merged.markingCriteria.some((c) => !c || typeof c !== 'object' || !Number.isFinite(Number(c.marks))) ||
      !Array.isArray(merged.acceptedAnswers) ||
      merged.acceptedAnswers.some((a) => typeof a !== 'string')) {
      throw errorWithStatus('Marking criteria and alternatives must be arrays.', 400);
    }
    applyDraft(question, merged, 'teacher');
    question.answerProvider = null;
    const saved = await saveDraftVersion(project);
    res.json({ success: true, draft: answerDraft(saved) });
  } catch (err) { handleAnswerError(err, res, next); }
};

const approveAnswerDraft = async (req, res, next) => {
  try {
    const project = await loadOwnedProject(req.params.projectId, req.teacher._id);
    await ensureNotFinalized(project);
    if (Number(req.body.version) !== project.__v) throw errorWithStatus('The project changed. Reload the answer key and retry.', 409);
    const question = project.generatedQuestions.find((q) => String(q._id) === req.params.questionId && q.approved);
    if (!question) throw errorWithStatus('Approved question not found.', 404);
    const errors = validateAnswer(question);
    if (errors.length) throw errorWithStatus(errors.join('; '), 400);
    if (question.answerStatus !== 'draft') throw errorWithStatus('Save an answer draft before approving it.', 400);
    question.answerStatus = 'approved';
    const saved = await saveDraftVersion(project);
    res.json({ success: true, draft: answerDraft(saved) });
  } catch (err) { handleAnswerError(err, res, next); }
};

const approveAllAnswerDrafts = async (req, res, next) => {
  try {
    const project = await loadOwnedProject(req.params.projectId, req.teacher._id);
    await ensureNotFinalized(project);
    if (Number(req.body.version) !== project.__v) throw errorWithStatus('The project changed. Reload the answer key and retry.', 409);
    const approvedQuestions = project.generatedQuestions.filter((q) => q.approved);
    if (!approvedQuestions.length) throw errorWithStatus('Approve questions before approving answers.', 400);
    const incomplete = approvedQuestions.filter((q) => q.answerStatus !== 'approved' &&
      (q.answerStatus !== 'draft' || validateAnswer(q).length));
    if (incomplete.length) {
      const numbers = incomplete.map((q) => approvedQuestions.indexOf(q) + 1).join(', ');
      throw errorWithStatus(`Save or correct the answer drafts for question(s) ${numbers} before approving all.`, 400);
    }
    const pending = approvedQuestions.filter((q) => q.answerStatus === 'draft');
    if (!pending.length) return res.json({ success: true, draft: answerDraft(project) });
    for (const q of pending) q.answerStatus = 'approved';
    const saved = await saveDraftVersion(project);
    res.json({ success: true, draft: answerDraft(saved) });
  } catch (err) { handleAnswerError(err, res, next); }
};

// POST /api/sessions/finalize/:projectId
const finalizeSession = async (req, res, next) => {
  try {
    const project = await loadOwnedProject(req.params.projectId, req.teacher._id);
    const existing = await ExamSession.findOne({ projectId: project._id });
    if (existing) return res.status(200).json({ success: true, session: formatSession(existing), message: 'Existing finalized exam session returned.' });
    const approved = project.generatedQuestions.filter((q) => q.approved);
    if (!approved.length) throw errorWithStatus('No approved questions found.', 400);
    const errors = validateAnswerKey(approved);
    if (errors.length) throw errorWithStatus(`Answer key is incomplete: ${errors.join('; ')}`, 400);
    if (approved.some((q) => q.answerStatus !== 'approved')) {
      throw errorWithStatus('Every answer must be explicitly approved before finalization.', 400);
    }
    const questions = approved.map((q, index) => ({
      sourceQuestionId: q._id,
      questionNumber: index + 1,
      topicName: q.topicName,
      type: q.type,
      difficulty: sanitizeDifficulty(q.difficulty),
      marks: q.marks,
      questionText: q.questionText,
      options: q.options || [],
      correctAnswer: q.correctAnswer,
      acceptedAnswers: q.acceptedAnswers || [],
      answerSource: q.answerSource,
      answerProvider: q.answerProvider,
      modelAnswer: q.modelAnswer,
      markingCriteria: q.markingCriteria,
      markingScheme: q.markingScheme,
      explanation: q.explanation,
    }));
    const dbSession = await mongoose.startSession();
    let session;
    try {
      await dbSession.withTransaction(async () => {
        const locked = await Project.findOneAndUpdate(
          { _id: project._id, teacherId: project.teacherId, __v: project.__v, answerKeyFinalizedAt: null },
          { $set: { answerKeyFinalizedAt: new Date() }, $inc: { __v: 1 } },
          { new: true, session: dbSession }
        );
        if (!locked) throw errorWithStatus('The project changed or was finalized. Reload and retry.', 409);
        [session] = await ExamSession.create([{
          projectId: project._id, teacherId: req.teacher._id,
          examTitle: project.examInfo?.examTitle || project.title,
          subject: project.examInfo?.subject || project.subject || project.detectedSubject || '',
          totalMarks: questions.reduce((sum, q) => sum + Number(q.marks), 0),
          durationMinutes: project.examInfo?.durationMinutes || 90,
          questionCount: questions.length, status: 'finalized', questions,
          answerProvider: 'teacher-approved', finalizedAt: new Date(),
        }], { session: dbSession });
      });
    } finally { await dbSession.endSession(); }
    res.status(200).json({ success: true, session: formatSession(session), message: 'Approved answer key finalized.' });
  } catch (err) { handleAnswerError(err, res, next); }
};
// GET /api/sessions
const listSessions = async (req, res, next) => {
  try {
    const sessions = await ExamSession.find({ teacherId: req.teacher._id })
      .sort({ finalizedAt: -1 })
      .select('-questions');

    return res.status(200).json({
      success: true,
      sessions: sessions.map((s) => ({
        id:            s._id,
        projectId:     s.projectId,
        examTitle:     s.examTitle,
        subject:       s.subject,
        totalMarks:    s.totalMarks,
        questionCount: s.questionCount,
        status:        s.status,
        answerProvider: s.answerProvider,
        hasAnswerKey:  Boolean(s.answerProvider),
        finalizedAt:   s.finalizedAt,
        createdAt:     s.createdAt,
      })),
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/sessions/:sessionId
const getSession = async (req, res, next) => {
  try {
    const session = await ExamSession.findById(req.params.sessionId);
    if (!session) {
      return res.status(404).json({ success: false, error: 'Session not found' });
    }
    if (session.teacherId.toString() !== req.teacher._id.toString()) {
      return res.status(403).json({ success: false, error: 'Not authorised' });
    }

    return res.status(200).json({
      success: true,
      session: formatSession(session),
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/sessions/:sessionId/export/question-paper
const exportQuestionPaper = async (req, res, next) => {
  try {
    const session = await loadOwnedSession(req.params.sessionId, req.teacher._id);
    await sendPdfExport(res, session, buildQuestionPaperLatex, 'question-paper');
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, error: err.message });
    next(err);
  }
};

// GET /api/sessions/:sessionId/export/answer-key
const exportAnswerKey = async (req, res, next) => {
  try {
    const session = await loadOwnedSession(req.params.sessionId, req.teacher._id);
    await sendPdfExport(res, session, buildAnswerKeyLatex, 'answer-key');
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, error: err.message });
    next(err);
  }
};

module.exports = {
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
};
