const { buildEvaluationReportLatex } = require('../services/latexExportService');

test('PDF labels only scores actually changed by faculty, including older reports', () => {
  const session = { examTitle: 'Exam', totalMarks: 6, questions: [
    { questionNumber: 1, type: 'ShortAnswer', marks: 2 },
    { questionNumber: 2, type: 'ShortAnswer', marks: 2 },
    { questionNumber: 3, type: 'MCQ', marks: 2, correctAnswer: 'A', options: ['A. Yes', 'B. No'] },
  ] };
  const report = { marksObtained: 5, totalMarks: 6, questionEvals: [
    { questionNumber: 1, maxMarks: 2, marksAwarded: 1, overriddenMarks: 1,
      isOverridden: true, studentAnswer: 'Partial', criteriaBreakdown: [{ marksAwarded: 1 }] },
    { questionNumber: 2, maxMarks: 2, marksAwarded: 2, overriddenMarks: 2,
      isOverridden: true, studentAnswer: 'Partial', criteriaBreakdown: [{ marksAwarded: 1 }] },
    { questionNumber: 3, maxMarks: 2, marksAwarded: 2, overriddenMarks: 2,
      isOverridden: true, studentAnswer: 'A', criteriaBreakdown: [] },
  ] };
  const latex = buildEvaluationReportLatex(report, session);
  expect(latex.match(/overridden by faculty/g)).toHaveLength(1);
});
