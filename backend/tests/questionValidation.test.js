const { validateGenerationConfig } = require('../utils/questionValidation');
const { buildQuestionPlan, assertCompletePaper } = require('../utils/questionPlan');

const exam = (questionTypes, totalMarks) => ({ examTitle: 'Exam', totalMarks, durationMinutes: 90, questionTypes });
const topic = (name, marks) => ({ topicName: name, marks, difficulty: 'Mixed' });

test.each([
  [{ count: -1, marks: 1 }, /count/],
  [{ count: 1.5, marks: 1 }, /count/],
  [{ count: Infinity, marks: 1 }, /count/],
  [{ count: 51, marks: 1 }, /count/],
  [{ count: 1, marks: -1 }, /marks per question/],
  [{ count: 1, marks: 1.5 }, /marks per question/],
  [{ count: 1, marks: NaN }, /marks per question/],
])('invalid question count or marks %j is rejected', (config, pattern) => {
  expect(() => validateGenerationConfig(exam({ MCQ: config }, 1), [topic('A', 1)])).toThrow(pattern);
});

test('excessive total request and mismatched marks fail before planning', () => {
  expect(() => buildQuestionPlan(exam({ MCQ: { count: 50, marks: 1 }, ShortAnswer: { count: 50, marks: 1 },
    FillInTheBlanks: { count: 1, marks: 1 } }, 101), [topic('A', 101)])).toThrow(/1–100 questions/);
  expect(() => buildQuestionPlan(exam({ MCQ: { count: 2, marks: 1 } }, 3), [topic('A', 3)])).toThrow(/Question marks total/);
});

test('negative budgets and mathematically impossible allocations fail explicitly', () => {
  const config = exam({ ShortAnswer: { count: 1, marks: 3 } }, 3);
  expect(() => buildQuestionPlan(config, [topic('A', -1), topic('B', 4)])).toThrow(/positive whole number/);
  expect(() => buildQuestionPlan(config, [topic('A', 2), topic('B', 1)])).toThrow(/cannot fit/);
});

test('a feasible allocation fills every topic without overrun', () => {
  const plan = buildQuestionPlan(exam({ ShortAnswer: { count: 2, marks: 7 }, FillInTheBlanks: { count: 3, marks: 2 },
    MCQ: { count: 5, marks: 1 } }, 25), [topic('A', 10), topic('B', 10), topic('C', 5)]);
  expect(plan.totalQuestions).toBe(10);
  expect(plan.warnings).toEqual([]);
  expect(plan.assignments.map((entry) => entry.questions.reduce((sum, q) => sum + q.marks, 0))).toEqual([10, 10, 5]);
});

test('a selected question type excludes other types in the blueprint', () => {
  const config = { ...exam({ MCQ: { count: 1, marks: 1 }, ShortAnswer: { count: 1, marks: 5 } }, 6), questionType: 'MCQ' };
  expect(() => validateGenerationConfig(config, [topic('A', 6)])).toThrow(/Only MCQ/);
});

test('validation messages show the spaced Short Answer label', () => {
  expect(() => validateGenerationConfig(exam({ ShortAnswer: { count: -1, marks: 2 } }, 2), [topic('A', 2)]))
    .toThrow(/^Short Answer:/);
  const config = { ...exam({ MCQ: { count: 1, marks: 1 } }, 1), questionType: 'ShortAnswer' };
  expect(() => validateGenerationConfig(config, [topic('A', 1)]))
    .toThrow(/Only Short Answer questions/);
});

test.each(['MediumAnswer', 'LongAnswer'])('removed type %s cannot be selected for new papers', (type) => {
  expect(() => validateGenerationConfig(exam({ [type]: { count: 1, marks: 2 } }, 2), [topic('A', 2)]))
    .toThrow(/Unknown question type/);
});

test('a missing provider question rejects the entire planned paper', () => {
  const plan = buildQuestionPlan(exam({ MCQ: { count: 2, marks: 1 } }, 2), [topic('A', 2)]);
  expect(() => assertCompletePaper(plan, [{ question: { questionText: 'First' } }])).toThrow(/incomplete paper/);
  expect(() => assertCompletePaper(plan, [{ question: { questionText: 'First' } },
    { question: { questionText: '' } }])).toThrow(/incomplete paper/);
  expect(() => assertCompletePaper(plan, [{ question: { questionText: 'First' } },
    { question: { questionText: 'Second' } }])).not.toThrow();
});
