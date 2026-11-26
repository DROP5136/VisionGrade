const { PDFParse } = require('pdf-parse');
const { limits } = require('../config/runtime');
const { validateBuffer } = require('../utils/fileValidation');

let activeRenders = 0;

const prepareVisionFallback = async (sheetMedia) => {
  if (!sheetMedia?.base64) throw new Error('Answer-sheet media is missing.');
  if (sheetMedia.mimeType !== 'application/pdf') {
    if (!/^image\/(jpeg|png|webp)$/.test(sheetMedia.mimeType || '')) {
      throw new Error(`Image fallback does not support ${sheetMedia.mimeType || 'this format'}.`);
    }
    return { images: [{ mimeType: sheetMedia.mimeType, base64: sheetMedia.base64, pageNumber: 1 }] };
  }
  if (activeRenders >= 2) {
    throw Object.assign(new Error('PDF rendering is busy. Retry this evaluation shortly.'), { statusCode: 503 });
  }
  activeRenders += 1;
  let parser;
  try {
    const pdf = Buffer.from(sheetMedia.base64, 'base64');
    if (!pdf.length || pdf.length > limits.maxAnswerSheetBytes) throw new Error('PDF exceeds the supported size limit.');
    validateBuffer(pdf, 'sheet.pdf', 'application/pdf');
    parser = new PDFParse({ data: new Uint8Array(pdf), verbosity: 0 });
    const info = await parser.getInfo();
    const total = Number(info.total);
    if (!Number.isInteger(total) || total < 1 || total > limits.maxAnswerSheetPages) {
      throw new Error(`PDF has ${info.total} pages; at most ${limits.maxAnswerSheetPages} pages are supported for fallback scoring.`);
    }
    const images = [];
    let renderedBytes = 0;
    for (let pageNumber = 1; pageNumber <= total; pageNumber++) {
      const result = await parser.getScreenshot({ partial: [pageNumber], desiredWidth: 1200,
        imageDataUrl: false, imageBuffer: true });
      if (result.pages?.length !== 1 || result.pages[0].pageNumber !== pageNumber) {
        throw new Error(`PDF page ${pageNumber} could not be rendered in order.`);
      }
      const image = Buffer.from(result.pages[0].data || []);
      validateBuffer(image, `page-${pageNumber}.png`, 'image/png');
      renderedBytes += image.length;
      if (renderedBytes > limits.maxRenderedSheetBytes) {
        throw new Error('Rendered PDF pages exceed the supported image size.');
      }
      images.push({ mimeType: 'image/png', base64: image.toString('base64'), pageNumber });
    }
    return { images };
  } finally {
    try { if (parser) await parser.destroy(); }
    finally { activeRenders -= 1; }
  }
};

module.exports = { prepareVisionFallback };
