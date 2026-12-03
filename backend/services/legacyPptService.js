const RECORD_HEADER_BYTES = 8;
const SLIDE_RECORD = 1006;
const TEXT_CHARS_RECORD = 4000;
const TEXT_BYTES_RECORD = 4008;
const MAX_SLIDES = 200;

const slidesFromRecordStream = (bytes) => {
  const stream = Buffer.from(bytes);
  const slides = [];
  const walk = (start, end, depth, currentSlide = null) => {
    if (depth > 32) return;
    for (let offset = start; offset + RECORD_HEADER_BYTES <= end;) {
      const version = stream.readUInt16LE(offset) & 0x0f;
      const type = stream.readUInt16LE(offset + 2);
      const length = stream.readUInt32LE(offset + 4);
      const contentStart = offset + RECORD_HEADER_BYTES;
      const contentEnd = contentStart + length;
      if (contentEnd > end) break;

      if (version === 0x0f) {
        if (type === SLIDE_RECORD) {
          if (slides.length >= MAX_SLIDES) {
            throw Object.assign(new Error(`Presentations must have 1–${MAX_SLIDES} slides.`), { statusCode: 413 });
          }
          const slide = { num: slides.length + 1, lines: [] };
          slides.push(slide);
          walk(contentStart, contentEnd, depth + 1, slide);
        } else {
          walk(contentStart, contentEnd, depth + 1, currentSlide);
        }
      } else if (currentSlide && (type === TEXT_CHARS_RECORD || type === TEXT_BYTES_RECORD)) {
        if (type === TEXT_BYTES_RECORD || length % 2 === 0) {
          const raw = stream.subarray(contentStart, contentEnd).toString(
            type === TEXT_CHARS_RECORD ? 'utf16le' : 'latin1'
          );
          const line = raw.replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
          if (line) currentSlide.lines.push(line);
        }
      }
      offset = contentEnd;
    }
  };
  walk(0, stream.length, 0);
  return {
    slideCount: slides.length,
    pages: slides.map((slide) => ({ num: slide.num, text: slide.lines.join(' ') }))
      .filter((slide) => slide.text),
  };
};

const extractLegacyPptText = async (buffer) => {
  const { CompoundFileReader } = await import('@office-open/core/cfb');
  const reader = new CompoundFileReader(new Uint8Array(buffer));
  if (!reader.entry('PowerPoint Document')) throw new Error('Missing PowerPoint document stream');
  return slidesFromRecordStream(reader.read('PowerPoint Document'));
};

module.exports = { extractLegacyPptText, slidesFromRecordStream };
