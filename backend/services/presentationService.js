const cloudinary = require('../config/cloudinary');
const { randomUUID } = require('crypto');
const path = require('path');
const { unzipSync, strFromU8 } = require('fflate');
const { limits } = require('../config/runtime');
const { validateCourseDocument } = require('../utils/fileValidation');
const { extractPresentationImageText } = require('./presentationImageService');
const { extractLegacyPptText } = require('./legacyPptService');

const textFromBody = (body) => {
  if (!body) return [];
  if (body.paragraphs?.length) {
    return body.paragraphs.map((paragraph) => paragraph.text ||
      paragraph.runs?.map((run) => run.text || '').join('') || '').filter(Boolean);
  }
  return body.text ? [body.text] : [];
};

const slideText = (slide) => {
  const lines = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (node.textBody) lines.push(...textFromBody(node.textBody));
    for (const [key, value] of Object.entries(node)) {
      if (key !== 'textBody' && key !== 'properties' && key !== 'notes') visit(value);
    }
  };
  visit(slide.children || []);
  return lines.join(' ').replace(/\s+/g, ' ').trim();
};

const decodeXmlText = (value) => value.replace(/&#(x[0-9a-f]+|\d+);|&(amp|lt|gt|quot|apos);/gi, (match, code, entity) => {
  if (code) {
    const point = code[0].toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : parseInt(code, 10);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
  }
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity.toLowerCase()] || match;
});

const pptxSlideXmlText = (buffer, slideCount) => {
  const entries = unzipSync(buffer, { filter: ({ name, originalSize }) =>
    /^ppt\/slides\/slide\d+\.xml$/.test(name) && originalSize <= 4_000_000 });
  return Array.from({ length: slideCount }, (_, index) => {
    const bytes = entries[`ppt/slides/slide${index + 1}.xml`];
    if (!bytes) return '';
    const xml = strFromU8(bytes);
    const lines = [...xml.matchAll(/<(?:[\w.-]+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?t>/g)]
      .map((match) => decodeXmlText(match[1]).trim()).filter(Boolean);
    return lines.join(' ').replace(/\s+/g, ' ').trim();
  });
};

const uploadAndParsePresentation = async (buffer, originalName, declaredMime) => {
  if (buffer.length > limits.maxCoursePdfBytes) {
    throw Object.assign(new Error('Presentation exceeds the supported size limit.'), { statusCode: 413 });
  }
  const mimeType = validateCourseDocument(buffer, originalName, declaredMime);
  const extension = path.extname(originalName).toLowerCase();
  let presentation;
  let parseError;
  try {
    const parser = extension === '.ppt'
      ? await import('@office-open/ppt')
      : await import('@office-open/pptx');
    presentation = await parser.parsePresentation(new Uint8Array(buffer));
  } catch (err) {
    parseError = err;
    if (extension !== '.ppt') {
      throw Object.assign(new Error('Presentation could not be read. Check the file and try again.'), { statusCode: 415, cause: err });
    }
  }

  const slides = presentation?.slides || [];
  let legacy;
  if (extension === '.ppt' && (parseError || !slides.some((slide) => slideText(slide)))) {
    try { legacy = await extractLegacyPptText(buffer); }
    catch (err) {
      if (err.statusCode) throw err;
      throw Object.assign(new Error('Presentation could not be read. Check the file and try again.'), { statusCode: 415, cause: err });
    }
  }
  const slideCount = legacy?.slideCount ?? slides.length;
  if (!slideCount || slideCount > limits.maxCoursePdfPages) {
    throw Object.assign(new Error(`Presentations must have 1–${limits.maxCoursePdfPages} slides.`), { statusCode: 413 });
  }
  let xmlText = [];
  if (extension === '.pptx') {
    try { xmlText = pptxSlideXmlText(buffer, slideCount); }
    catch (error) { console.warn('[presentationService] Direct slide text extraction failed:', error.message); }
  }
  let pages = legacy?.pages || slides.map((slide, index) => {
    const parsed = slideText(slide);
    return { num: index + 1, text: xmlText[index]?.length > parsed.length ? xmlText[index] : parsed };
  }).filter((slide) => slide.text);
  if (!pages.length && extension === '.pptx') {
    try {
      const imageText = await extractPresentationImageText(buffer, slideCount);
      pages = imageText.map((text, index) => ({ num: index + 1, text })).filter((slide) => slide.text);
    } catch (error) { console.warn('[presentationService] Slide image text extraction failed:', error.message); }
  }
  const extractedText = pages.map((slide) => slide.text).join(' ');
  if (!extractedText) {
    throw Object.assign(new Error('No readable text was found in this presentation. Check that the slides are clear, or upload a PDF with selectable text.'), { statusCode: 415 });
  }
  if (extractedText.length > 1_500_000) {
    throw Object.assign(new Error('Presentation contains too much text. Split it into smaller files.'), { statusCode: 413 });
  }

  const uploaded = await new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream({
      folder: 'vision-grade/presentations',
      resource_type: 'raw',
      public_id: `${randomUUID()}-${originalName.replace(/[^a-zA-Z0-9._-]/g, '_')}`,
      overwrite: false,
    }, (error, result) => (error ? reject(error) : resolve(result)));
    uploadStream.end(buffer);
  });

  return {
    url: uploaded.secure_url,
    publicId: uploaded.public_id,
    resourceType: uploaded.resource_type,
    mimeType,
    extractedText,
    pages,
    pageCount: slideCount,
  };
};

module.exports = { uploadAndParsePresentation, slideText, pptxSlideXmlText };
