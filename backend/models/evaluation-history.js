const mongoose = require('mongoose');

const evaluationHistorySchema = new mongoose.Schema({
  teacherId: { type: mongoose.Schema.Types.ObjectId, ref: 'Teacher', required: true },
  sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'ExamSession', required: true },
  answerSheetId: { type: mongoose.Schema.Types.ObjectId, ref: 'AnswerSheet', required: true },
  previousReportId: { type: mongoose.Schema.Types.ObjectId, required: true },
  report: { type: mongoose.Schema.Types.Mixed, required: true },
  archivedAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('EvaluationHistory', evaluationHistorySchema);
