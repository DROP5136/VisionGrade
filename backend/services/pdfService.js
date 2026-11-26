const cloudinary = require('../config/cloudinary');
const { randomUUID } = require('crypto');
const { PDFParse } = require('pdf-parse');
const { limits } = require('../config/runtime');
const { validateCoursePdf } = require('../utils/fileValidation');

const uploadAndParsePDF = async (buffer, originalName) => {
  if (buffer.length > limits.maxCoursePdfBytes) {
    throw Object.assign(new Error('Course PDF exceeds the supported size limit.'), { statusCode: 413 });
  }
  validateCoursePdf(buffer, originalName, 'application/pdf');
  // Parse before upload so invalid PDFs cannot leave stored assets.
  // getText() returns a LineStore object with:
  //   .text  — full concatenated text string across all pages
  //   .pages — array of { num, text } page objects
  //   .total — total page count
  // verbosity: 0 = ERRORS only (required — omitting it throws "Cannot read .verbosity of undefined")
  let lineStore;
  const parser = new PDFParse({ data: new Uint8Array(buffer), verbosity: 0 });
  let extractionError;
  try {
    const info = await parser.getInfo();
    if (!Number.isInteger(info.total) || info.total < 1 || info.total > limits.maxCoursePdfPages) {
      throw Object.assign(new Error(`Course PDF has ${info.total} pages; at most ${limits.maxCoursePdfPages} are supported.`), { statusCode: 413 });
    }
    lineStore = await parser.getText();
  } catch (err) {
    extractionError = err;
    throw err.statusCode ? err : Object.assign(new Error('Course PDF could not be parsed.'), { statusCode: 415, cause: err });
  } finally {
    try { await parser.destroy(); }
    catch (err) {
      if (!extractionError) throw err;
      console.error('[pdfService] Parser cleanup failed:', err.message);
    }
  }

  const extractedText = (lineStore.text || '').replace(/\s+/g, ' ').trim();
  const numPages = lineStore.total || 0;

  // Per-page text lets retrieved excerpts be attributed to a page, so a teacher
  // reviewing a generated question can find the passage it came from.
  const pages = (lineStore.pages || [])
    .map((p, i) => ({
      num: p.num ?? i + 1,
      text: (p.text || '').replace(/\s+/g, ' ').trim(),
    }))
    .filter((p) => p.text.length);

  // Page text duplicates extractedText, so skip it on very large PDFs rather
  // than risk pushing the Mongo document towards its 16MB ceiling.
  const pagesSize = pages.reduce((sum, p) => sum + p.text.length, 0);
  const keepPages = pagesSize > 0 && pagesSize <= 1_500_000;

  if (!keepPages && pages.length) {
    console.warn(
      `[pdfService] ${originalName}: page-level text omitted (${pagesSize} chars); excerpts will cite the file only.`
    );
  }

  const cloudinaryResult = await new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder: 'vision-grade/pdfs',
        resource_type: 'auto',
        public_id: `${randomUUID()}-${originalName.replace(/\s+/g, '_')}`,
        overwrite: false,
      },
      (error, result) => (error ? reject(error) : resolve(result))
    );
    uploadStream.end(buffer);
  });

  return {
    url: cloudinaryResult.secure_url,
    publicId: cloudinaryResult.public_id,
    resourceType: cloudinaryResult.resource_type,
    extractedText,
    pages: keepPages ? pages : [],
    pageCount: numPages,
  };
};

module.exports = { uploadAndParsePDF };
