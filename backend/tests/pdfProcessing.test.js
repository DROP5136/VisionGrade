jest.mock('pdf-parse', () => ({ PDFParse: jest.fn() }));
jest.mock('../config/cloudinary', () => ({ uploader: { upload_stream: jest.fn(), upload: jest.fn(), destroy: jest.fn() } }));
jest.mock('axios', () => ({ get: jest.fn() }));

const { PDFParse } = require('pdf-parse');
const cloudinary = require('../config/cloudinary');
const axios = require('axios');
const { validateBuffer, validateCoursePdf, validateCourseDocument, validateStoredSheet } = require('../utils/fileValidation');
const { limits, publicLimits } = require('../config/runtime');
const { uploadAndParsePDF } = require('../services/pdfService');
const { slideText, pptxSlideXmlText } = require('../services/presentationService');
const { imagesBySlide } = require('../services/presentationImageService');
const { zipSync, strToU8 } = require('fflate');
const { prepareVisionFallback } = require('../services/pdfVisionService');
const { fetchAnswerSheetMedia } = require('../services/documentService');
const express = require('express');
const request = require('supertest');
const { uploadPDFAsync } = require('../config/multer');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');

const pdf = Buffer.from('%PDF-1.7\nexample');
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
const parser = (overrides = {}) => ({ getInfo: jest.fn().mockResolvedValue({ total: 1 }),
  getText: jest.fn().mockResolvedValue({ text: 'Course content', pages: [{ num: 1, text: 'Course content' }], total: 1 }),
  getScreenshot: jest.fn().mockImplementation(async ({ partial }) => ({ pages: [{ pageNumber: partial[0], data: png }] })),
  destroy: jest.fn().mockResolvedValue(), ...overrides });

beforeEach(() => { jest.clearAllMocks(); });

test('file signatures, extension, and MIME must agree', () => {
  expect(validateCoursePdf(pdf, 'course.pdf', 'application/pdf')).toBe('application/pdf');
  expect(() => validateCoursePdf(Buffer.from('not a pdf'), 'course.pdf', 'application/pdf')).toThrow(/content/);
  expect(() => validateCoursePdf(pdf, 'course.png', 'application/pdf')).toThrow(/do not agree/);
  expect(validateBuffer(png, 'scan.png', 'image/png')).toBe('image/png');
  expect(() => validateBuffer(png, 'scan.png', 'image/jpeg')).toThrow(/do not agree/);
  expect(publicLimits().answerSheet.maxFileMB * 1024 * 1024).toBe(limits.maxAnswerSheetBytes);
});

test('course presentations require matching PowerPoint signatures and names', () => {
  const pptx = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1]);
  const ppt = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1]);
  expect(validateCourseDocument(pptx, 'slides.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'))
    .toBe('application/vnd.openxmlformats-officedocument.presentationml.presentation');
  expect(validateCourseDocument(ppt, 'slides.ppt', 'application/vnd.ms-powerpoint'))
    .toBe('application/vnd.ms-powerpoint');
  expect(() => validateCourseDocument(pptx, 'slides.pdf', 'application/pdf')).toThrow(/do not agree/);
  expect(() => validateCourseDocument(Buffer.from('not slides'), 'slides.pptx', 'application/octet-stream'))
    .toThrow(/do not agree/);
});

test('slide text is collected from nested presentation shapes', () => {
  const slide = { children: [
    { shape: { textBody: { paragraphs: [{ text: 'Cell structure' }] } } },
    { group: { children: [{ shape: { textBody: { paragraphs: [{ text: 'and function' }] } } }] } },
  ] };
  expect(slideText(slide)).toBe('Cell structure and function');
});

test('PPTX slide XML supplies text when shape parsing misses it', () => {
  const deck = zipSync({
    'ppt/slides/slide1.xml': strToU8('<p:sld><a:p><a:t>Cell &amp; structure</a:t><a:t>and function</a:t></a:p></p:sld>'),
    'ppt/slides/slide2.xml': strToU8('<p:sld><a:t>Second slide</a:t></p:sld>'),
  });
  expect(pptxSlideXmlText(deck, 2)).toEqual(['Cell & structure and function', 'Second slide']);
});

test('image-only PPTX slides expose their embedded pictures for text reading', () => {
  const deck = zipSync({
    'ppt/slides/_rels/slide1.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>'),
    'ppt/media/image1.png': png,
  });
  const images = imagesBySlide(deck, 1);
  expect(images[0]).toEqual([{ mimeType: 'image/png', base64: png.toString('base64') }]);
});

test('PDF parser is destroyed when text extraction fails, before any upload', async () => {
  const instance = parser({ getText: jest.fn().mockRejectedValue(new Error('invalid PDF')) });
  PDFParse.mockImplementation(() => instance);
  await expect(uploadAndParsePDF(pdf, 'course.pdf')).rejects.toThrow(/could not be parsed/);
  expect(instance.destroy).toHaveBeenCalledTimes(1);
  expect(cloudinary.uploader.upload_stream).not.toHaveBeenCalled();
});

test('valid course PDF is parsed before Cloudinary upload', async () => {
  const instance = parser();
  PDFParse.mockImplementation(() => instance);
  cloudinary.uploader.upload_stream.mockImplementation((_options, callback) => ({
    end: () => callback(null, { secure_url: 'https://example.invalid/pdf', public_id: 'test-id', resource_type: 'image' }),
  }));
  const result = await uploadAndParsePDF(pdf, 'course.pdf');
  expect(result.extractedText).toBe('Course content');
  expect(result.pageCount).toBe(1);
  expect(instance.destroy).toHaveBeenCalledTimes(1);
});

test('PDF fallback renders every page in order and releases parser resources', async () => {
  const instance = parser({ getInfo: jest.fn().mockResolvedValue({ total: 2 }) });
  PDFParse.mockImplementation(() => instance);
  const result = await prepareVisionFallback({ mimeType: 'application/pdf', base64: pdf.toString('base64') });
  expect(result.images.map((image) => image.pageNumber)).toEqual([1, 2]);
  expect(instance.getScreenshot.mock.calls.map((call) => call[0].partial)).toEqual([[1], [2]]);
  expect(instance.destroy).toHaveBeenCalledTimes(1);
});

test('answer-sheet PDF content is structurally checked before persistence', async () => {
  const filePath = path.join(os.tmpdir(), `vg-test-${randomUUID()}.pdf`);
  await fs.writeFile(filePath, pdf);
  try {
    const valid = parser();
    PDFParse.mockImplementationOnce(() => valid);
    await expect(validateStoredSheet(filePath, 'sheet.pdf', 'application/pdf')).resolves.toBe('application/pdf');
    expect(valid.destroy).toHaveBeenCalledTimes(1);
    const broken = parser({ getInfo: jest.fn().mockRejectedValue(new Error('damaged')) });
    PDFParse.mockImplementationOnce(() => broken);
    await expect(validateStoredSheet(filePath, 'sheet.pdf', 'application/pdf')).rejects.toMatchObject({ statusCode: 415 });
    expect(broken.destroy).toHaveBeenCalledTimes(1);
  } finally { await fs.unlink(filePath); }
});

test('too many PDF pages or out-of-order rendering fails without truncation', async () => {
  const tooMany = parser({ getInfo: jest.fn().mockResolvedValue({ total: limits.maxAnswerSheetPages + 1 }) });
  PDFParse.mockImplementationOnce(() => tooMany);
  await expect(prepareVisionFallback({ mimeType: 'application/pdf', base64: pdf.toString('base64') })).rejects.toThrow(/at most/);
  expect(tooMany.getScreenshot).not.toHaveBeenCalled();
  expect(tooMany.destroy).toHaveBeenCalledTimes(1);
  const wrongOrder = parser({ getScreenshot: jest.fn().mockResolvedValue({ pages: [{ pageNumber: 2, data: png }] }) });
  PDFParse.mockImplementationOnce(() => wrongOrder);
  await expect(prepareVisionFallback({ mimeType: 'application/pdf', base64: pdf.toString('base64') })).rejects.toThrow(/in order/);
  expect(wrongOrder.destroy).toHaveBeenCalledTimes(1);
});

test('sheet downloads use the same size limit and reject mismatched content', async () => {
  axios.get.mockResolvedValueOnce({ data: pdf, headers: { 'content-type': 'application/pdf' } });
  const sheet = { fileUrl: 'https://example.invalid/sheet', originalFilename: 'sheet.pdf', mimeType: 'application/pdf' };
  const media = await fetchAnswerSheetMedia(sheet);
  expect(media.mimeType).toBe('application/pdf');
  expect(axios.get.mock.calls[0][1].maxContentLength).toBe(limits.maxAnswerSheetBytes);
  axios.get.mockResolvedValueOnce({ data: png, headers: { 'content-type': 'application/pdf' } });
  await expect(fetchAnswerSheetMedia(sheet)).rejects.toThrow(/do not agree/);
});

test('course upload count is enforced across all accepted field names', async () => {
  const app = express();
  app.post('/upload', async (req, res) => {
    try { await uploadPDFAsync(req, res); res.json({ success: true }); }
    catch (err) { res.status(err.code === 'LIMIT_FILE_COUNT' ? 413 : 400).json({ error: err.code }); }
    finally { req.releaseCourseUpload?.(); }
  });
  let upload = request(app).post('/upload');
  for (let i = 0; i < 6; i++) upload = upload.attach('pdf', pdf, { filename: `a${i}.pdf`, contentType: 'application/pdf' });
  for (let i = 0; i < 5; i++) upload = upload.attach('documents', pdf, { filename: `b${i}.pdf`, contentType: 'application/pdf' });
  const result = await upload;
  expect(result.status).toBe(413);
  expect(result.body.error).toBe('LIMIT_FILE_COUNT');
});
