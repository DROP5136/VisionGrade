const OpenAI = require('openai');
const { GoogleGenAI } = require('@google/genai');
const {
  GEMINI_MODELS, getOpenRouter, hasOpenRouter, OPENROUTER_VISION_MODELS,
  extractChatContent, parseJsonFromLlm,
} = require('../utils/llmUtils');
const { prepareVisionFallback } = require('./pdfVisionService');

const PROMPT = `Read the student identification fields on this answer sheet, especially the cover or first page.
Return only JSON: {"studentName":"","rollNumber":""}.
Copy the name and roll number exactly as written. A roll number may contain letters, digits, hyphens or slashes.
If either field is missing, illegible, crossed out, or uncertain, return an empty string for that field.
Do not infer a name or roll number from the filename, exam title, or answers.`;

const cleanField = (value, maxLength) => typeof value === 'string'
  ? value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLength)
  : '';

const parseIdentity = (raw) => {
  const parsed = parseJsonFromLlm(raw);
  return {
    studentName: cleanField(parsed?.studentName, 120),
    rollNumber: cleanField(parsed?.rollNumber, 80),
  };
};

const detectWithGemini = async (media) => {
  if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === '...') throw new Error('Gemini unavailable');
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  let lastError;
  for (const model of GEMINI_MODELS) {
    try {
      const result = await ai.models.generateContent({
        model,
        contents: [
          { text: PROMPT },
          { inlineData: { mimeType: media.mimeType, data: media.base64 } },
        ],
        config: { responseMimeType: 'application/json' },
      });
      return parseIdentity(result.text);
    } catch (error) { lastError = error; }
  }
  throw lastError;
};

const detectWithChatVision = async (client, models, media) => {
  const prepared = await prepareVisionFallback(media);
  const images = prepared.images.slice(0, 2);
  const content = [{ type: 'text', text: PROMPT }, ...images.map((image) => ({
    type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
  }))];
  let lastError;
  for (const model of models) {
    try {
      const response = await client.chat.completions.create({
        model, messages: [{ role: 'user', content }], temperature: 0, max_tokens: 300,
      });
      return parseIdentity(extractChatContent(response).content);
    } catch (error) { lastError = error; }
  }
  throw lastError;
};

const detectStudentIdentity = async (media) => {
  try { return await detectWithGemini(media); }
  catch (error) { console.warn('[studentIdentityService] Primary detection failed:', error.message); }
  if (process.env.GROQ_API_KEY) {
    try {
      const groq = new OpenAI({ apiKey: process.env.GROQ_API_KEY, baseURL: 'https://api.groq.com/openai/v1' });
      return await detectWithChatVision(groq, [process.env.GROQ_VISION_MODEL || 'meta-llama/llama-4-scout-17b-16e-instruct'], media);
    } catch (error) { console.warn('[studentIdentityService] Secondary detection failed:', error.message); }
  }
  if (hasOpenRouter()) {
    try { return await detectWithChatVision(getOpenRouter(), OPENROUTER_VISION_MODELS, media); }
    catch (error) { console.warn('[studentIdentityService] Final detection failed:', error.message); }
  }
  return { studentName: '', rollNumber: '' };
};

module.exports = { detectStudentIdentity, parseIdentity };
