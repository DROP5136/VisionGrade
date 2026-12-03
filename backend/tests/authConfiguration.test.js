jest.mock('../models/Teacher', () => ({ findOne: jest.fn(), create: jest.fn() }));

const Teacher = require('../models/Teacher');
const { register, login } = require('../controllers/authController');
const { validateRegistration, validateLogin } = require('../utils/authValidation');
const { validateStartupConfig, publicLimits } = require('../config/runtime');
const errorHandler = require('../middleware/errorHandler');

const response = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() });
const valid = { name: 'Teacher', email: ' TEACHER@example.com ', password: 'strong-password', department: 'CSE' };
const configured = { MONGO_URI: 'mongodb://unit.invalid/test', JWT_SECRET: 'unit-test-secret',
  CLOUDINARY_CLOUD_NAME: 'test-cloud', CLOUDINARY_API_KEY: 'test-key', CLOUDINARY_API_SECRET: 'test-secret',
  PORT: '5001', MAX_FILE_SIZE_MB: '10' };
const originalSecret = process.env.JWT_SECRET;

beforeEach(() => { jest.clearAllMocks(); process.env.JWT_SECRET = 'unit-test-secret'; });
afterAll(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });

test('registration and login validation reject wrong types, bad email, and password limits', () => {
  expect(validateRegistration({ ...valid, email: { value: 'teacher@example.com' } }).error).toMatch(/email/);
  expect(validateRegistration({ ...valid, email: 'not-an-email' }).error).toMatch(/email/);
  expect(validateRegistration({ ...valid, password: 'short' }).error).toMatch(/Password/);
  expect(validateRegistration({ ...valid, password: 'x'.repeat(73) }).error).toMatch(/72 bytes/);
  expect(validateRegistration({ ...valid, department: {} }).error).toMatch(/Department/);
  expect(validateRegistration(valid).value.email).toBe('teacher@example.com');
  expect(validateLogin({ email: 3, password: 'secret' }).error).toMatch(/valid email/);
});

test('missing JWT config cannot create an account then return failure', async () => {
  delete process.env.JWT_SECRET;
  const res = response();
  await register({ body: valid }, res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(503);
  expect(Teacher.create).not.toHaveBeenCalled();
});

test('registration signs before persistence and handles duplicate email races', async () => {
  Teacher.findOne.mockResolvedValue(null);
  Teacher.create.mockImplementation(async (input) => ({ ...input }));
  const res = response();
  await register({ body: valid }, res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(201);
  expect(res.json.mock.calls[0][0]).toMatchObject({ success: true, teacher: { email: 'teacher@example.com' } });
  expect(res.json.mock.calls[0][0].teacher.password).toBeUndefined();
  Teacher.findOne.mockResolvedValueOnce({ email: 'teacher@example.com' });
  const duplicate = response();
  await register({ body: valid }, duplicate, jest.fn());
  expect(duplicate.status).toHaveBeenCalledWith(409);
  Teacher.findOne.mockResolvedValueOnce(null);
  Teacher.create.mockRejectedValueOnce(Object.assign(new Error('duplicate'), { code: 11000 }));
  const raced = response();
  await register({ body: valid }, raced, jest.fn());
  expect(raced.status).toHaveBeenCalledWith(409);
});

test('login rejects invalid input before lookup and invalid credentials with 401', async () => {
  const bad = response();
  await login({ body: { email: {}, password: 3 } }, bad, jest.fn());
  expect(bad.status).toHaveBeenCalledWith(400);
  expect(Teacher.findOne).not.toHaveBeenCalled();
  Teacher.findOne.mockResolvedValue(null);
  const denied = response();
  await login({ body: { email: 'teacher@example.com', password: 'incorrect' } }, denied, jest.fn());
  expect(denied.status).toHaveBeenCalledWith(401);
});

test('startup validation distinguishes required services from optional AI providers', () => {
  expect(() => validateStartupConfig(configured)).not.toThrow();
  expect(() => validateStartupConfig({ ...configured, JWT_SECRET: '' })).toThrow(/JWT_SECRET/);
  expect(() => validateStartupConfig({ ...configured, MONGO_URI: 'bad' })).toThrow(/MONGO_URI/);
  expect(() => validateStartupConfig({ ...configured, MAX_FILE_SIZE_MB: '50' })).toThrow(/MAX_FILE_SIZE_MB/);
  expect(publicLimits().answerSheet.formats).toEqual(['PDF', 'JPEG', 'PNG', 'WEBP']);
});

test('error middleware gives client statuses and hides unexpected internal detail', () => {
  const req = { method: 'POST', path: '/api/test' };
  const output = (error) => {
    const res = { statusCode: 200, headersSent: false, status: jest.fn().mockReturnThis(), json: jest.fn() };
    errorHandler(error, req, res, jest.fn());
    return res;
  };
  expect(output({ code: 11000, keyPattern: { email: 1 } }).status).toHaveBeenCalledWith(409);
  expect(output({ name: 'VersionError' }).status).toHaveBeenCalledWith(409);
  expect(output({ code: 'LIMIT_FILE_SIZE' }).status).toHaveBeenCalledWith(413);
  expect(output(Object.assign(new Error('Unsupported file type'), { statusCode: 415 })).status).toHaveBeenCalledWith(415);
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const internal = output(new Error('database password leaked in exception'));
    expect(internal.status).toHaveBeenCalledWith(500);
    expect(internal.json.mock.calls[0][0].error).not.toMatch(/database password/);
  } finally { log.mockRestore(); }
});
