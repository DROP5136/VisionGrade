const path = require('path');
const { unzipSync, strFromU8 } = require('fflate');
const { GoogleGenAI } = require('@google/genai');
const { GEMINI_MODELS, parseJsonFromLlm } = require('../utils/llmUtils');

const IMAGE_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

const imagesBySlide = (buffer, slideCount) => {
  let mediaBytes = 0;
  const entries = unzipSync(buffer, { filter: ({ name, originalSize }) => {
    if (/^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/.test(name)) return originalSize <= 1_000_000;
    if (!/^ppt\/media\//.test(name) || originalSize > 5_000_000 ||
        !IMAGE_MIME[path.extname(name).toLowerCase()] || mediaBytes + originalSize > 30_000_000) return false;
    mediaBytes += originalSize;
    return true;
  } });
  return Array.from({ length: slideCount }, (_, index) => {
    const bytes = entries[`ppt/slides/_rels/slide${index + 1}.xml.rels`];
    if (!bytes) return [];
    const xml = strFromU8(bytes);
    const targets = [...xml.matchAll(/<Relationship\b[^>]*\bType="[^"]*\/image"[^>]*>/g)]
      .map((match) => match[0].match(/\bTarget="([^"]+)"/)?.[1]).filter(Boolean);
    return targets.slice(0, 3).map((target) => {
      const mediaPath = path.posix.normalize(path.posix.join('ppt/slides', target));
      const image = entries[mediaPath];
      return image ? { mimeType: IMAGE_MIME[path.extname(mediaPath).toLowerCase()], base64: Buffer.from(image).toString('base64') } : null;
    }).filter(Boolean);
  });
};

const extractPresentationImageText = async (buffer, slideCount) => {
  if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === '...') return [];
  const slideImages = imagesBySlide(buffer, slideCount);
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const result = Array.from({ length: slideCount }, () => '');
  for (let start = 0; start < slideCount; start += 3) {
    const batch = slideImages.slice(start, start + 3);
    if (!batch.some((images) => images.length)) continue;
    const contents = [{ text: 'Transcribe only readable educational text in these slide images. Do not infer or invent text. Return JSON {"slides":[{"slide":1,"text":"..."}]}, using the slide numbers shown. Use an empty text string for slides with no readable text.' }];
    let batchBytes = 0;
    batch.forEach((images, offset) => {
      images.forEach((image) => {
        const imageBytes = image.base64.length * 0.75;
        if (batchBytes + imageBytes > 10_000_000) return;
        batchBytes += imageBytes;
        contents.push({ text: `Slide ${start + offset + 1}` });
        contents.push({ inlineData: { mimeType: image.mimeType, data: image.base64 } });
      });
    });
    if (contents.length === 1) continue;
    let parsed;
    for (const model of GEMINI_MODELS) {
      try {
        const response = await ai.models.generateContent({
          model, contents, config: { responseMimeType: 'application/json' },
        });
        parsed = parseJsonFromLlm(response.text);
        break;
      } catch (error) { console.warn('[presentationImageService] Image text extraction failed:', error.message); }
    }
    for (const item of Array.isArray(parsed?.slides) ? parsed.slides : []) {
      const slide = Number(item.slide);
      if (slide >= start + 1 && slide <= Math.min(start + 3, slideCount) && typeof item.text === 'string') {
        result[slide - 1] = item.text.replace(/\s+/g, ' ').trim().slice(0, 30_000);
      }
    }
  }
  return result;
};

module.exports = { extractPresentationImageText, imagesBySlide };
