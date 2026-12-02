const fs = require('fs/promises');
const path = require('path');
const { limits } = require('../config/runtime');

const SIGNATURES = [
  { mime: 'application/pdf', extensions: ['.pdf'], check: (b) => b.subarray(0, 1024).includes(Buffer.from('%PDF-')) },
  { mime: 'image/jpeg', extensions: ['.jpg', '.jpeg'], check: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', extensions: ['.png'], check: (b) => b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
  { mime: 'image/webp', extensions: ['.webp'], check: (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
];
const PRESENTATIONS = [
  { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', extensions: ['.pptx'], check: (b) => b.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) },
  { mime: 'application/vnd.ms-powerpoint', extensions: ['.ppt'], check: (b) => b.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) },
];
const invalid = (message) => Object.assign(new Error(message), { statusCode: 415 });

const validateBuffer = (buffer, filename, declaredMime, allowed = SIGNATURES) => {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw invalid('The uploaded file is empty or unreadable.');
  const detected = allowed.find((type) => type.check(buffer));
  if (!detected) throw invalid('File content is not a supported PDF or image.');
  const extension = path.extname(String(filename || '')).toLowerCase();
  if (!detected.extensions.includes(extension) ||
      (declaredMime && declaredMime.toLowerCase() !== detected.mime && !(detected.mime === 'image/jpeg' && declaredMime.toLowerCase() === 'image/jpg'))) {
    throw invalid('File name, declared type, and content do not agree.');
  }
  return detected.mime;
};

const validateCoursePdf = (buffer, filename, declaredMime) =>
  validateBuffer(buffer, filename, declaredMime, SIGNATURES.slice(0, 1));

const validateCourseDocument = (buffer, filename, declaredMime) => {
  const extension = path.extname(String(filename || '')).toLowerCase();
  const allowed = [...SIGNATURES.slice(0, 1), ...PRESENTATIONS];
  const expected = allowed.find((type) => type.extensions.includes(extension));
  if (!expected) throw invalid('Course documents must be PDF, PPT, or PPTX files.');
  const normalizedMime = declaredMime?.toLowerCase();
  const acceptedMime = !normalizedMime || normalizedMime === expected.mime ||
    (extension !== '.pdf' && normalizedMime === 'application/octet-stream');
  if (!Buffer.isBuffer(buffer) || !expected.check(buffer) || !acceptedMime) {
    throw invalid('File name, declared type, and content do not agree.');
  }
  return expected.mime;
};

let activePdfInspections = 0;
const validateStoredSheet = async (filePath, filename, declaredMime) => {
  const handle = await fs.open(filePath, 'r');
  let mime;
  try {
    const bytes = Buffer.alloc(1024);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    mime = validateBuffer(bytes.subarray(0, bytesRead), filename, declaredMime);
  } finally { await handle.close(); }
  if (mime !== 'application/pdf') return mime;
  if (activePdfInspections >= 2) {
    throw Object.assign(new Error('PDF processing is busy. Retry shortly.'), { statusCode: 503 });
  }
  activePdfInspections += 1;
  let parser;
  try {
    const buffer = await fs.readFile(filePath);
    if (buffer.length > limits.maxAnswerSheetBytes) {
      throw Object.assign(new Error('Answer sheet exceeds the supported size limit.'), { statusCode: 413 });
    }
    const { PDFParse } = require('pdf-parse');
    parser = new PDFParse({ data: new Uint8Array(buffer), verbosity: 0 });
    let info;
    try { info = await parser.getInfo(); }
    catch { throw invalid('PDF content could not be parsed.'); }
    if (!Number.isInteger(info.total) || info.total < 1 || info.total > limits.maxAnswerSheetPages) {
      throw Object.assign(new Error(`Answer-sheet PDF must have 1–${limits.maxAnswerSheetPages} pages.`), { statusCode: 413 });
    }
    return mime;
  } finally {
    try { if (parser) await parser.destroy(); }
    finally { activePdfInspections -= 1; }
  }
};

module.exports = { validateBuffer, validateCoursePdf, validateCourseDocument, validateStoredSheet };
