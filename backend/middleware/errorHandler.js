const errorHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  const send = (status, message) => res.status(status).json({ success: false, error: message });
  if (err.name === 'VersionError') {
    return send(409, 'This record changed. Reload and retry.');
  }
  // Mongoose bad ObjectId
  if (err.name === 'CastError') {
    return send(400, 'Invalid ID format');
  }

  // Mongoose duplicate key
  if (err.code === 11000) {
    const field = Object.keys(err.keyPattern || err.keyValue || {})[0];
    return send(409, field === 'email' ? 'Email already registered' : 'A record with this value already exists.');
  }

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    const messages = Object.values(err.errors).map((e) => e.message);
    return send(400, messages.join(', '));
  }

  // Multer file type/size error
  if (err.code === 'LIMIT_FILE_SIZE') return send(413, 'File exceeds the configured upload limit.');
  if (err.code === 'LIMIT_FILE_COUNT') return send(413, 'Too many files in one upload.');
  if (err.code === 'LIMIT_UNEXPECTED_FILE') return send(400, 'Unexpected upload field or too many files.');
  if (err.code?.startsWith('LIMIT_')) return send(400, 'Invalid multipart upload.');
  if (err.type === 'entity.too.large') return send(413, 'Request body is too large.');
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) return send(400, 'Malformed JSON request.');
  const status = [400, 401, 403, 404, 409, 413, 415, 422, 429, 502, 503].includes(err.statusCode)
    ? err.statusCode : ([400, 401, 403, 404, 409, 413, 415, 422, 429].includes(res.statusCode) ? res.statusCode : 500);
  if (status >= 500 && status !== 502 && status !== 503) {
    console.error(`[API] ${req.method} ${req.path}:`, err);
    return send(500, 'Internal server error. Please retry or contact the administrator.');
  }
  return send(status, err.message || 'Request failed.');
};

module.exports = errorHandler;
