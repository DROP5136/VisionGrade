const TYPES = ['MCQ', 'FillInTheBlanks', 'ShortAnswer'];
const TYPE_LABELS = { MCQ: 'MCQ', FillInTheBlanks: 'Fill in the Blanks', ShortAnswer: 'Short Answer' };
const DIFFICULTIES = ['Easy', 'Medium', 'Hard', 'Mixed'];
const MAX_QUESTIONS = 100;
const MAX_TOTAL_MARKS = 500;

const invalid = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const integer = (value, min, max) => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

const validateGenerationConfig = (examInfo, topics) => {
  if (!examInfo || typeof examInfo !== 'object' || Array.isArray(examInfo)) throw invalid('Exam details are required.');
  if (typeof examInfo.examTitle !== 'string' || !examInfo.examTitle.trim() || examInfo.examTitle.length > 200) {
    throw invalid('Exam title is required and must be at most 200 characters.');
  }
  if (examInfo.subject !== undefined && (typeof examInfo.subject !== 'string' || examInfo.subject.length > 200)) {
    throw invalid('Subject must be text of at most 200 characters.');
  }
  if (examInfo.instructions !== undefined && (!Array.isArray(examInfo.instructions) || examInfo.instructions.length > 20 ||
      examInfo.instructions.some((line) => typeof line !== 'string' || line.length > 300))) {
    throw invalid('Use at most 20 exam instructions of 300 characters each.');
  }
  if (!integer(examInfo.totalMarks, 1, MAX_TOTAL_MARKS)) throw invalid(`Total marks must be a whole number from 1 to ${MAX_TOTAL_MARKS}.`);
  if (examInfo.durationMinutes !== undefined && !integer(examInfo.durationMinutes, 30, 300)) {
    throw invalid('Duration must be a whole number from 30 to 300 minutes.');
  }
  const questionTypes = examInfo.questionTypes;
  if (!questionTypes || typeof questionTypes !== 'object' || Array.isArray(questionTypes)) {
    throw invalid('Question counts and marks are required.');
  }
  if (Object.keys(questionTypes).some((type) => !TYPES.includes(type))) throw invalid('Unknown question type in the blueprint.');
  if (examInfo.questionType && examInfo.questionType !== 'Mixed' && !TYPES.includes(examInfo.questionType)) {
    throw invalid('Choose a valid question type.');
  }
  if (examInfo.difficulty && !DIFFICULTIES.includes(examInfo.difficulty)) throw invalid('Choose a valid difficulty.');
  let count = 0;
  let marks = 0;
  for (const [type, config] of Object.entries(questionTypes)) {
    if (!config || !integer(config.count, 0, 50) || !integer(config.marks, 1, 50)) {
      throw invalid(`${TYPE_LABELS[type]}: count must be 0–50 and marks per question 1–50, both whole numbers.`);
    }
    count += config.count;
    marks += config.count * config.marks;
    if (examInfo.questionType && examInfo.questionType !== 'Mixed' && type !== examInfo.questionType && config.count > 0) {
      throw invalid(`Only ${TYPE_LABELS[examInfo.questionType]} questions were selected in exam details.`);
    }
  }
  if (count < 1 || count > MAX_QUESTIONS) throw invalid(`Choose 1–${MAX_QUESTIONS} questions in total.`);
  if (marks !== examInfo.totalMarks) throw invalid(`Question marks total ${marks}; exam total is ${examInfo.totalMarks}. Make them equal.`, 422);
  if (!Array.isArray(topics) || !topics.length || topics.length > 50) throw invalid('Select 1–50 topics.');
  const names = new Set();
  let topicMarks = 0;
  for (const topic of topics) {
    if (!topic || typeof topic.topicName !== 'string' || !topic.topicName.trim() || topic.topicName.length > 120) {
      throw invalid('Each topic needs a name of at most 120 characters.');
    }
    const key = topic.topicName.trim().toLowerCase();
    if (names.has(key)) throw invalid(`Topic ${topic.topicName} appears more than once.`);
    names.add(key);
    if (!integer(topic.marks, 1, MAX_TOTAL_MARKS)) throw invalid(`${topic.topicName}: allocated marks must be a positive whole number.`);
    if (!DIFFICULTIES.includes(topic.difficulty || 'Mixed')) throw invalid(`${topic.topicName}: choose Easy, Medium, Hard, or Mixed difficulty.`);
    if (topic.description !== undefined && (typeof topic.description !== 'string' || topic.description.length > 1000)) {
      throw invalid(`${topic.topicName}: description must be at most 1000 characters.`);
    }
    if (topic.keywords !== undefined && (!Array.isArray(topic.keywords) || topic.keywords.length > 20 ||
        topic.keywords.some((word) => typeof word !== 'string' || word.length > 100))) {
      throw invalid(`${topic.topicName}: provide at most 20 short keywords.`);
    }
    if (topic.weightage !== undefined && (typeof topic.weightage !== 'number' || !Number.isFinite(topic.weightage) || topic.weightage < 0 || topic.weightage > 100)) {
      throw invalid(`${topic.topicName}: weightage must be between 0 and 100.`);
    }
    topicMarks += topic.marks;
  }
  if (topicMarks !== examInfo.totalMarks) throw invalid(`Topic allocations total ${topicMarks}; exam total is ${examInfo.totalMarks}. Make them equal.`, 422);
  return { totalQuestions: count, totalMarks: marks };
};

module.exports = { validateGenerationConfig, MAX_QUESTIONS, MAX_TOTAL_MARKS, TYPES };
