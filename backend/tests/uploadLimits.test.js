jest.mock('../config/multer', () => ({ uploadPDFAsync: jest.fn().mockResolvedValue() }));
jest.mock('../models/Project', () => ({ create: jest.fn() }));
jest.mock('../models/sourceDocument', () => ({ create: jest.fn() }));
jest.mock('../services/pdfService', () => ({ uploadAndParsePDF: jest.fn() }));
jest.mock('../config/cloudinary', () => ({ uploader: { destroy: jest.fn() } }));

const Project = require('../models/Project');
const { uploadAndParsePDF } = require('../services/pdfService');
const { uploadPDFs } = require('../controllers/questionController');
const { limits } = require('../config/runtime');

const response = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() });
const file = (name, size, buffer = Buffer.from('%PDF-1.7')) => ({ originalname: name, size, buffer, mimetype: 'application/pdf' });

beforeEach(() => { jest.clearAllMocks(); });

test('combined PDF count and total bytes are checked before project creation', async () => {
  const tooMany = response();
  await uploadPDFs({ files: { pdf: Array.from({ length: 6 }, (_, i) => file(`a${i}.pdf`, 1)),
    pdfs: Array.from({ length: 5 }, (_, i) => file(`b${i}.pdf`, 1)) }, body: {}, teacher: { _id: 'teacher' } }, tooMany, jest.fn());
  expect(tooMany.status).toHaveBeenCalledWith(413);
  const tooLarge = response();
  await uploadPDFs({ files: { pdfs: [file('a.pdf', 9 * 1024 * 1024), file('b.pdf', 9 * 1024 * 1024),
    file('c.pdf', 9 * 1024 * 1024), file('d.pdf', 9 * 1024 * 1024)] }, body: {}, teacher: { _id: 'teacher' } }, tooLarge, jest.fn());
  expect(tooLarge.status).toHaveBeenCalledWith(413);
  expect(Project.create).not.toHaveBeenCalled();
  expect(uploadAndParsePDF).not.toHaveBeenCalled();
  expect(limits.maxCourseUploadBytes).toBe(30 * 1024 * 1024);
});

test('fake PDF content is rejected before project creation or Cloudinary upload', async () => {
  const next = jest.fn();
  await uploadPDFs({ files: { pdf: [file('course.pdf', 8, Buffer.from('not pdf'))] }, body: {},
    teacher: { _id: 'teacher' } }, response(), next);
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 415 }));
  expect(Project.create).not.toHaveBeenCalled();
  expect(uploadAndParsePDF).not.toHaveBeenCalled();
});

test('an oversized individual PDF is rejected before persistence', async () => {
  const result = response();
  await uploadPDFs({ files: { pdf: [file('large.pdf', limits.maxCoursePdfBytes + 1,
    Buffer.alloc(limits.maxCoursePdfBytes + 1))] }, body: {}, teacher: { _id: 'teacher' } }, result, jest.fn());
  expect(result.status).toHaveBeenCalledWith(413);
  expect(Project.create).not.toHaveBeenCalled();
  expect(uploadAndParsePDF).not.toHaveBeenCalled();
});
