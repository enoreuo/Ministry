const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateBackupSettings, buildBackupFileName, selectFilesToDelete
} = require('./backup-settings');

test('validates backup time, path and retention boundaries', () => {
  const valid = { enabled: true, time: '02:00', path: 'C:\\backups', retention: 14 };
  assert.match(validateBackupSettings(null).error, /إعدادات/);
  assert.match(validateBackupSettings({ ...valid, time: '24:00' }).error, /وقت/);
  assert.match(validateBackupSettings({ ...valid, path: 'C:\\backups\\..\\other' }).error, /مسار/);
  assert.match(validateBackupSettings({ ...valid, retention: 0 }).error, /عدد النسخ/);
  assert.match(validateBackupSettings({ ...valid, retention: 366 }).error, /عدد النسخ/);
  assert.match(validateBackupSettings({ ...valid, path: '' }).error, /مطلوب/);
});

test('builds a local-time backup filename', () => {
  const date = new Date(2026, 11, 19, 2, 3, 4);
  assert.equal(buildBackupFileName('min_gover', date), 'min_gover_20261219_020304.bak');
});

test('keeps newest matching backups and ignores other filenames', () => {
  const files = [
    'min_gover_20260101_010101.bak',
    'min_gover_20260301_010101.bak',
    'min_gover_20260201_010101.bak',
    'other_20260401_010101.bak',
    'min_gover_old.bak'
  ];
  assert.deepEqual(selectFilesToDelete(files, 'min_gover', 2), ['min_gover_20260101_010101.bak']);
});
