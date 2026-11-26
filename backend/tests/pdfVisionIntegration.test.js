const { spawnSync } = require('child_process');
const path = require('path');

const makePdf = () => {
  const content = 'BT /F1 12 Tf 72 720 Td (Hello VisionGrade) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((offset) => { pdf += `${String(offset).padStart(10, '0')} 00000 n \n`; });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
};

test('installed PDF renderer converts a real page to PNG fallback media', () => {
  // pdfjs creates a worker through dynamic import, which Jest's VM does not
  // support. Run the actual application module in a normal Node process.
  const code = `const { prepareVisionFallback } = require('./services/pdfVisionService');
    prepareVisionFallback({ mimeType: 'application/pdf', base64: process.argv[1] })
      .then(({ images }) => console.log(JSON.stringify(images.map((image) => ({
        pageNumber: image.pageNumber, mimeType: image.mimeType,
        signature: Buffer.from(image.base64, 'base64').subarray(0, 8).toString('hex')
      })))))
      .catch((error) => { console.error(error.message); process.exitCode = 1; });`;
  const child = spawnSync(process.execPath, ['-e', code, makePdf().toString('base64')], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 15000,
  });
  expect(child.status).toBe(0);
  expect(JSON.parse(child.stdout.trim())).toEqual([
    { pageNumber: 1, mimeType: 'image/png', signature: '89504e470d0a1a0a' },
  ]);
});
