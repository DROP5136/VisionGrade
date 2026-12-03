const MIB = 1024 * 1024;
const { MAX_QUESTIONS, MAX_TOTAL_MARKS } = require('../utils/questionValidation');
const MAX_SUPPORTED_FILE_MB = 10;
const configuredFileMb = Number(process.env.MAX_FILE_SIZE_MB ?? MAX_SUPPORTED_FILE_MB);
const fileMb = Number.isFinite(configuredFileMb) && configuredFileMb > 0
  ? Math.min(configuredFileMb, MAX_SUPPORTED_FILE_MB)
  : MAX_SUPPORTED_FILE_MB;

const limits = Object.freeze({
  maxCoursePdfFiles: 10,
  maxCoursePdfBytes: fileMb * MIB,
  maxCourseUploadBytes: Math.min(30, 10 * fileMb) * MIB,
  maxCoursePdfPages: 200,
  maxAnswerSheetBytes: fileMb * MIB,
  maxAnswerSheetPages: 10,
  maxRenderedSheetBytes: 15 * MIB,
  maxConcurrentCourseUploads: 2,
});

const publicLimits = () => ({
  coursePdf: { maxFiles: limits.maxCoursePdfFiles, maxFileMB: fileMb,
    maxUploadMB: limits.maxCourseUploadBytes / MIB, maxPages: limits.maxCoursePdfPages,
    formats: ['PDF', 'PPT', 'PPTX'] },
  answerSheet: { maxFileMB: fileMb, maxPages: limits.maxAnswerSheetPages,
    formats: ['PDF', 'JPEG', 'PNG', 'WEBP'] },
  questionGeneration: { maxQuestions: MAX_QUESTIONS, maxQuestionsPerType: 50,
    maxMarksPerQuestion: 50, maxTotalMarks: MAX_TOTAL_MARKS, maxTopics: 50 },
});

const isConfigured = (value) => typeof value === 'string' && value.trim() &&
  !/^(add yours here|replace me|changeme|your[_ -]|<.*>)$/i.test(value.trim());

const validateStartupConfig = (env = process.env) => {
  const missing = ['MONGO_URI', 'JWT_SECRET', 'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'].filter((key) => !isConfigured(env[key]));
  if (missing.length) throw new Error(`Missing required configuration: ${missing.join(', ')}`);
  if (!/^mongodb(\+srv)?:\/\//.test(env.MONGO_URI)) throw new Error('MONGO_URI must be a MongoDB connection URI');
  const port = Number(env.PORT ?? 5001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port');
  const fileSize = Number(env.MAX_FILE_SIZE_MB ?? MAX_SUPPORTED_FILE_MB);
  if (!Number.isInteger(fileSize) || fileSize < 1 || fileSize > MAX_SUPPORTED_FILE_MB) {
    throw new Error(`MAX_FILE_SIZE_MB must be an integer from 1 to ${MAX_SUPPORTED_FILE_MB}`);
  }
  if (env.LLM_BATCH_PAUSE_MS !== undefined &&
      (!Number.isInteger(Number(env.LLM_BATCH_PAUSE_MS)) || Number(env.LLM_BATCH_PAUSE_MS) < 0)) {
    throw new Error('LLM_BATCH_PAUSE_MS must be a non-negative integer');
  }
};

module.exports = { limits, publicLimits, validateStartupConfig, MIB, MAX_SUPPORTED_FILE_MB };
