const { criteriaToSchemeString } = require('./markingCriteria');

const text = (value) => typeof value === 'string' ? value.trim() : '';
const objective = (type) => type === 'MCQ' || type === 'FillInTheBlanks';
const QUESTION_TYPES = new Set(['MCQ', 'FillInTheBlanks', 'ShortAnswer', 'MediumAnswer', 'LongAnswer']);

const mcqLetter = (answer, options) => {
  const key = text(answer);
  if (/^[A-D]$/i.test(key)) {
    const index = key.toUpperCase().charCodeAt(0) - 65;
    return index < options.length ? key.toUpperCase() : null;
  }
  const matches = options.map((option, index) => ({
    index,
    value: text(option).replace(/^[A-D][.):]\s*/i, '').toLowerCase(),
  })).filter((option) => option.value && option.value === key.toLowerCase());
  return matches.length === 1 ? String.fromCharCode(65 + matches[0].index) : null;
};

const validateAnswer = (question) => {
  const errors = [];
  const id = String(question._id || question.sourceQuestionId || question.id || '?');
  const marks = Number(question.marks);
  const criteria = question.markingCriteria;
  if (!QUESTION_TYPES.has(question.type)) errors.push('question type is invalid');
  if (!text(question.questionText)) errors.push('question text is required');
  if (question.acceptedAnswers !== undefined && !Array.isArray(question.acceptedAnswers)) {
    errors.push('alternatives must be an array');
  }
  if (!Number.isFinite(marks) || marks <= 0) errors.push('question marks must be positive');
  if (!text(question.modelAnswer)) errors.push('model answer is required');
  if (!Array.isArray(criteria) || !criteria.length) errors.push('marking criteria are required');
  else {
    if (criteria.some((c) => !c || !text(c.point) || !Number.isFinite(Number(c.marks)) || Number(c.marks) <= 0)) {
      errors.push('each criterion needs a point and positive marks');
    }
    const total = criteria.reduce((sum, c) => sum + Number(c?.marks), 0);
    if (Number.isFinite(marks) && Math.abs(total - marks) > 0.000001) errors.push('criterion marks must equal question marks');
    if (objective(question.type) && criteria.length !== 1) errors.push('objective questions require one full-marks criterion');
  }
  if (question.type === 'MCQ') {
    const options = Array.isArray(question.options) ? question.options : [];
    if (options.length < 2 || !mcqLetter(question.correctAnswer, options)) errors.push('MCQ key must identify one available option');
    const normalizedOptions = options.map((option) => text(option).replace(/^[A-D][.):]\s*/i, '').toLowerCase());
    if (new Set(normalizedOptions).size !== normalizedOptions.length) errors.push('MCQ options must have distinct text');
  }
  if (question.type === 'FillInTheBlanks') {
    if (!text(question.correctAnswer)) errors.push('fill-in answer is required');
    const alternatives = question.acceptedAnswers ?? [];
    if (!Array.isArray(alternatives)) errors.push('alternatives must be an array');
    else if (alternatives.some((a) => !text(a))) errors.push('alternatives cannot be empty');
  }
  return errors.map((error) => `${id}: ${error}`);
};

const validateAnswerKey = (questions) => questions.flatMap(validateAnswer);
const applyDraft = (question, answer, source) => {
  question.correctAnswer = text(answer.correctAnswer);
  question.modelAnswer = text(answer.modelAnswer);
  question.markingCriteria = answer.markingCriteria.map((c) => ({ point: text(c.point), marks: Number(c.marks) }));
  question.markingScheme = criteriaToSchemeString(question.markingCriteria);
  question.explanation = text(answer.explanation);
  question.acceptedAnswers = answer.acceptedAnswers || [];
  question.answerStatus = 'draft';
  question.answerSource = source;
};

module.exports = { validateAnswer, validateAnswerKey, applyDraft, mcqLetter };
