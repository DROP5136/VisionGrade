const { parseAnswerResponse } = require('../services/answerGenerationService');

const questions = [
  { _id: 'q-one', type: 'ShortAnswer', marks: 2, questionText: 'Explain one' },
  { _id: 'q-two', type: 'ShortAnswer', marks: 2, questionText: 'Explain two' },
];
const answer = (sourceQuestionId) => ({ sourceQuestionId, correctAnswer: '',
  modelAnswer: `Explanation for ${sourceQuestionId}`,
  markingCriteria: [{ point: 'Correct explanation', marks: 2 }] });
const parse = (answers) => parseAnswerResponse(JSON.stringify({ answers }), questions, 0);

test('reordered generated answers retain the exact source question ID', () => {
  expect(parse([answer('q-two'), answer('q-one')]).map((a) => a.modelAnswer))
    .toEqual(['Explanation for q-one', 'Explanation for q-two']);
});

test('missing, duplicate, and unknown IDs fail instead of receiving positional answers', () => {
  expect(() => parse([answer('q-one')])).toThrow(/incomplete/);
  expect(() => parse([answer('q-one'), answer('q-one')])).toThrow(/duplicate/);
  expect(() => parse([answer('q-one'), answer('q-other')])).toThrow(/unknown/);
});

test('empty, malformed, and invalid criterion responses fail', () => {
  expect(() => parseAnswerResponse('{}', questions, 0)).toThrow(/answers/);
  expect(() => parse([answer('q-one'), { ...answer('q-two'), modelAnswer: '' }])).toThrow(/model answer/);
  expect(() => parse([answer('q-one'), { ...answer('q-two'), markingCriteria: [{ point: 'Partial', marks: 1 }] }])).toThrow(/criterion marks/);
});

test('fill-in answers without optional alternatives generate a valid draft', () => {
  const fill = { _id: 'q-fill', type: 'FillInTheBlanks', marks: 1,
    questionText: 'The cell membrane is ____.' };
  const response = { sourceQuestionId: 'q-fill', correctAnswer: 'selectively permeable',
    modelAnswer: 'The cell membrane is selectively permeable.',
    markingCriteria: [{ point: 'Correct answer identified', marks: 1 }] };
  const result = parseAnswerResponse(JSON.stringify({ answers: [response] }), [fill], 0);
  expect(result[0].acceptedAnswers).toEqual([]);
  expect(result[0].correctAnswer).toBe('selectively permeable');
});
