const test = require('node:test');
const assert = require('node:assert/strict');
const {
  TEMP_PASSWORD_ALPHABET, generateTemporaryPassword, validatePasswordChange
} = require('./passwords');

test('validates password length, difference from current, and username inequality', () => {
  assert.match(validatePasswordChange('Current!8', 'short', 'hr.user'), /8 إلى 128/);
  assert.match(validatePasswordChange('Current!8', 'x'.repeat(129), 'hr.user'), /8 إلى 128/);
  assert.match(validatePasswordChange('SamePass8', 'SamePass8', 'hr.user'), /تختلف عن الحالية/);
  assert.match(validatePasswordChange('OldPass!8', 'HR.USER1', 'hr.user1'), /اسم المستخدم/);
  assert.equal(validatePasswordChange('OldPass!8', 'NewPass!8', 'hr.user1'), null);
  assert.equal(validatePasswordChange('Current!8', '12345678', 'hr.user'), null);
  assert.equal(validatePasswordChange('Current!8', 'x'.repeat(128), 'hr.user'), null);
});

test('generates 12-character temporary passwords from the unambiguous alphabet', () => {
  for (let attempt = 0; attempt < 20; attempt++) {
    const password = generateTemporaryPassword();
    assert.equal(password.length, 12);
    assert([...password].every(character => TEMP_PASSWORD_ALPHABET.includes(character)));
    assert(!/[0O1lI]/.test(password));
  }
});
