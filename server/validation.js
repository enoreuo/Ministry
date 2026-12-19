const STATES = require('./states');

const DIGITS = Object.freeze({
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9'
});
const DATE_RULES = Object.freeze({
  birthDate: { label: 'تاريخ الميلاد', min: '1900-01-01' },
  hireDate: { label: 'تاريخ التعيين', min: '1970-01-01' },
  lastPromotionDate: { label: 'تاريخ آخر ترقية', min: '1970-01-01' }
});
const TEXT_RULES = Object.freeze([
  ['fileNo', 'رقم الفهرست', 50],
  ['notes', 'الملاحظات', 500],
  ['source', 'المصدر', 300]
]);
const DEGREE_TYPES = Object.freeze(['بكالوريوس', 'دبلوم عالي', 'ماجستير', 'دكتوراه']);
const ARCHIVE_REASONS = Object.freeze(['تقاعد', 'استقالة', 'وفاة', 'نقل', 'أخرى']);

function normalizeDigits(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/[٠-٩۰-۹]/g, digit => DIGITS[digit]);
}

function normalizeText(value) {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim() || null;
}

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

function addYears(date, years) {
  const [year, month, day] = date.split('-').map(Number);
  const targetYear = year + years;
  const lastDay = new Date(Date.UTC(targetYear, month, 0)).getUTCDate();
  return `${targetYear}-${String(month).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

function validatePersonName(value, label = 'الاسم') {
  if (!String(value || '').trim()) return `${label} مطلوب`;
  if (String(value).trim().length > 100) return `${label} يجب ألا يتجاوز 100 حرف`;
  if (/\d|[٠-٩۰-۹]/u.test(value)) return `${label} لا يجوز أن يحتوي على أرقام`;
  if (!/^[\p{L}\p{M} .()\/\-']+$/u.test(String(value).trim())) {
    return `${label} يحتوي على رموز غير مسموحة`;
  }
  return null;
}

function validateEmployee(employee, options = {}) {
  const isUpdate = Boolean(options.isUpdate);
  const changed = options.changedFields || new Set();
  const today = options.today || todayUtc();
  const shouldCheck = field => !isUpdate || changed.has(field);
  const fail = message => ({ error: message });

  if (!String(employee.name || '').trim()) return fail('الاسم مطلوب');
  if (shouldCheck('name')) {
    const nameError = validatePersonName(employee.name);
    if (nameError) return fail(nameError);
  }

  const formNo = normalizeDigits(employee.formNo);
  if (!formNo) return fail('رقم الاستمارة مطلوب');
  if (shouldCheck('formNo') && !/^\d{1,20}$/.test(formNo)) {
    return fail('رقم الاستمارة يجب أن يتكون من 1 إلى 20 رقماً');
  }

  if (!String(employee.grade || '').trim()) return fail('الدرجة مطلوبة');
  if (shouldCheck('grade')) {
    if (String(employee.grade).trim().length > 30) return fail('الدرجة يجب ألا تتجاوز 30 حرفاً');
    if (!(options.grades || []).includes(String(employee.grade).trim())) return fail('الدرجة غير صحيحة');
  }

  if (shouldCheck('state') && normalizeText(employee.state) && !STATES.includes(String(employee.state).trim())) {
    return fail('الولاية غير موجودة في القائمة المعتمدة');
  }
  if (shouldCheck('state') && normalizeText(employee.state) && String(employee.state).trim().length > 50) {
    return fail('الولاية يجب ألا تتجاوز 50 حرفاً');
  }

  for (const [field, label, limit] of TEXT_RULES) {
    if (shouldCheck(field) && normalizeText(employee[field]) && String(employee[field]).trim().length > limit) {
      return fail(`${label} يجب ألا يتجاوز ${limit} حرفاً`);
    }
  }

  for (const [field, rule] of Object.entries(DATE_RULES)) {
    const value = employee[field];
    if (!shouldCheck(field) || value === undefined || value === null || value === '') continue;
    if (!isValidDate(value)) return fail(`${rule.label}: يجب إدخال تاريخ صحيح بصيغة YYYY-MM-DD`);
    if (value < rule.min) return fail(`${rule.label}: التاريخ يجب ألا يسبق ${rule.min}`);
    if (value > today) return fail(`${rule.label}: لا يجوز أن يكون التاريخ بعد اليوم`);
  }

  const qualifications = employee.qualifications === undefined ? [] : employee.qualifications;
  if (shouldCheck('qualifications')) {
    if (!Array.isArray(qualifications)) return fail('المؤهلات يجب أن تكون قائمة');
    for (const [index, qualification] of qualifications.entries()) {
      if (!qualification || typeof qualification !== 'object' || Array.isArray(qualification)) {
        return fail(`بيانات المؤهل رقم ${index + 1} غير صحيحة`);
      }
      if (!DEGREE_TYPES.includes(qualification.degree)) return fail(`نوع المؤهل رقم ${index + 1} غير صحيح`);
      if (normalizeText(qualification.major) && String(qualification.major).trim().length > 100) {
        return fail(`تخصص المؤهل رقم ${index + 1} يجب ألا يتجاوز 100 حرف`);
      }
    }
  }

  if ((!isUpdate || changed.has('birthDate') || changed.has('hireDate')) &&
      employee.birthDate && employee.hireDate && isValidDate(employee.birthDate) &&
      isValidDate(employee.hireDate) && employee.hireDate < addYears(employee.birthDate, 18)) {
    return fail('عمر الموظف عند التعيين أقل من 18 سنة');
  }

  return { employee: { ...employee, formNo, qualifications } };
}

function validateArchiveInput(body, options = {}) {
  const input = body || {};
  const today = options.today || todayUtc();
  const reason = typeof input.reason === 'string' ? input.reason : '';
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  const date = input.date === undefined || input.date === '' ? today : input.date;
  if (!ARCHIVE_REASONS.includes(reason)) return { error: 'سبب الأرشفة غير صحيح' };
  if (reason === 'أخرى' && !note) return { error: 'ملاحظة سبب أخرى مطلوبة' };
  if (note.length > 80) return { error: 'ملاحظة الأرشفة يجب ألا تتجاوز 80 حرفاً' };
  if (!isValidDate(date) || date < '1970-01-01' || date > today) {
    return { error: 'تاريخ الأرشفة يجب أن يكون صحيحاً بين 1970-01-01 واليوم' };
  }
  return { reason, note, date, storedReason: reason === 'أخرى' ? `أخرى: ${note}` : reason };
}

module.exports = {
  ARCHIVE_REASONS, DATE_RULES, DEGREE_TYPES, STATES, addYears, isValidDate, normalizeDigits,
  normalizeText, todayUtc, validateArchiveInput, validateEmployee, validatePersonName
};
