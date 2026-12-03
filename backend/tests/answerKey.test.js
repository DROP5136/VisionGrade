jest.mock('../models/Project', () => ({ findById: jest.fn(), findOneAndUpdate: jest.fn() }));
jest.mock('../models/ExamSession', () => ({ findOne: jest.fn(), exists: jest.fn(), create: jest.fn() }));
jest.mock('../models/sourceDocument', () => ({ find: jest.fn() }));
jest.mock('../services/answerGenerationService', () => ({ generateModelAnswers: jest.fn() }));

const mongoose = require('mongoose');
const Project = require('../models/Project');
const ExamSession = require('../models/ExamSession');
const SourceDocument = require('../models/sourceDocument');
const { generateModelAnswers } = require('../services/answerGenerationService');
const { getAnswerDraft, generateAnswerDraft, saveAnswerDraft, approveAnswerDraft, approveAllAnswerDrafts, finalizeSession } = require('../controllers/sessionController');
const { validateAnswer } = require('../utils/answerKey');

const teacherId = '507f1f77bcf86cd799439011';
const projectId = '507f1f77bcf86cd799439012';
const q1 = '507f1f77bcf86cd799439013';
const q2 = '507f1f77bcf86cd799439014';
const question = (id, type = 'ShortAnswer') => ({
  _id: id, approved: true, answerStatus: 'pending', answerSource: null,
  type, marks: 2, questionText: 'Explain the concept', options: type === 'MCQ' ? ['A. Yes', 'B. No'] : [],
  correctAnswer: type === 'MCQ' ? 'A' : '', modelAnswer: '', markingCriteria: [],
  toObject() { return { ...this }; },
});
const answer = (id) => ({ sourceQuestionId: id, correctAnswer: '', modelAnswer: 'A clear explanation',
  markingCriteria: [{ point: 'Correct concept', marks: 2 }], explanation: 'Source supports this answer' });
const project = (...questions) => ({ _id: projectId, teacherId, __v: 0, title: 'Exam',
  generatedQuestions: questions, examInfo: { examTitle: 'Exam', durationMinutes: 90 } });
const response = () => {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
};
const request = (body = {}, params = {}) => ({ teacher: { _id: teacherId }, params: { projectId, ...params }, body });

beforeEach(() => {
  jest.clearAllMocks();
  ExamSession.findOne.mockResolvedValue(null);
  ExamSession.exists.mockResolvedValue(false);
  SourceDocument.find.mockResolvedValue([{ filename: 'course.pdf', extractedText: 'Relevant course text', pages: [] }]);
});

test('valid generated answers are paired by stable ID and persisted as drafts', async () => {
  const record = project(question(q1), question(q2));
  Project.findById.mockResolvedValue(record);
  generateModelAnswers.mockResolvedValue({ provider: 'mock-provider', answers: [answer(q2), answer(q1)] });
  Project.findOneAndUpdate.mockImplementation(async () => record);
  const res = response();
  await generateAnswerDraft(request(), res, jest.fn());
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  expect(record.generatedQuestions.map((q) => q.answerStatus)).toEqual(['draft', 'draft']);
  expect(record.generatedQuestions.map((q) => q.answerProvider)).toEqual(['mock-provider', 'mock-provider']);
});

test('failed provider and incomplete responses leave saved questions unchanged', async () => {
  const record = project(question(q1));
  Project.findById.mockResolvedValue(record);
  generateModelAnswers.mockRejectedValueOnce(new Error('unavailable'));
  const res = response();
  await generateAnswerDraft(request(), res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(502);
  expect(Project.findOneAndUpdate).not.toHaveBeenCalled();
  expect(record.generatedQuestions[0].answerStatus).toBe('pending');
  generateModelAnswers.mockResolvedValueOnce({ provider: 'mock', answers: [] });
  await generateAnswerDraft(request(), response(), jest.fn());
  expect(Project.findOneAndUpdate).not.toHaveBeenCalled();
});

test('missing source material stops AI generation and leaves manual correction available', async () => {
  const record = project(question(q1));
  Project.findById.mockResolvedValue(record);
  SourceDocument.find.mockResolvedValue([]);
  const res = response();
  await generateAnswerDraft(request(), res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(400);
  expect(generateModelAnswers).not.toHaveBeenCalled();
});

test('teacher-edited drafts are not overwritten by generation', async () => {
  const edited = question(q1);
  edited.answerSource = 'teacher';
  edited.answerStatus = 'draft';
  edited.modelAnswer = 'Teacher answer';
  const record = project(edited, question(q2));
  Project.findById.mockResolvedValue(record);
  generateModelAnswers.mockResolvedValue({ provider: 'mock', answers: [answer(q2)] });
  Project.findOneAndUpdate.mockResolvedValue(record);
  await generateAnswerDraft(request(), response(), jest.fn());
  expect(generateModelAnswers.mock.calls[0][0]).toHaveLength(1);
  expect(edited.modelAnswer).toBe('Teacher answer');
});

test('an existing valid answer is reused as a review draft without calling a provider', async () => {
  const existing = question(q1);
  existing.modelAnswer = 'Previously saved valid explanation';
  existing.markingCriteria = [{ point: 'Correct concept', marks: 2 }];
  const record = project(existing);
  Project.findById.mockResolvedValue(record);
  Project.findOneAndUpdate.mockResolvedValue(record);
  await generateAnswerDraft(request(), response(), jest.fn());
  expect(generateModelAnswers).not.toHaveBeenCalled();
  expect(existing.answerStatus).toBe('draft');
});

test('MCQ answer draft uses the generated key without a second model call', async () => {
  const record = project(question(q1, 'MCQ'));
  Project.findById.mockResolvedValue(record);
  Project.findOneAndUpdate.mockImplementation(async () => record);
  const res = response();
  await generateAnswerDraft(request(), res, jest.fn());
  expect(generateModelAnswers).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  expect(record.generatedQuestions[0].markingCriteria).toEqual([{ point: 'Correct option identified', marks: 2 }]);
  expect(record.generatedQuestions[0].answerStatus).toBe('draft');
});

test('manual drafts survive reload and invalid drafts cannot be approved', async () => {
  const record = project(question(q1));
  Project.findById.mockResolvedValue(record);
  Project.findOneAndUpdate.mockImplementation(async () => { record.__v += 1; return record; });
  await saveAnswerDraft(request({ version: 0, modelAnswer: 'Teacher answer', correctAnswer: '', markingCriteria: [] }, { questionId: q1 }), response(), jest.fn());
  expect(record.generatedQuestions[0].answerSource).toBe('teacher');
  const loaded = response();
  await getAnswerDraft(request(), loaded, jest.fn());
  expect(loaded.json.mock.calls[0][0].draft.questions[0].modelAnswer).toBe('Teacher answer');
  const rejected = response();
  await approveAnswerDraft(request({ version: 1 }, { questionId: q1 }), rejected, jest.fn());
  expect(rejected.status).toHaveBeenCalledWith(400);
});

test('valid saved draft can be approved and finalized once', async () => {
  const record = project(question(q1));
  Project.findById.mockResolvedValue(record);
  Project.findOneAndUpdate.mockImplementation(async () => { record.__v += 1; return record; });
  await saveAnswerDraft(request({ version: 0, modelAnswer: 'Teacher answer', correctAnswer: '',
    markingCriteria: [{ point: 'Correct concept', marks: 2 }] }, { questionId: q1 }), response(), jest.fn());
  const approved = response();
  await approveAnswerDraft(request({ version: 1 }, { questionId: q1 }), approved, jest.fn());
  expect(approved.json.mock.calls[0][0].draft.questions[0].answerStatus).toBe('approved');
  const dbSession = { withTransaction: jest.fn(async (work) => work()), endSession: jest.fn() };
  const startSession = jest.spyOn(mongoose, 'startSession').mockResolvedValue(dbSession);
  ExamSession.create.mockResolvedValue([{ _id: q2, projectId, teacherId, questions: [{ questionNumber: 1, marks: 2 }] }]);
  try {
    const res = response();
    await finalizeSession(request(), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(200);
    expect(ExamSession.create).toHaveBeenCalledTimes(1);
  } finally { startSession.mockRestore(); }
});

test('approve all saves every valid draft in one versioned update', async () => {
  const first = question(q1);
  const second = question(q2);
  for (const q of [first, second]) {
    q.answerStatus = 'draft';
    q.modelAnswer = 'Correct explanation';
    q.markingCriteria = [{ point: 'Correct concept', marks: 2 }];
  }
  const record = project(first, second);
  Project.findById.mockResolvedValue(record);
  Project.findOneAndUpdate.mockImplementation(async () => { record.__v += 1; return record; });
  const res = response();
  await approveAllAnswerDrafts(request({ version: 0 }), res, jest.fn());
  expect(Project.findOneAndUpdate).toHaveBeenCalledTimes(1);
  expect(res.json.mock.calls[0][0].draft.questions.map((q) => q.answerStatus)).toEqual(['approved', 'approved']);
});

test('approve all rejects incomplete drafts without approving any answer', async () => {
  const first = question(q1);
  first.answerStatus = 'draft';
  first.modelAnswer = 'Correct explanation';
  first.markingCriteria = [{ point: 'Correct concept', marks: 2 }];
  const second = question(q2);
  second.answerStatus = 'draft';
  const record = project(first, second);
  Project.findById.mockResolvedValue(record);
  const res = response();
  await approveAllAnswerDrafts(request({ version: 0 }), res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(400);
  expect(first.answerStatus).toBe('draft');
  expect(Project.findOneAndUpdate).not.toHaveBeenCalled();
});

test('stale draft saves and finalization claims cannot overwrite newer work', async () => {
  const record = project(question(q1));
  Project.findById.mockResolvedValue(record);
  const stale = response();
  await saveAnswerDraft(request({ version: -1, modelAnswer: 'Stale', markingCriteria: [] }, { questionId: q1 }), stale, jest.fn());
  expect(stale.status).toHaveBeenCalledWith(409);
  expect(Project.findOneAndUpdate).not.toHaveBeenCalled();

  record.generatedQuestions[0].answerStatus = 'approved';
  record.generatedQuestions[0].modelAnswer = 'Valid answer';
  record.generatedQuestions[0].markingCriteria = [{ point: 'Correct idea', marks: 2 }];
  Project.findOneAndUpdate.mockResolvedValue(null);
  const dbSession = { withTransaction: jest.fn(async (work) => work()), endSession: jest.fn() };
  const startSession = jest.spyOn(mongoose, 'startSession').mockResolvedValue(dbSession);
  try {
    const rejected = response();
    await finalizeSession(request(), rejected, jest.fn());
    expect(rejected.status).toHaveBeenCalledWith(409);
    expect(ExamSession.create).not.toHaveBeenCalled();
  } finally { startSession.mockRestore(); }
});

test('unapproved and invalid keys cannot finalize; existing session is returned without writes', async () => {
  const record = project(question(q1));
  Project.findById.mockResolvedValue(record);
  const rejected = response();
  await finalizeSession(request(), rejected, jest.fn());
  expect(rejected.status).toHaveBeenCalledWith(400);
  expect(ExamSession.create).not.toHaveBeenCalled();
  ExamSession.findOne.mockResolvedValue({ _id: q2, projectId, teacherId, questions: [], status: 'finalized' });
  const existing = response();
  await finalizeSession(request(), existing, jest.fn());
  expect(existing.status).toHaveBeenCalledWith(200);
  expect(Project.findOneAndUpdate).not.toHaveBeenCalled();
});

test('a preexisting finalized exam is shown as locked in the draft view', async () => {
  Project.findById.mockResolvedValue(project(question(q1)));
  ExamSession.exists.mockResolvedValue(true);
  const res = response();
  await getAnswerDraft(request(), res, jest.fn());
  expect(res.json.mock.calls[0][0].draft.finalized).toBe(true);
});

test('criterion totals, MCQ keys, and fill-in alternatives validate', () => {
  const mcq = question(q1, 'MCQ');
  mcq.modelAnswer = 'Yes, because it holds';
  mcq.markingCriteria = [{ point: 'Correct option', marks: 2 }];
  expect(validateAnswer(mcq)).toEqual([]);
  mcq.correctAnswer = 'Z';
  expect(validateAnswer(mcq).join(' ')).toMatch(/MCQ key/);
  const fill = question(q2, 'FillInTheBlanks');
  fill.correctAnswer = 'colour';
  fill.acceptedAnswers = ['color'];
  fill.modelAnswer = 'The missing word is colour.';
  fill.markingCriteria = [{ point: 'Correct word', marks: 2 }];
  expect(validateAnswer(fill)).toEqual([]);
  fill.markingCriteria[0].marks = 1;
  expect(validateAnswer(fill).join(' ')).toMatch(/criterion marks/);
});
