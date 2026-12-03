jest.mock('../models/Project', () => ({ findById: jest.fn() }));
jest.mock('../models/ExamSession', () => ({ exists: jest.fn() }));
jest.mock('../models/sourceDocument', () => ({ find: jest.fn() }));
jest.mock('../config/multer', () => ({ uploadPDFAsync: jest.fn() }));
jest.mock('../config/cloudinary', () => ({ uploader: { destroy: jest.fn() } }));
jest.mock('../services/pdfService', () => ({ uploadAndParsePDF: jest.fn() }));
jest.mock('../services/questionGenerationService', () => ({ generateQuestions: jest.fn() }));

const Project = require('../models/Project');
const ExamSession = require('../models/ExamSession');
const { updateQuestionHandler, regenerateSingleHandler, generateQuestionsHandler } = require('../controllers/questionController');
const { generateQuestions } = require('../services/questionGenerationService');
const SourceDocument = require('../models/sourceDocument');

const teacherId = '507f1f77bcf86cd799439011';
const projectId = '507f1f77bcf86cd799439012';
const questionId = '507f1f77bcf86cd799439013';
const makeResponse = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() });
const makeProject = () => ({ _id: projectId, teacherId, status: 'approved',
  generatedQuestions: [{ _id: { toString: () => questionId }, approved: true, answerStatus: 'approved',
    answerSource: 'teacher', modelAnswer: 'Original answer', markingScheme: '2 marks',
    markingCriteria: [{ point: 'Original criterion', marks: 2 }], acceptedAnswers: ['alternate'],
    questionText: 'Original question', topicName: 'Topic', type: 'ShortAnswer', marks: 2 }],
  save: jest.fn().mockResolvedValue(), topics: [], examInfo: {} });

beforeEach(() => { jest.clearAllMocks(); ExamSession.exists.mockResolvedValue(false); });

test('editing a question invalidates its previously approved answer', async () => {
  const project = makeProject();
  Project.findById.mockResolvedValue(project);
  const res = makeResponse();
  await updateQuestionHandler({ params: { projectId, questionId }, teacher: { _id: teacherId },
    body: { questionText: 'Revised question' } }, res, jest.fn());
  const changed = project.generatedQuestions[0];
  expect(changed.answerStatus).toBe('pending');
  expect(changed.modelAnswer).toBe('');
  expect(changed.markingCriteria).toEqual([]);
  expect(changed.approved).toBe(false);
  expect(project.save).toHaveBeenCalled();
});

test('regenerated question invalidates its old answer', async () => {
  const project = makeProject();
  Project.findById.mockResolvedValue(project);
  SourceDocument.find.mockResolvedValue([{ filename: 'course.pdf', extractedText: 'course content' }]);
  generateQuestions.mockResolvedValue({ questions: [{ questionText: 'New question', options: [], correctAnswer: '', explanation: '' }] });
  await regenerateSingleHandler({ body: { projectId, questionId }, teacher: { _id: teacherId } }, makeResponse(), jest.fn());
  expect(project.generatedQuestions[0].answerStatus).toBe('pending');
  expect(project.generatedQuestions[0].modelAnswer).toBe('');
});

test('an existing finalized exam cannot have its question or answer changed', async () => {
  const project = makeProject();
  Project.findById.mockResolvedValue(project);
  ExamSession.exists.mockResolvedValue(true);
  const res = makeResponse();
  await updateQuestionHandler({ params: { projectId, questionId }, teacher: { _id: teacherId },
    body: { questionText: 'Attempted change' } }, res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(409);
  expect(project.save).not.toHaveBeenCalled();
});

test('invalid generation request is rejected before project access or provider calls', async () => {
  const res = makeResponse();
  await generateQuestionsHandler({ body: { projectId, examInfo: { examTitle: 'Exam', totalMarks: 1,
    questionTypes: { MCQ: { count: 1000000, marks: 1 } } },
    topics: [{ topicName: 'A', marks: 1 }] }, teacher: { _id: teacherId } }, res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(400);
  expect(Project.findById).not.toHaveBeenCalled();
  expect(generateQuestions).not.toHaveBeenCalled();
});
