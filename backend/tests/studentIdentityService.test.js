const { parseIdentity } = require('../services/studentIdentityService');

test('reads only explicit name and roll number fields', () => {
  expect(parseIdentity('{"studentName":"  Aarav Sharma ","rollNumber":" CS-014 ","examTitle":"Final"}'))
    .toEqual({ studentName: 'Aarav Sharma', rollNumber: 'CS-014' });
});

test('missing or non-text fields stay blank for teacher entry', () => {
  expect(parseIdentity('{"studentName":null,"rollNumber":1234}'))
    .toEqual({ studentName: '', rollNumber: '' });
  expect(parseIdentity('{"studentName":"Aarav"}'))
    .toEqual({ studentName: 'Aarav', rollNumber: '' });
});
