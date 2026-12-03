const { slidesFromRecordStream } = require('../services/legacyPptService');

const record = (type, content, container = false) => {
  const header = Buffer.alloc(8);
  header.writeUInt16LE(container ? 0x0f : 0, 0);
  header.writeUInt16LE(type, 2);
  header.writeUInt32LE(content.length, 4);
  return Buffer.concat([header, content]);
};

test('legacy slide fallback reads text atoms while excluding master text', () => {
  const master = record(1016, record(4008, Buffer.from('Edit master title', 'latin1')), true);
  const slide = record(1006, Buffer.concat([
    record(4008, Buffer.from('Plants use sunlight', 'latin1')),
    record(4000, Buffer.from('to make glucose', 'utf16le')),
  ]), true);
  expect(slidesFromRecordStream(Buffer.concat([master, slide]))).toEqual({
    slideCount: 1,
    pages: [{ num: 1, text: 'Plants use sunlight to make glucose' }],
  });
});

test('legacy slide fallback keeps text on its original slide', () => {
  const slide = (text) => record(1006, record(4008, Buffer.from(text, 'latin1')), true);
  expect(slidesFromRecordStream(Buffer.concat([
    slide('First slide'), slide('Second slide'),
  ]))).toEqual({
    slideCount: 2,
    pages: [{ num: 1, text: 'First slide' }, { num: 2, text: 'Second slide' }],
  });
});
