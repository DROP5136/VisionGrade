const { parseEvalResponse, stepMarkQuestion } = require('../services/evaluationService');

const descriptive = {
  questionNumber: 1,
  type: 'ShortAnswer',
  marks: 2,
  markingCriteria: [{ point: 'A stack follows last in first out order', marks: 2 }],
};

const response = (evaluations) => JSON.stringify({ evaluations });

describe('grading correctness', () => {
  test('contradictory wording receives the semantic criterion award, not keyword credit', () => {
    const answer = 'A stack does not follow last in first out order';
    const assessment = { criteria: [{ point: descriptive.markingCriteria[0].point, matchLevel: 'none', marksAwarded: 0 }] };
    expect(stepMarkQuestion(descriptive, assessment, answer)).toMatchObject({ marksAwarded: 0 });
  });

  test('MCQ awards only zero or full marks for an unambiguous letter or option text', () => {
    const question = { questionNumber: 2, type: 'MCQ', marks: 2, correctAnswer: 'A', options: ['A. Yes', 'B. No'] };
    expect(stepMarkQuestion(question, { marksAwarded: 1 }, 'B').marksAwarded).toBe(0);
    expect(stepMarkQuestion(question, { marksAwarded: 1 }, 'A').marksAwarded).toBe(2);
    expect(stepMarkQuestion(question, { marksAwarded: 0 }, 'Yes').marksAwarded).toBe(2);
    expect(stepMarkQuestion({ ...question, correctAnswer: 'Yes' }, { marksAwarded: 0 }, 'A').marksAwarded).toBe(2);
  });

  test('fill-in answers require an exact normalized match', () => {
    const question = { questionNumber: 3, type: 'FillInTheBlanks', marks: 1, correctAnswer: 'cat' };
    expect(stepMarkQuestion(question, { marksAwarded: 1 }, 'cattle').marksAwarded).toBe(0);
    expect(stepMarkQuestion(question, { marksAwarded: 0 }, 'CAT.').marksAwarded).toBe(1);
  });

  test('approved fill-in alternatives receive full marks by exact normalized match', () => {
    const question = { questionNumber: 4, type: 'FillInTheBlanks', marks: 2,
      correctAnswer: 'colour', acceptedAnswers: ['color'] };
    expect(stepMarkQuestion(question, {}, 'COLOR').marksAwarded).toBe(2);
    expect(stepMarkQuestion(question, {}, 'colorful').marksAwarded).toBe(0);
  });

  test('fill-in symbol answers remain valid and distinct from other symbols', () => {
    const question = { questionNumber: 5, type: 'FillInTheBlanks', marks: 1, correctAnswer: '$' };
    expect(stepMarkQuestion(question, {}, '$').marksAwarded).toBe(1);
    expect(stepMarkQuestion(question, {}, '#').marksAwarded).toBe(0);
    expect(stepMarkQuestion({ ...question, correctAnswer: 'C++' }, {}, 'C').marksAwarded).toBe(0);
    expect(stepMarkQuestion({ ...question, correctAnswer: 'C++' }, {}, 'C++').marksAwarded).toBe(1);
  });

  test('missing, duplicate, or unknown question evaluations fail explicitly', () => {
    const questions = [descriptive, { ...descriptive, questionNumber: 2 }];
    const row = { questionNumber: 1, studentAnswer: '', marksAwarded: 0, criteria: [{ point: descriptive.markingCriteria[0].point, matchLevel: 'none', marksAwarded: 0 }] };
    expect(() => parseEvalResponse(response([row]), questions)).toThrow(/Incomplete grading response/);
    expect(() => parseEvalResponse(response([row, row]), questions)).toThrow(/duplicate/);
    expect(() => parseEvalResponse(response([row, { ...row, questionNumber: 3 }]), questions)).toThrow(/invalid/);
  });

  test('missing or malformed rubric assessments fail before scoring', () => {
    const row = { questionNumber: 1, studentAnswer: 'text', marksAwarded: 2, criteria: [] };
    expect(() => parseEvalResponse(response([row]), [descriptive])).toThrow(/criterion count/);
    row.criteria = [{ point: 'Different criterion', matchLevel: 'full', marksAwarded: 2 }];
    expect(() => parseEvalResponse(response([row]), [descriptive])).toThrow(/criterion points/);
    row.criteria = [{ point: descriptive.markingCriteria[0].point, matchLevel: 'full', marksAwarded: '2' }];
    expect(() => parseEvalResponse(response([row]), [descriptive])).toThrow(/invalid criterion award/);
    row.studentAnswer = '';
    row.criteria = [{ point: descriptive.markingCriteria[0].point, matchLevel: 'full', marksAwarded: 2 }];
    expect(() => parseEvalResponse(response([row]), [descriptive])).toThrow(/blank answer has marks/);
  });

  test('reordered criteria are identified by point text', () => {
    const question = { ...descriptive, marks: 3, markingCriteria: [
      { point: 'First concept', marks: 1 }, { point: 'Second concept', marks: 2 },
    ] };
    const row = { questionNumber: 1, studentAnswer: 'First concept', marksAwarded: 1, criteria: [
      { point: 'Second concept', matchLevel: 'none', marksAwarded: 0 },
      { point: 'First concept', matchLevel: 'full', marksAwarded: 1 },
    ] };
    const parsed = parseEvalResponse(response([row]), [question]);
    const result = stepMarkQuestion(question, parsed.get(1), row.studentAnswer);
    expect(result.breakdown.map((item) => item.marksAwarded)).toEqual([1, 0]);
  });
});
