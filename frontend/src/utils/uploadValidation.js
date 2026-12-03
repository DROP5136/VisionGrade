const MIB = 1024 * 1024;

export async function validateSelectedFile(file, formats, maxFileMB) {
  if (!file) return 'No file selected.';
  if (!Number.isFinite(maxFileMB) || maxFileMB <= 0) return 'Upload limits are unavailable. Reload the page.';
  if (file.size < 1 || file.size > maxFileMB * MIB) return `File must be under ${maxFileMB} MB and not empty.`;
  const extension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0] || '';
  let header;
  try { header = new Uint8Array(await file.slice(0, 1024).arrayBuffer()); }
  catch { return 'Could not read this file. Select it again.'; }
  const ascii = (start, end) => String.fromCharCode(...header.slice(start, end));
  const pdf = ascii(0, 1024).includes('%PDF-');
  const pptx = [80, 75, 3, 4].every((value, i) => header[i] === value);
  const ppt = [208, 207, 17, 224, 161, 177, 26, 225].every((value, i) => header[i] === value);
  const jpeg = header[0] === 255 && header[1] === 216 && header[2] === 255;
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => header[i] === value);
  const webp = ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
  const supported = [
    { format: 'PDF', mime: 'application/pdf', extensions: ['.pdf'], match: pdf },
    { format: 'PPT', mime: 'application/vnd.ms-powerpoint', extensions: ['.ppt'], match: ppt },
    { format: 'PPTX', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', extensions: ['.pptx'], match: pptx },
    { format: 'JPEG', mime: 'image/jpeg', extensions: ['.jpg', '.jpeg'], match: jpeg },
    { format: 'PNG', mime: 'image/png', extensions: ['.png'], match: png },
    { format: 'WEBP', mime: 'image/webp', extensions: ['.webp'], match: webp },
  ].find((type) => type.match && formats.includes(type.format));
  if (!supported || !supported.extensions.includes(extension) ||
      (file.type && file.type !== supported.mime &&
        !(supported.mime === 'image/jpeg' && file.type === 'image/jpg') &&
        !((supported.format === 'PPT' || supported.format === 'PPTX') && file.type === 'application/octet-stream'))) {
    return `File content, name, and type must match an accepted ${formats.join(', ')} file.`;
  }
  return null;
}
