const mockGeminiGenerate = jest.fn();
const mockGroqCreate = jest.fn();
const mockPrepare = jest.fn();
jest.mock('@google/genai', () => ({ GoogleGenAI: jest.fn().mockImplementation(() => ({ models: { generateContent: mockGeminiGenerate } })) }));
jest.mock('openai', () => jest.fn().mockImplementation(() => ({ chat: { completions: { create: mockGroqCreate } } })));
jest.mock('../services/pdfVisionService', () => ({ prepareVisionFallback: mockPrepare }));

const oldGemini = process.env.GEMINI_API_KEY;
const oldGroq = process.env.GROQ_API_KEY;
process.env.GEMINI_API_KEY = 'unit-test-gemini';
process.env.GROQ_API_KEY = 'unit-test-groq';
const { evaluateAnswerSheet, visionContent } = require('../services/evaluationService');

afterAll(() => {
  if (oldGemini === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = oldGemini;
  if (oldGroq === undefined) delete process.env.GROQ_API_KEY;
  else process.env.GROQ_API_KEY = oldGroq;
});

const question = { questionNumber: 1, questionText: 'Select the correct option', type: 'MCQ', marks: 1,
  options: ['A. Yes', 'B. No'], correctAnswer: 'A', modelAnswer: 'Yes',
  markingCriteria: [{ point: 'Correct option/answer identified', marks: 1 }] };
const evaluated = JSON.stringify({ evaluations: [{ questionNumber: 1, studentAnswer: 'A', marksAwarded: 1,
  criteria: [{ point: 'Correct option/answer identified', matchLevel: 'full', marksAwarded: 1 }],
  strengths: [], weaknesses: [], feedback: 'Correct.' }] });

beforeEach(() => {
  jest.clearAllMocks();
  mockGeminiGenerate.mockRejectedValue(new Error('Invalid provider response'));
  mockGroqCreate.mockResolvedValue({ choices: [{ message: { content: evaluated } }] });
  mockPrepare.mockResolvedValue({ images: [
    { mimeType: 'image/png', base64: 'page-one', pageNumber: 1 },
    { mimeType: 'image/png', base64: 'page-two', pageNumber: 2 },
  ] });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); });

test('PDF falls back to every rendered page in order when Gemini fails', async () => {
  const media = { mimeType: 'application/pdf', base64: Buffer.from('%PDF-1.7').toString('base64') };
  const report = await evaluateAnswerSheet({ questions: [question], examInfo: { examTitle: 'Exam', totalMarks: 1 }, sheetMedia: media });
  expect(report.marksObtained).toBe(1);
  expect(mockPrepare).toHaveBeenCalledWith(media);
  const content = mockGroqCreate.mock.calls[0][0].messages[0].content;
  expect(content.filter((part) => part.type === 'image_url').map((part) => part.image_url.url))
    .toEqual(['data:image/png;base64,page-one', 'data:image/png;base64,page-two']);
  expect(content.filter((part) => part.type === 'text').slice(1).map((part) => part.text))
    .toEqual(['Page 1 of 2', 'Page 2 of 2']);
});

test('failed page conversion cannot produce a successful evaluation', async () => {
  mockPrepare.mockRejectedValue(new Error('page 2 did not render'));
  await expect(evaluateAnswerSheet({ questions: [question], examInfo: {},
    sheetMedia: { mimeType: 'application/pdf', base64: 'cGRm' } })).rejects.toThrow(/page 2 did not render/);
  expect(mockGroqCreate).not.toHaveBeenCalled();
});

test('vision content retains all image entries', () => {
  expect(visionContent('Assess', { images: [{ mimeType: 'image/png', base64: 'a' }, { mimeType: 'image/png', base64: 'b' }] })
    .filter((part) => part.type === 'image_url')).toHaveLength(2);
});
