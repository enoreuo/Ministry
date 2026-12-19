const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeDigits, validateArchiveInput, validateEmployee } = require('./validation');

const grades = ['الأولى'];
const validEmployee = overrides => ({
  name: 'سعد',
  formNo: '123',
  grade: 'الأولى',
  state: 'الخرطوم',
  birthDate: '1980-01-01',
  hireDate: '2000-01-01',
  lastPromotionDate: '2010-01-01',
  qualifications: [],
  ...overrides
});

function validate(employee, options = {}) {
  return validateEmployee(employee, { grades, today: '2025-06-01', ...options });
}

test('rejects numeric names and accepts the specified punctuation forms', () => {
  assert.match(validate(validEmployee({ name: 'سعد١' })).error, /الاسم/);
  assert.equal(validate(validEmployee({ name: 'د.سعد' })).error, undefined);
  assert.equal(validate(validEmployee({ name: '(م)' })).error, undefined);
});

test('normalizes Arabic and Persian form-number digits and rejects letters', () => {
  assert.equal(normalizeDigits('١۲3'), '123');
  assert.equal(validate(validEmployee({ formNo: '١٢٣' })).employee.formNo, '123');
  assert.match(validate(validEmployee({ formNo: '12A' })).error, /رقم الاستمارة/);
});

test('rejects out-of-list states and dates outside calendar limits', () => {
  assert.match(validate(validEmployee({ state: 'مدينة غير معتمدة' })).error, /الولاية/);
  assert.match(validate(validEmployee({ birthDate: '1899-12-31' })).error, /تاريخ الميلاد/);
  assert.match(validate(validEmployee({ hireDate: '1969-12-31' })).error, /تاريخ التعيين/);
  assert.match(validate(validEmployee({ lastPromotionDate: '2025-06-02' })).error, /تاريخ آخر ترقية/);
  assert.match(validate(validEmployee({ hireDate: '2025-02-30' })).error, /تاريخ التعيين/);
});

test('enforces age at hire on additions and changed dates, not unrelated legacy edits', () => {
  const adultAtHire = validEmployee({ birthDate: '2000-04-01', hireDate: '2018-04-01' });
  assert.equal(validate(adultAtHire).error, undefined);
  const tooYoung = validEmployee({ birthDate: '2000-04-01', hireDate: '2017-03-31' });
  assert.equal(validate(tooYoung).error, 'عمر الموظف عند التعيين أقل من 18 سنة');
  assert.equal(validate(tooYoung, {
    isUpdate: true, changedFields: new Set(['hireDate'])
  }).error, 'عمر الموظف عند التعيين أقل من 18 سنة');

  const legacy = validEmployee({ birthDate: '2000-04-01', hireDate: '2017-03-31', notes: 'قديم' });
  const result = validate({ ...legacy, notes: 'تعديل عادي' }, {
    isUpdate: true, changedFields: new Set(['notes'])
  });
  assert.equal(result.error, undefined);
});

test('allows unrelated edits to preserve unchanged legacy values that fail current rules', () => {
  const legacy = validEmployee({ name: 'سعد١', formNo: '12A', grade: 'درجة قديمة غير معتمدة' });
  const result = validate({ ...legacy, notes: 'تعديل عادي' }, {
    isUpdate: true, changedFields: new Set(['notes'])
  });
  assert.equal(result.error, undefined);
});

test('validates archive reason, date and the required note for other reasons', () => {
  assert.match(validateArchiveInput({ reason: 'أخرى' }, { today: '2025-06-01' }).error, /ملاحظة/);
  assert.match(validateArchiveInput({ reason: 'تقاعد', date: '1969-12-31' }, { today: '2025-06-01' }).error, /تاريخ الأرشفة/);
  assert.equal(validateArchiveInput({ reason: 'أخرى', note: 'نقل خاص', date: '2025-01-10' }, {
    today: '2025-06-01'
  }).storedReason, 'أخرى: نقل خاص');
});
