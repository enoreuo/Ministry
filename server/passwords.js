const crypto = require('crypto');

const TEMP_PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

function validatePasswordChange(currentPassword, newPassword, username) {
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
    return 'كلمة المرور الحالية والجديدة مطلوبتان';
  }
  if (newPassword.length < 8 || newPassword.length > 128) {
    return 'كلمة المرور الجديدة يجب أن تكون من 8 إلى 128 حرفاً';
  }
  if (newPassword === currentPassword) return 'كلمة المرور الجديدة يجب أن تختلف عن الحالية';
  if (newPassword.toLocaleLowerCase('en-US') === String(username).toLocaleLowerCase('en-US')) {
    return 'كلمة المرور الجديدة لا يجوز أن تطابق اسم المستخدم';
  }
  return null;
}

function generateTemporaryPassword() {
  let password = '';
  for (let index = 0; index < 12; index++) {
    password += TEMP_PASSWORD_ALPHABET[crypto.randomInt(TEMP_PASSWORD_ALPHABET.length)];
  }
  return password;
}

module.exports = { TEMP_PASSWORD_ALPHABET, generateTemporaryPassword, validatePasswordChange };
