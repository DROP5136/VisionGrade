const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const validateRegistration = (body) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Registration details must be an object.' };
  const { name, email, password, department } = body;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 120) {
    return { error: 'Name is required and must be at most 120 characters.' };
  }
  if (typeof email !== 'string' || email.length > 254 || !EMAIL_RE.test(email.trim())) {
    return { error: 'Enter a valid email address.' };
  }
  if (typeof password !== 'string' || password.length < 6 || Buffer.byteLength(password, 'utf8') > 72) {
    return { error: 'Password must be at least 6 characters and at most 72 bytes.' };
  }
  if (department !== undefined && (typeof department !== 'string' || department.trim().length > 120)) {
    return { error: 'Department must be text of at most 120 characters.' };
  }
  return { value: { name: name.trim(), email: email.trim().toLowerCase(), password,
    department: department?.trim() || '' } };
};

const validateLogin = (body) => {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      typeof body.email !== 'string' || body.email.length > 254 || !EMAIL_RE.test(body.email.trim()) ||
      typeof body.password !== 'string' || !body.password || Buffer.byteLength(body.password, 'utf8') > 1024) {
    return { error: 'Enter a valid email address and password.' };
  }
  return { value: { email: body.email.trim().toLowerCase(), password: body.password } };
};

module.exports = { validateRegistration, validateLogin };
