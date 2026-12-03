const multer = require('multer');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { randomUUID } = require('crypto');
const { limits } = require('./runtime');

const courseStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const directory = path.join(os.tmpdir(), 'vg_course_uploads');
    try { fs.mkdirSync(directory, { recursive: true }); cb(null, directory); }
    catch (err) { cb(err); }
  },
  filename: (_req, _file, cb) => cb(null, randomUUID()),
});

const uploadPDF = multer({
  storage: courseStorage,
  limits: { fileSize: limits.maxCoursePdfBytes, files: limits.maxCoursePdfFiles },
  fileFilter: (_req, file, cb) => {
    const extension = path.extname(file.originalname).toLowerCase();
    const allowed = {
      '.pdf': 'application/pdf',
      '.ppt': 'application/vnd.ms-powerpoint',
      '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    };
    if (!allowed[extension] || (file.mimetype !== allowed[extension] &&
      !(extension !== '.pdf' && file.mimetype === 'application/octet-stream'))) {
      return cb(Object.assign(new Error('Course documents must be PDF, PPT, or PPTX files.'), { statusCode: 415 }));
    }
    cb(null, true);
  },
}).fields([
  { name: 'pdf', maxCount: limits.maxCoursePdfFiles },
  { name: 'pdfs', maxCount: limits.maxCoursePdfFiles },
  { name: 'documents', maxCount: limits.maxCoursePdfFiles },
]);

let activeCourseUploads = 0;
const uploadPDFAsync = (req, res) => new Promise((resolve, reject) => {
  if (activeCourseUploads >= limits.maxConcurrentCourseUploads) {
    return reject(Object.assign(new Error('Course upload capacity is busy. Retry shortly.'), { statusCode: 503 }));
  }
  activeCourseUploads += 1;
  let released = false;
  req.releaseCourseUpload = () => {
    if (!released) { activeCourseUploads -= 1; released = true; }
  };
  uploadPDF(req, res, (err) => {
    if (err) { req.releaseCourseUpload(); reject(err); }
    else resolve();
  });
});

module.exports = { uploadPDFAsync };
