jest.mock('@google/genai', () => ({ GoogleGenAI: jest.fn() }));

const { GoogleGenAI } = require('@google/genai');
const { zipSync, strToU8 } = require('fflate');
const { extractPresentationImageText } = require('../services/presentationImageService');

test('image-only presentation sends slide image bytes in the provider data field', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  const generateContent = jest.fn().mockResolvedValue({
    text: JSON.stringify({ slides: [{ slide: 1, text: 'Evaporation changes liquid to vapor.' }] }),
  });
  GoogleGenAI.mockImplementation(() => ({ models: { generateContent } }));
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
  const deck = zipSync({
    'ppt/slides/_rels/slide1.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>'),
    'ppt/media/image1.png': image,
  });
  try {
    await expect(extractPresentationImageText(deck, 1))
      .resolves.toEqual(['Evaporation changes liquid to vapor.']);
    const request = generateContent.mock.calls[0][0];
    expect(request.contents[2].inlineData).toEqual({
      mimeType: 'image/png', data: image.toString('base64'),
    });
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});
