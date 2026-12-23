const crypto = require('crypto');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { sql, config, getPool, safeErrorMessage, validateConfig } = require('./database');
const {
  authenticateUser, auth, requireRole, createSession, getToken, getSession, destroySession,
  revokeUserSessions, hashPassword, verifyPassword
} = require('./auth');
const { GRADES, getGrades } = require('./grades');
const { STATES } = require('./validation');
const {
  normalizeDigits, normalizeText, todayUtc, validateArchiveInput, validateEmployee, validatePersonName
} = require('./validation');
const { RANK_CTE, SORTS } = require('./seniority');
const { generateTemporaryPassword, validatePasswordChange } = require('./passwords');
const { createLoginGuard } = require('./login-guard');
const { validateBackupSettings } = require('./backup-settings');
const { createDashboardRouter } = require('./dashboard');
const {
  getSettings: getBackupSettings, saveSettings: saveBackupSettings, runBackup, startScheduler,
  getBackupHistory
} = require('./backup');
const { logError } = require('./logger');

const app = express();
// لا تفعّله إلا خلف proxy موثوق، وإلا يستطيع أي عميل تزييف IP وتخطي القفل وحد الطلبات.
if (config.trustProxy) app.set('trust proxy', 1);
// HSTS وupgrade-insecure-requests موقوفان لأن النظام يعمل بـ HTTP حالياً، ويُفعّلان عند تركيب HTTPS.
app.use(helmet({
  hsts: false,
  contentSecurityPolicy: {
    useDefaults: true,
    directives: { 'upgrade-insecure-requests': null }
  }
}));
app.use(express.json({ limit: '1mb' }));

const apiRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  handler(_req, res) {
    res.status(429).json({ error: 'طلبات كثيرة، حاول بعد قليل' });
  }
});
app.use('/api', apiRateLimit);

const loginGuard = createLoginGuard();
const loginGuardCleanup = setInterval(() => loginGuard.cleanup(), 10 * 60 * 1000);
loginGuardCleanup.unref();

app.use('/api', (req, res, next) => {
  const allowed = (req.method === 'POST' && ['/login', '/me/password', '/logout'].includes(req.path)) ||
    (req.method === 'GET' && req.path === '/me');
  if (allowed) return next();
  const session = getSession(getToken(req));
  if (session && session.mustChange) {
    return res.status(403).json({
      error: 'يجب تغيير كلمة المرور المؤقتة أولاً',
      code: 'must_change_password'
    });
  }
  next();
});

function reportError(error) {
  const message = `خطأ في قاعدة البيانات أو الخادم: ${safeErrorMessage(error)}`;
  console.error(message);
  logError(message);
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(error => {
    reportError(error);
    if (!res.headersSent) res.status(500).json({ error: 'حدث خطأ أثناء تنفيذ الطلب. يرجى المحاولة لاحقاً' });
  });
}

async function writeAudit(username, category, action, employeeId = null, detail = null, executor = null) {
  const request = executor ? new sql.Request(executor) : (await getPool()).request();
  await request
    .input('username', sql.NVarChar(50), username ? String(username).slice(0, 50) : null)
    .input('category', sql.NVarChar(10), category)
    .input('action', sql.NVarChar(50), action)
    .input('employeeId', sql.Int, employeeId)
    .input('detail', sql.NVarChar(sql.MAX), detail)
    .query(`INSERT INTO dbo.App_Audit (Username, Category, Action, EmployeeId, Detail)
            VALUES (@username, @category, @action, @employeeId, @detail)`);
}

app.get('/api/health', asyncRoute(async (_req, res) => {
  const pool = await getPool();
  await pool.request().query('SELECT 1 AS ok');
  res.json({ ok: true });
}));

app.post('/api/login', asyncRoute(async (req, res) => {
  const username = String(req.body && req.body.username || '');
  const password = String(req.body && req.body.password || '');
  const loginKey = loginGuard.key(req.ip, username);
  const remainingMinutes = loginGuard.lockedMinutes(loginKey);
  if (remainingMinutes) {
    return res.status(429).json({ error: `محاولات كثيرة خاطئة. حاول بعد ${remainingMinutes} دقيقة` });
  }
  const user = username.length <= 50 ? await authenticateUser(username, password) : null;
  if (!user) {
    loginGuard.recordFailure(loginKey);
    await new Promise(resolve => setTimeout(resolve, 600));
    await writeAudit(username, 'account', 'login_failed');
    return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
  }
  loginGuard.reset(loginKey);
  const token = createSession(user, config.sessionHours);
  await writeAudit(user.username, 'account', 'login');
  res.json({
    token,
    username: user.username,
    role: user.role,
    displayName: user.displayName,
    mustChangePassword: user.mustChangePassword
  });
}));

app.get('/api/me', auth, (req, res) => {
  res.json({
    username: req.user.username,
    displayName: req.user.displayName,
    role: req.user.role,
    mustChangePassword: Boolean(req.authSession.mustChange)
  });
});

app.post('/api/me/password', auth, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const result = await new sql.Request(transaction)
      .input('id', sql.Int, req.user.id)
      .query(`SELECT PasswordSalt, PasswordHash, IsActive FROM dbo.App_Users WITH (UPDLOCK, HOLDLOCK)
        WHERE Id = @id`);
    const account = result.recordset[0];
    if (!account || !account.IsActive || !verifyPassword(currentPassword, account.PasswordSalt, account.PasswordHash)) {
      await transaction.rollback();
      await new Promise(resolve => setTimeout(resolve, 600));
      await writeAudit(req.user.username, 'account', 'password_change_failed');
      return res.status(400).json({ error: 'كلمة المرور الحالية غير صحيحة' });
    }

    const validationError = validatePasswordChange(currentPassword, newPassword, req.user.username);
    if (validationError) {
      await transaction.rollback();
      return res.status(400).json({ error: validationError });
    }
    const { salt, hash } = hashPassword(newPassword);
    await new sql.Request(transaction)
      .input('id', sql.Int, req.user.id)
      .input('salt', sql.NVarChar(64), salt)
      .input('hash', sql.NVarChar(256), hash)
      .query(`UPDATE dbo.App_Users SET PasswordSalt = @salt, PasswordHash = @hash, MustChangePassword = 0
        WHERE Id = @id`);
    await writeAudit(req.user.username, 'account', 'password_change', null, null, transaction);
    await transaction.commit();
    req.authSession.mustChange = false;
    req.authSession.user.mustChangePassword = false;
    revokeUserSessions(req.user.id, req.sessionToken);
    res.json({ ok: true, mustChangePassword: false });
  } catch (error) {
    try { await transaction.rollback(); } catch (rollbackError) { reportError(rollbackError); }
    throw error;
  }
}));

function normalizeUsername(value) {
  if (typeof value !== 'string') return null;
  const username = value.trim().toLowerCase();
  return /^[a-z0-9._-]{3,50}$/.test(username) ? username : null;
}

app.post('/api/me/username', auth, requireRole('hr_manager'), asyncRoute(async (req, res) => {
  const body = req.body || {};
  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newUsername = normalizeUsername(body.newUsername);

  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const result = await new sql.Request(transaction)
      .input('id', sql.Int, req.user.id)
      .query(`SELECT Id, Username, PasswordSalt, PasswordHash, IsActive
        FROM dbo.App_Users WITH (UPDLOCK, HOLDLOCK) WHERE Id = @id`);
    const account = result.recordset[0];
    if (!account || !account.IsActive ||
        !verifyPassword(currentPassword, account.PasswordSalt, account.PasswordHash)) {
      await transaction.rollback();
      await new Promise(resolve => setTimeout(resolve, 600));
      await writeAudit(req.user.username, 'account', 'username_change_failed');
      return res.status(400).json({ error: 'كلمة المرور الحالية غير صحيحة' });
    }
    if (!newUsername) {
      await transaction.rollback();
      return res.status(400).json({ error: 'اسم المستخدم يجب أن يكون من 3 إلى 50 حرفاً إنجليزياً أو رقماً أو . _ -' });
    }
    if (newUsername === account.Username.toLowerCase()) {
      await transaction.rollback();
      return res.status(400).json({ error: 'اسم المستخدم الجديد يجب أن يختلف عن الحالي' });
    }

    const duplicate = await new sql.Request(transaction)
      .input('username', sql.NVarChar(50), newUsername)
      .input('id', sql.Int, req.user.id)
      .query(`SELECT TOP (1) Id FROM dbo.App_Users WITH (UPDLOCK, HOLDLOCK)
        WHERE LOWER(Username) = @username AND Id <> @id`);
    if (duplicate.recordset.length) {
      await transaction.rollback();
      return res.status(409).json({ error: 'اسم المستخدم الجديد مستخدم بالفعل' });
    }

    await new sql.Request(transaction)
      .input('id', sql.Int, req.user.id)
      .input('username', sql.NVarChar(50), newUsername)
      .query('UPDATE dbo.App_Users SET Username = @username WHERE Id = @id');
    await writeAudit(account.Username, 'account', 'username_change',
      null, `${account.Username} ← ${newUsername}`, transaction);
    await transaction.commit();

    revokeUserSessions(req.user.id, req.sessionToken);
    req.user.username = newUsername;
    req.authSession.user.username = newUsername;
    res.json({
      username: newUsername,
      displayName: req.user.displayName,
      role: req.user.role,
      mustChangePassword: Boolean(req.authSession.mustChange)
    });
  } catch (error) {
    try { await transaction.rollback(); } catch (rollbackError) { reportError(rollbackError); }
    if (isDuplicateUsername(error)) return res.status(409).json({ error: 'اسم المستخدم الجديد مستخدم بالفعل' });
    throw error;
  }
}));

app.post('/api/logout', auth, (req, res) => {
  destroySession(req.sessionToken);
  res.json({ ok: true });
});

const hrOnly = [auth, requireRole('hr')];

app.get('/api/grades', ...hrOnly, asyncRoute(async (_req, res) => {
  res.json(await getGrades());
}));

app.get('/api/states', ...hrOnly, (_req, res) => res.json(STATES));

app.get('/api/majors', ...hrOnly, asyncRoute(async (_req, res) => {
  const pool = await getPool();
  const result = await pool.request().query(`SELECT TOP (500) [التخصص] AS major
    FROM dbo.Qualifications
    WHERE [التخصص] IS NOT NULL AND LTRIM(RTRIM([التخصص])) <> N''
    GROUP BY [التخصص]
    ORDER BY COUNT_BIG(*) DESC, [التخصص] ASC`);
  res.json(result.recordset.map(row => row.major));
}));

function escapeLike(value) {
  return String(value).replace(/[\\%_\[]/g, '\\$&');
}

function parsePage(value, fallback, maxValue) {
  if (value === undefined || value === '') return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  return maxValue ? Math.min(number, maxValue) : number;
}

function filterRequest(req, request, status) {
  const conditions = [];
  if (req.query.q) {
    request.input('q', sql.NVarChar(4000), `%${escapeLike(req.query.q)}%`);
    conditions.push(`e.[الاسم] LIKE @q ESCAPE '\\'`);
  }
  if (req.query.formNo) {
    request.input('filterFormNo', sql.NVarChar(4000), `%${escapeLike(normalizeDigits(req.query.formNo))}%`);
    conditions.push(`r.[رقم_الاستمارة] LIKE @filterFormNo ESCAPE '\\'`);
  }
  if (req.query.grade) {
    request.input('grade', sql.NVarChar(30), String(req.query.grade));
    conditions.push('j.[الدرجة] = @grade');
  }
  if (status === 'active') conditions.push('ISNULL(es.IsArchived, 0) = 0');
  if (status === 'archived') conditions.push('es.IsArchived = 1');
  return conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
}

function employeeFromRow(row, qualifications = []) {
  return {
    id: row.id,
    rankNo: row.rankNo === null || row.rankNo === undefined ? null : Number(row.rankNo),
    name: row.name,
    state: row.state,
    birthDate: row.birthDate,
    grade: row.grade,
    hireDate: row.hireDate,
    lastPromotionDate: row.lastPromotionDate,
    formNo: row.formNo,
    fileNo: row.fileNo,
    notes: row.notes,
    source: row.source,
    archived: Boolean(row.archived),
    archiveReason: row.archiveReason || null,
    archiveDate: row.archiveDate || null,
    archivedBy: row.archivedBy || null,
    qualifications
  };
}

const EMPLOYEE_SELECT = `SELECT e.[معرف_الموظف] AS id,
  re.rankNo,
  e.[الاسم] AS name,
  e.[الولاية] AS state,
  CONVERT(varchar(10), e.[تاريخ_الميلاد], 23) AS birthDate,
  j.[الدرجة] AS grade,
  CONVERT(varchar(10), j.[تاريخ_التعيين], 23) AS hireDate,
  CONVERT(varchar(10), j.[تاريخ_آخر_ترقية], 23) AS lastPromotionDate,
  r.[رقم_الاستمارة] AS formNo,
  r.[رقم_الفهرست] AS fileNo,
  r.[ملاحظات_البيانات] AS notes,
  r.[المصدر] AS source,
  ISNULL(es.IsArchived, 0) AS archived,
  es.Reason AS archiveReason,
  CONVERT(varchar(10), es.ArchivedAt, 23) AS archiveDate,
  es.ArchivedBy AS archivedBy
  FROM dbo.Employees e
  LEFT JOIN dbo.Job_data j ON j.[معرف_الموظف] = e.[معرف_الموظف]
  LEFT JOIN dbo.Record r ON r.[معرف_الموظف] = e.[معرف_الموظف]
  LEFT JOIN dbo.Employee_Status es ON es.EmployeeId = e.[معرف_الموظف]
  LEFT JOIN RankedEmployees re ON re.id = e.[معرف_الموظف]`;

async function loadQualifications(employeeIds, executor = null, lock = false) {
  if (!employeeIds.length) return new Map();
  const request = executor ? new sql.Request(executor) : (await getPool()).request();
  const placeholders = employeeIds.map((id, index) => {
    request.input(`employee${index}`, sql.Int, id);
    return `@employee${index}`;
  });
  const rows = await request.query(`SELECT [معرف_الموظف] AS employeeId,
    [المؤهل_العلمي] AS degree, [التخصص] AS major
    FROM dbo.Qualifications ${lock ? 'WITH (UPDLOCK, HOLDLOCK)' : ''}
    WHERE [معرف_الموظف] IN (${placeholders.join(', ')})
    ORDER BY [معرف_الموظف], [معرف_المؤهل]`);
  const result = new Map(employeeIds.map(id => [id, []]));
  for (const row of rows.recordset) result.get(row.employeeId).push({ degree: row.degree, major: row.major });
  return result;
}

function canonicalQualifications(qualifications) {
  if (!Array.isArray(qualifications)) return qualifications;
  return (qualifications || [])
    .map(item => ({ degree: item.degree || null, major: normalizeText(item.major) }))
    .sort((left, right) => String(left.degree).localeCompare(String(right.degree), 'ar') ||
      String(left.major).localeCompare(String(right.major), 'ar'));
}

const EDITABLE_FIELDS = [
  ['name', 'الاسم'], ['formNo', 'رقم الاستمارة'], ['grade', 'الدرجة'], ['state', 'الولاية'],
  ['fileNo', 'رقم الفهرست'], ['birthDate', 'تاريخ الميلاد'], ['hireDate', 'تاريخ التعيين'],
  ['lastPromotionDate', 'تاريخ آخر ترقية'], ['notes', 'الملاحظات'], ['source', 'المصدر']
];

function editableValues(employee, qualifications) {
  const values = {};
  for (const [field] of EDITABLE_FIELDS) {
    const value = employee[field];
    values[field] = field === 'formNo' ? normalizeDigits(value || '') || null :
      field === 'grade' ? normalizeText(value) : normalizeText(value);
  }
  values.qualifications = canonicalQualifications(qualifications);
  return values;
}

function employeeEtag(employee, qualifications) {
  return crypto.createHash('sha256')
    .update(JSON.stringify(editableValues(employee, qualifications)), 'utf8')
    .digest('hex');
}

function normalizedEmployeeInput(body) {
  const input = body || {};
  return {
    name: normalizeText(input.name),
    formNo: normalizeDigits(input.formNo || '').trim() || null,
    grade: normalizeText(input.grade),
    state: normalizeText(input.state),
    fileNo: normalizeText(input.fileNo),
    birthDate: normalizeText(input.birthDate),
    hireDate: normalizeText(input.hireDate),
    lastPromotionDate: normalizeText(input.lastPromotionDate),
    notes: normalizeText(input.notes),
    source: normalizeText(input.source),
    qualifications: input.qualifications === undefined ? [] : input.qualifications
  };
}

function employeeRowAsInput(row, qualifications) {
  return {
    name: row.name, formNo: row.formNo, grade: row.grade, state: row.state,
    fileNo: row.fileNo, birthDate: row.birthDate, hireDate: row.hireDate,
    lastPromotionDate: row.lastPromotionDate, notes: row.notes, source: row.source,
    qualifications
  };
}

function changedFields(current, input) {
  const before = editableValues(employeeRowAsInput(current, current.qualifications), current.qualifications);
  const after = editableValues(input, input.qualifications);
  const changed = new Set();
  for (const [field] of EDITABLE_FIELDS) {
    if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) changed.add(field);
  }
  if (JSON.stringify(before.qualifications) !== JSON.stringify(after.qualifications)) changed.add('qualifications');
  return { changed, before, after };
}

async function nextId(executor, table, column) {
  const result = await new sql.Request(executor).query(
    `SELECT ISNULL(MAX(${column}), 0) + 1 AS nextId FROM ${table} WITH (UPDLOCK, HOLDLOCK)`
  );
  return result.recordset[0].nextId;
}

async function employeeRecord(executor, id, lock = false) {
  const result = await new sql.Request(executor)
    .input('id', sql.Int, id)
    .query(`WITH ${RANK_CTE}
      SELECT e.[معرف_الموظف] AS id, re.rankNo, e.[الاسم] AS name, e.[الولاية] AS state,
      CONVERT(varchar(10), e.[تاريخ_الميلاد], 23) AS birthDate, j.[الدرجة] AS grade,
      CONVERT(varchar(10), j.[تاريخ_التعيين], 23) AS hireDate,
      CONVERT(varchar(10), j.[تاريخ_آخر_ترقية], 23) AS lastPromotionDate,
      r.[رقم_الاستمارة] AS formNo, r.[رقم_الفهرست] AS fileNo,
      r.[ملاحظات_البيانات] AS notes, r.[المصدر] AS source, ISNULL(es.IsArchived, 0) AS archived,
      es.Reason AS archiveReason, CONVERT(varchar(10), es.ArchivedAt, 23) AS archiveDate,
      es.ArchivedBy AS archivedBy
      FROM dbo.Employees e ${lock ? 'WITH (UPDLOCK, HOLDLOCK)' : ''}
      LEFT JOIN dbo.Job_data j ${lock ? 'WITH (UPDLOCK, HOLDLOCK)' : ''} ON j.[معرف_الموظف] = e.[معرف_الموظف]
      LEFT JOIN dbo.Record r ${lock ? 'WITH (UPDLOCK, HOLDLOCK)' : ''} ON r.[معرف_الموظف] = e.[معرف_الموظف]
      LEFT JOIN dbo.Employee_Status es ${lock ? 'WITH (UPDLOCK, HOLDLOCK)' : ''} ON es.EmployeeId = e.[معرف_الموظف]
      LEFT JOIN RankedEmployees re ON re.id = e.[معرف_الموظف]
      WHERE e.[معرف_الموظف] = @id`);
  return result.recordset[0] || null;
}

async function employeeHistory(executor, id) {
  const result = await new sql.Request(executor).input('id', sql.Int, id).query(`SELECT Ts AS timestamp,
    Username AS username, Action AS action, Detail AS detail
    FROM dbo.App_Audit WHERE Category = 'employee' AND EmployeeId = @id
    ORDER BY Ts DESC, Id DESC`);
  return result.recordset.map(row => ({
    timestamp: new Date(row.timestamp).toISOString(),
    username: row.username,
    action: row.action,
    detail: row.detail
  }));
}

app.use('/api/manager', createDashboardRouter({
  auth, requireRole, asyncRoute, employeeRecord, loadQualifications, employeeFromRow,
  employeeHistory, writeAudit
}));

function warningMessages(employee, duplicateFormNo) {
  const warnings = [];
  if (employee.hireDate && employee.lastPromotionDate && employee.lastPromotionDate < employee.hireDate) {
    warnings.push('تاريخ آخر ترقية يسبق تاريخ التعيين');
  }
  if (duplicateFormNo) warnings.push('رقم الاستمارة مسجل لموظف آخر');
  return warnings;
}

async function validateInput(input, options = {}) {
  const grades = await getGrades();
  return validateEmployee(input, { ...options, grades });
}

app.get('/api/employees', ...hrOnly, asyncRoute(async (req, res) => {
  const page = parsePage(req.query.page, 1);
  const pageSize = parsePage(req.query.pageSize, 25, 100);
  const status = req.query.status === undefined ? 'active' : String(req.query.status);
  const sort = req.query.sort === undefined ? 'seniority' : String(req.query.sort);
  if (page === null || pageSize === null || (page - 1) * pageSize > 2147483647) {
    return res.status(400).json({ error: 'رقم الصفحة أو حجمها غير صحيح' });
  }
  if (!['active', 'archived', 'all'].includes(status)) return res.status(400).json({ error: 'قيمة الحالة غير صحيحة' });
  if (!Object.prototype.hasOwnProperty.call(SORTS, sort)) return res.status(400).json({ error: 'قيمة الترتيب غير صحيحة' });

  const pool = await getPool();
  const countRequest = pool.request();
  const where = filterRequest(req, countRequest, status);
  const count = await countRequest.query(`SELECT COUNT_BIG(*) AS total
    FROM dbo.Employees e
    LEFT JOIN dbo.Job_data j ON j.[معرف_الموظف] = e.[معرف_الموظف]
    LEFT JOIN dbo.Record r ON r.[معرف_الموظف] = e.[معرف_الموظف]
    LEFT JOIN dbo.Employee_Status es ON es.EmployeeId = e.[معرف_الموظف]
    ${where}`);
  const request = pool.request();
  const rowsWhere = filterRequest(req, request, status);
  const sortGrades = [...GRADES].reverse();
  const gradeCases = sortGrades.map((grade, index) => {
    request.input(`sortGrade${index}`, sql.NVarChar(30), grade);
    return `WHEN @sortGrade${index} THEN ${index}`;
  }).join(' ');
  request.input('offset', sql.Int, (page - 1) * pageSize)
    .input('pageSize', sql.Int, pageSize);
  const orderBy = SORTS[sort](gradeCases);
  const result = await request.query(`WITH ${RANK_CTE}
    ${EMPLOYEE_SELECT}
    ${rowsWhere}
    ORDER BY ${orderBy}
    OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY`);
  const qualificationMap = await loadQualifications(result.recordset.map(row => row.id));
  res.json({
    items: result.recordset.map(row => employeeFromRow(row, qualificationMap.get(row.id) || [])),
    total: Number(count.recordset[0].total),
    page,
    pageSize
  });
}));

app.get('/api/employees/:id', ...hrOnly, asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'معرف الموظف غير صحيح' });
  const pool = await getPool();
  const row = await employeeRecord(pool, id);
  if (!row) return res.status(404).json({ error: 'الموظف غير موجود' });
  const qualifications = (await loadQualifications([id])).get(id) || [];
  const employee = employeeFromRow(row, qualifications);
  employee.etag = employeeEtag(employee, qualifications);
  res.json(employee);
}));

app.get('/api/employees/:id/history', ...hrOnly, asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'معرف الموظف غير صحيح' });
  const pool = await getPool();
  res.json(await employeeHistory(pool, id));
}));

async function checkFormNoDuplicate(executor, formNo, excludeId = null) {
  const request = new sql.Request(executor).input('formNo', sql.NVarChar(20), formNo);
  const exclude = excludeId === null ? '' : ' AND [معرف_الموظف] <> @excludeId';
  if (excludeId !== null) request.input('excludeId', sql.Int, excludeId);
  const result = await request.query(`SELECT TOP (1) [معرف_الموظف] AS id FROM dbo.Record
    WHERE [رقم_الاستمارة] = @formNo${exclude}`);
  return result.recordset.length > 0;
}

async function insertEmployee(transaction, input, req) {
  const employeeId = await nextId(transaction, 'dbo.Employees', '[معرف_الموظف]');
  const jobId = await nextId(transaction, 'dbo.Job_data', '[معرف_البيانات_الوظيفية]');
  const recordId = await nextId(transaction, 'dbo.Record', '[معرف_السجل]');
  const qualificationBaseId = await nextId(transaction, 'dbo.Qualifications', '[معرف_المؤهل]');
  const request = new sql.Request(transaction);
  await request
    .input('employeeId', sql.Int, employeeId)
    .input('name', sql.NVarChar(100), input.name)
    .input('birthDate', sql.Date, input.birthDate ? new Date(`${input.birthDate}T00:00:00.000Z`) : null)
    .input('state', sql.NVarChar(50), input.state)
    .query(`INSERT INTO dbo.Employees ([معرف_الموظف], [الرقم], [الاسم], [تاريخ_الميلاد], [الولاية])
      VALUES (@employeeId, 0, @name, @birthDate, @state)`);

  await new sql.Request(transaction)
    .input('jobId', sql.Int, jobId).input('employeeId', sql.Int, employeeId)
    .input('grade', sql.NVarChar(30), input.grade)
    .input('hireDate', sql.Date, input.hireDate ? new Date(`${input.hireDate}T00:00:00.000Z`) : null)
    .input('lastPromotionDate', sql.Date, input.lastPromotionDate ? new Date(`${input.lastPromotionDate}T00:00:00.000Z`) : null)
    .query(`INSERT INTO dbo.Job_data ([معرف_البيانات_الوظيفية], [معرف_الموظف], [الدرجة], [تاريخ_التعيين], [تاريخ_آخر_ترقية])
      VALUES (@jobId, @employeeId, @grade, @hireDate, @lastPromotionDate)`);

  await new sql.Request(transaction)
    .input('recordId', sql.Int, recordId).input('employeeId', sql.Int, employeeId)
    .input('formNo', sql.NVarChar(20), input.formNo)
    .input('fileNo', sql.NVarChar(50), input.fileNo)
    .input('notes', sql.NVarChar(500), input.notes)
    .input('source', sql.NVarChar(300), input.source)
    .query(`INSERT INTO dbo.Record ([معرف_السجل], [معرف_الموظف], [رقم_الاستمارة], [رقم_الفهرست], [ملاحظات_البيانات], [المصدر])
      VALUES (@recordId, @employeeId, @formNo, @fileNo, @notes, @source)`);

  for (let index = 0; index < input.qualifications.length; index++) {
    const item = input.qualifications[index];
    await new sql.Request(transaction)
      .input('employeeId', sql.Int, employeeId)
      .input('qualificationId', sql.Int, qualificationBaseId + index)
      .input('degree', sql.NVarChar(30), item.degree)
      .input('major', sql.NVarChar(100), normalizeText(item.major))
      .query(`INSERT INTO dbo.Qualifications ([معرف_المؤهل], [معرف_الموظف], [المؤهل_العلمي], [التخصص])
        VALUES (@qualificationId, @employeeId, @degree, @major)`);
  }
  await writeAudit(req.user.username, 'employee', 'add', employeeId,
    JSON.stringify([{ field: 'name', old: null, new: input.name }, { field: 'formNo', old: null, new: input.formNo }]),
    transaction);
  return employeeId;
}

app.post('/api/employees', ...hrOnly, asyncRoute(async (req, res) => {
  const input = normalizedEmployeeInput(req.body);
  const validation = await validateInput(input, { today: todayUtc() });
  if (validation.error) return res.status(400).json({ error: validation.error });
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const duplicate = await checkFormNoDuplicate(transaction, input.formNo);
    const employeeId = await insertEmployee(transaction, input, req);
    await transaction.commit();
    const employee = employeeFromRow({ id: employeeId, rankNo: null, ...input, archived: false },
      input.qualifications.map(item => ({ degree: item.degree, major: normalizeText(item.major) })));
    res.status(201).json({ ...employee, warnings: warningMessages(input, duplicate) });
  } catch (error) {
    try { await transaction.rollback(); } catch (rollbackError) { reportError(rollbackError); }
    throw error;
  }
}));

app.put('/api/employees/:id', ...hrOnly, asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'معرف الموظف غير صحيح' });
  const input = normalizedEmployeeInput(req.body);
  if (typeof (req.body || {}).etag !== 'string' || !/^[a-f0-9]{64}$/.test(req.body.etag)) {
    return res.status(400).json({ error: 'نسخة البيانات غير صالحة، أعد تحميل الصفحة' });
  }
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const current = await employeeRecord(transaction, id, true);
    if (!current) {
      await transaction.rollback();
      return res.status(404).json({ error: 'الموظف غير موجود' });
    }
    const currentQualifications = (await loadQualifications([id], transaction, true)).get(id) || [];
    current.qualifications = currentQualifications;
    if (Boolean(current.archived)) {
      await transaction.rollback();
      return res.status(409).json({ error: 'الموظف مؤرشف، استرجعه أولاً' });
    }
    if (employeeEtag(current, currentQualifications) !== req.body.etag) {
      await transaction.rollback();
      return res.status(409).json({ error: 'تم تعديل بيانات هذا الموظف من مستخدم آخر، أعد تحميل الصفحة' });
    }
    const comparison = changedFields(current, input);
    const validation = await validateInput(input, {
      isUpdate: true, changedFields: comparison.changed, today: todayUtc()
    });
    if (validation.error) {
      await transaction.rollback();
      return res.status(400).json({ error: validation.error });
    }
    if (comparison.changed.size === 0) {
      await transaction.commit();
      return res.json({ unchanged: true });
    }

    const next = new sql.Request(transaction)
      .input('id', sql.Int, id)
      .input('name', sql.NVarChar(100), input.name)
      .input('state', sql.NVarChar(50), input.state)
      .input('birthDate', sql.Date, input.birthDate ? new Date(`${input.birthDate}T00:00:00.000Z`) : null)
      .input('grade', sql.NVarChar(30), input.grade)
      .input('hireDate', sql.Date, input.hireDate ? new Date(`${input.hireDate}T00:00:00.000Z`) : null)
      .input('lastPromotionDate', sql.Date, input.lastPromotionDate ? new Date(`${input.lastPromotionDate}T00:00:00.000Z`) : null)
      .input('formNo', sql.NVarChar(20), input.formNo)
      .input('fileNo', sql.NVarChar(50), input.fileNo)
      .input('notes', sql.NVarChar(500), input.notes)
      .input('source', sql.NVarChar(300), input.source);
    const employeeChanges = [];
    if (comparison.changed.has('name')) employeeChanges.push('[الاسم] = @name');
    if (comparison.changed.has('state')) employeeChanges.push('[الولاية] = @state');
    if (comparison.changed.has('birthDate')) employeeChanges.push('[تاريخ_الميلاد] = @birthDate');
    if (employeeChanges.length) {
      await next.query(`UPDATE dbo.Employees SET ${employeeChanges.join(', ')} WHERE [معرف_الموظف] = @id`);
    }
    const jobChanges = [];
    if (comparison.changed.has('grade')) jobChanges.push('[الدرجة] = @grade');
    if (comparison.changed.has('hireDate')) jobChanges.push('[تاريخ_التعيين] = @hireDate');
    if (comparison.changed.has('lastPromotionDate')) jobChanges.push('[تاريخ_آخر_ترقية] = @lastPromotionDate');
    if (jobChanges.length) {
      await next.query(`UPDATE dbo.Job_data SET ${jobChanges.join(', ')} WHERE [معرف_الموظف] = @id`);
    }
    const recordChanges = [];
    if (comparison.changed.has('formNo')) recordChanges.push('[رقم_الاستمارة] = @formNo');
    if (comparison.changed.has('fileNo')) recordChanges.push('[رقم_الفهرست] = @fileNo');
    if (comparison.changed.has('notes')) recordChanges.push('[ملاحظات_البيانات] = @notes');
    if (comparison.changed.has('source')) recordChanges.push('[المصدر] = @source');
    if (recordChanges.length) {
      await next.query(`UPDATE dbo.Record SET ${recordChanges.join(', ')} WHERE [معرف_الموظف] = @id`);
    }

    if (comparison.changed.has('qualifications')) {
      const qualificationBaseId = await nextId(transaction, 'dbo.Qualifications', '[معرف_المؤهل]');
      await new sql.Request(transaction).input('id', sql.Int, id)
        .query('DELETE FROM dbo.Qualifications WHERE [معرف_الموظف] = @id');
      for (let index = 0; index < input.qualifications.length; index++) {
        const qualification = input.qualifications[index];
        await new sql.Request(transaction)
          .input('employeeId', sql.Int, id).input('qualificationId', sql.Int, qualificationBaseId + index)
          .input('degree', sql.NVarChar(30), qualification.degree)
          .input('major', sql.NVarChar(100), normalizeText(qualification.major))
          .query(`INSERT INTO dbo.Qualifications ([معرف_المؤهل], [معرف_الموظف], [المؤهل_العلمي], [التخصص])
            VALUES (@qualificationId, @employeeId, @degree, @major)`);
      }
    }

    const auditChanges = [];
    for (const [field] of EDITABLE_FIELDS) {
      if (comparison.changed.has(field)) {
        auditChanges.push({ field, old: comparison.before[field], new: comparison.after[field] });
      }
    }
    if (comparison.changed.has('qualifications')) {
      auditChanges.push({
        field: 'qualifications',
        old: currentQualifications.map(item => `${item.degree}${item.major ? ` - ${item.major}` : ''}`).join('، '),
        new: input.qualifications.map(item => `${item.degree}${item.major ? ` - ${normalizeText(item.major)}` : ''}`).join('، ')
      });
    }
    await writeAudit(req.user.username, 'employee', 'edit', id, JSON.stringify(auditChanges), transaction);
    const duplicate = await checkFormNoDuplicate(transaction, input.formNo, id);
    await transaction.commit();
    res.json({
      ...employeeFromRow({ id, rankNo: null, ...input, archived: false },
        input.qualifications.map(item => ({ degree: item.degree, major: normalizeText(item.major) }))),
      warnings: warningMessages(input, duplicate)
    });
  } catch (error) {
    try { await transaction.rollback(); } catch (rollbackError) { reportError(rollbackError); }
    throw error;
  }
}));

app.post('/api/employees/:id/archive', ...hrOnly, asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'معرف الموظف غير صحيح' });
  const archive = validateArchiveInput(req.body, { today: todayUtc() });
  if (archive.error) return res.status(400).json({ error: archive.error });
  const { date, storedReason } = archive;
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const current = await employeeRecord(transaction, id, true);
    if (!current) {
      await transaction.rollback();
      return res.status(404).json({ error: 'الموظف غير موجود' });
    }
    if (Boolean(current.archived)) {
      await transaction.rollback();
      return res.status(409).json({ error: 'الموظف مؤرشف مسبقاً' });
    }
    const request = new sql.Request(transaction)
      .input('id', sql.Int, id).input('reason', sql.NVarChar(100), storedReason)
      .input('date', sql.DateTime2, new Date(`${date}T00:00:00.000Z`))
      .input('username', sql.NVarChar(50), req.user.username);
    await request.query(`IF EXISTS (SELECT 1 FROM dbo.Employee_Status WITH (UPDLOCK, HOLDLOCK) WHERE EmployeeId = @id)
      UPDATE dbo.Employee_Status SET IsArchived = 1, Reason = @reason, ArchivedAt = @date, ArchivedBy = @username
        WHERE EmployeeId = @id;
      ELSE INSERT INTO dbo.Employee_Status (EmployeeId, IsArchived, Reason, ArchivedAt, ArchivedBy)
        VALUES (@id, 1, @reason, @date, @username)`);
    await writeAudit(req.user.username, 'employee', 'archive', id,
      JSON.stringify({ reason: storedReason, date }), transaction);
    await transaction.commit();
    res.json({ archived: true, archiveReason: storedReason, archiveDate: date, archivedBy: req.user.username });
  } catch (error) {
    try { await transaction.rollback(); } catch (rollbackError) { reportError(rollbackError); }
    throw error;
  }
}));

app.post('/api/employees/:id/restore', ...hrOnly, asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'معرف الموظف غير صحيح' });
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const current = await employeeRecord(transaction, id, true);
    if (!current) {
      await transaction.rollback();
      return res.status(404).json({ error: 'الموظف غير موجود' });
    }
    if (!Boolean(current.archived)) {
      await transaction.rollback();
      return res.status(409).json({ error: 'الموظف نشط بالفعل' });
    }
    await new sql.Request(transaction).input('id', sql.Int, id).query(`UPDATE dbo.Employee_Status
      SET IsArchived = 0, Reason = NULL, ArchivedAt = NULL, ArchivedBy = NULL WHERE EmployeeId = @id`);
    await writeAudit(req.user.username, 'employee', 'restore', id, JSON.stringify({ restored: true }), transaction);
    await transaction.commit();
    res.json({ archived: false });
  } catch (error) {
    try { await transaction.rollback(); } catch (rollbackError) { reportError(rollbackError); }
    throw error;
  }
}));

const supervisorOnly = [auth, requireRole('supervisor')];

function accountId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function loadHrAccount(transaction, id, allowManager = false) {
  const result = await new sql.Request(transaction).input('id', sql.Int, id).query(`SELECT Id, Username, Role
    FROM dbo.App_Users WITH (UPDLOCK, HOLDLOCK) WHERE Id = @id`);
  const user = result.recordset[0];
  if (!user) return { status: 404, error: 'الحساب غير موجود' };
  if (user.Role !== 'hr' && !(allowManager && user.Role === 'hr_manager')) {
    return { status: 403, error: 'لا يمكن تنفيذ هذا الإجراء على هذا الحساب' };
  }
  return { user };
}

function isDuplicateUsername(error) {
  return error && (error.number === 2601 || error.number === 2627);
}

app.get('/api/admin/users', ...supervisorOnly, asyncRoute(async (_req, res) => {
  const pool = await getPool();
  const result = await pool.request().query(`SELECT u.Id AS id, u.Username AS username,
    u.DisplayName AS displayName, u.Role AS role, u.IsActive AS isActive,
    u.MustChangePassword AS mustChangePassword, u.CreatedAt AS createdAt,
    (SELECT MAX(a.Ts) FROM dbo.App_Audit a
      WHERE a.Category = 'account' AND a.Action = 'login' AND a.Username = u.Username) AS lastLogin
    FROM dbo.App_Users u ORDER BY u.Username ASC`);
  res.json(result.recordset.map(row => ({
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    role: row.role,
    isActive: Boolean(row.isActive),
    mustChangePassword: Boolean(row.mustChangePassword),
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
    lastLogin: row.lastLogin ? new Date(row.lastLogin).toISOString() : null
  })));
}));

app.post('/api/admin/users', ...supervisorOnly, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const username = normalizeUsername(body.username);
  if (!username) {
    return res.status(400).json({ error: 'اسم المستخدم يجب أن يكون من 3 إلى 50 حرفاً إنجليزياً أو رقماً أو . _ -' });
  }
  const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
  const nameError = validatePersonName(displayName, 'الاسم الظاهر');
  if (nameError) return res.status(400).json({ error: nameError });
  const role = body.role === undefined ? 'hr' : body.role;
  if (role === 'hr_manager') {
    return res.status(403).json({ error: 'لا يمكن للمشرف إنشاء حساب مدير موارد بشرية' });
  }
  if (role !== 'hr') {
    return res.status(400).json({ error: 'الدور الوحيد المتاح للإنشاء هو موارد بشرية' });
  }

  const temporaryPassword = generateTemporaryPassword();
  const { salt, hash } = hashPassword(temporaryPassword);
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const duplicate = await new sql.Request(transaction)
      .input('username', sql.NVarChar(50), username)
      .query(`SELECT TOP (1) Id FROM dbo.App_Users WITH (UPDLOCK, HOLDLOCK)
        WHERE LOWER(Username) = @username`);
    if (duplicate.recordset.length) {
      await transaction.rollback();
      return res.status(409).json({ error: 'اسم المستخدم مستخدم بالفعل' });
    }
    const inserted = await new sql.Request(transaction)
      .input('username', sql.NVarChar(50), username)
      .input('displayName', sql.NVarChar(100), displayName)
      .input('role', sql.NVarChar(10), role)
      .input('salt', sql.NVarChar(64), salt)
      .input('hash', sql.NVarChar(256), hash)
      .query(`INSERT INTO dbo.App_Users
        (Username, DisplayName, Role, PasswordSalt, PasswordHash, IsActive, MustChangePassword)
        OUTPUT INSERTED.Id AS id
        VALUES (@username, @displayName, @role, @salt, @hash, 1, 1)`);
    await writeAudit(req.user.username, 'account', 'account_create', null, username, transaction);
    await transaction.commit();
    res.status(201).json({
      user: { id: inserted.recordset[0].id, username, displayName, role, isActive: true, mustChangePassword: true },
      temporaryPassword
    });
  } catch (error) {
    try { await transaction.rollback(); } catch (rollbackError) { reportError(rollbackError); }
    if (isDuplicateUsername(error)) return res.status(409).json({ error: 'اسم المستخدم مستخدم بالفعل' });
    throw error;
  }
}));

app.post('/api/admin/users/:id/reset-password', ...supervisorOnly, asyncRoute(async (req, res) => {
  const id = accountId(req.params.id);
  if (!id) return res.status(400).json({ error: 'معرف الحساب غير صحيح' });
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const target = await loadHrAccount(transaction, id, true);
    if (target.error) {
      await transaction.rollback();
      return res.status(target.status).json({ error: target.error });
    }
    const temporaryPassword = generateTemporaryPassword();
    const { salt, hash } = hashPassword(temporaryPassword);
    await new sql.Request(transaction)
      .input('id', sql.Int, id)
      .input('salt', sql.NVarChar(64), salt)
      .input('hash', sql.NVarChar(256), hash)
      .query(`UPDATE dbo.App_Users SET PasswordSalt = @salt, PasswordHash = @hash, MustChangePassword = 1
        WHERE Id = @id`);
    await writeAudit(req.user.username, 'account', 'password_reset', null, target.user.Username, transaction);
    await transaction.commit();
    revokeUserSessions(id);
    res.json({ username: target.user.Username, temporaryPassword });
  } catch (error) {
    try { await transaction.rollback(); } catch (rollbackError) { reportError(rollbackError); }
    throw error;
  }
}));

async function setHrAccountActive(req, res, id, isActive) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const target = await loadHrAccount(transaction, id);
    if (target.error) {
      await transaction.rollback();
      return res.status(target.status).json({ error: target.error });
    }
    await new sql.Request(transaction).input('id', sql.Int, id).input('isActive', sql.Bit, isActive)
      .query('UPDATE dbo.App_Users SET IsActive = @isActive WHERE Id = @id');
    await writeAudit(req.user.username, 'account', isActive ? 'account_activate' : 'account_deactivate',
      null, target.user.Username, transaction);
    await transaction.commit();
    if (!isActive) revokeUserSessions(id);
    res.json({ id, username: target.user.Username, isActive });
  } catch (error) {
    try { await transaction.rollback(); } catch (rollbackError) { reportError(rollbackError); }
    throw error;
  }
}

app.post('/api/admin/users/:id/deactivate', ...supervisorOnly, asyncRoute(async (req, res) => {
  const id = accountId(req.params.id);
  if (!id) return res.status(400).json({ error: 'معرف الحساب غير صحيح' });
  await setHrAccountActive(req, res, id, false);
}));

app.post('/api/admin/users/:id/activate', ...supervisorOnly, asyncRoute(async (req, res) => {
  const id = accountId(req.params.id);
  if (!id) return res.status(400).json({ error: 'معرف الحساب غير صحيح' });
  await setHrAccountActive(req, res, id, true);
}));

app.get('/api/admin/audit', ...supervisorOnly, asyncRoute(async (req, res) => {
  const page = parsePage(req.query.page, 1);
  const pageSize = 50;
  if (page === null || (page - 1) * pageSize > 2147483647) {
    return res.status(400).json({ error: 'رقم الصفحة غير صحيح' });
  }
  const conditions = ["Category = 'account'"];
  const countRequest = (await getPool()).request();
  const rowsRequest = (await getPool()).request();
  if (req.query.username) {
    const value = `%${escapeLike(req.query.username)}%`;
    countRequest.input('username', sql.NVarChar(50), value);
    rowsRequest.input('username', sql.NVarChar(50), value);
    conditions.push(`Username LIKE @username ESCAPE '\\'`);
  }
  if (req.query.action) {
    countRequest.input('action', sql.NVarChar(50), String(req.query.action));
    rowsRequest.input('action', sql.NVarChar(50), String(req.query.action));
    conditions.push('Action = @action');
  }
  const where = `WHERE ${conditions.join(' AND ')}`;
  const count = await countRequest.query(`SELECT COUNT_BIG(*) AS total FROM dbo.App_Audit ${where}`);
  rowsRequest.input('offset', sql.Int, (page - 1) * pageSize).input('pageSize', sql.Int, pageSize);
  const rows = await rowsRequest.query(`SELECT Id AS id, Ts AS timestamp, Username AS username,
    Action AS action, Detail AS detail FROM dbo.App_Audit ${where}
    ORDER BY Ts DESC, Id DESC OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY`);
  res.json({
    items: rows.recordset.map(row => ({
      id: row.id,
      timestamp: new Date(row.timestamp).toISOString(),
      username: row.username,
      action: row.action,
      detail: row.detail
    })),
    total: Number(count.recordset[0].total),
    page,
    pageSize
  });
}));

app.get('/api/admin/backup/settings', ...supervisorOnly, asyncRoute(async (_req, res) => {
  res.json(await getBackupSettings());
}));

app.put('/api/admin/backup/settings', ...supervisorOnly, asyncRoute(async (req, res) => {
  const validation = validateBackupSettings(req.body);
  if (validation.error) return res.status(400).json({ error: validation.error });
  const settings = await saveBackupSettings(validation.settings, req.user.username);
  res.json(settings);
}));

app.post('/api/admin/backup/run', ...supervisorOnly, asyncRoute(async (req, res) => {
  try {
    res.json(await runBackup('manual', req.user.username));
  } catch (error) {
    if (error.code === 'BACKUP_RUNNING') {
      return res.status(409).json({ error: 'هناك نسخة قيد التنفيذ' });
    }
    return res.status(500).json({ error: `فشل النسخ الاحتياطي: ${safeErrorMessage(error)}` });
  }
}));

app.get('/api/admin/backup/history', ...supervisorOnly, asyncRoute(async (_req, res) => {
  res.json(await getBackupHistory());
}));

app.use(express.static(path.join(__dirname, '..', 'Frontend')));
app.get('/dashboard.html', (_req, res) => res.redirect('/manager.html'));
app.get('/', (_req, res) => res.redirect('/login.html'));
app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError && error.status === 400) {
    return res.status(400).json({ error: 'صيغة البيانات المرسلة غير صحيحة' });
  }
  reportError(error);
  res.status(500).json({ error: 'حدث خطأ أثناء تنفيذ الطلب. يرجى المحاولة لاحقاً' });
});

process.on('unhandledRejection', reason => {
  const message = `رفض Promise غير معالج: ${safeErrorMessage(reason)}`;
  console.error(message);
  logError(message);
});
process.on('uncaughtException', error => {
  const message = `استثناء غير معالج: ${safeErrorMessage(error)}`;
  console.error(message);
  logError(message);
  process.exitCode = 1;
  process.exit();
});

function start() {
  validateConfig();
  const server = app.listen(config.port, config.host, () => {
    console.log(`يستمع الخادم على ${config.host}:${config.port}`);
  });
  server.on('error', error => {
    const message = `تعذر تشغيل الخادم على العنوان المحدد: ${safeErrorMessage(error)}`;
    console.error(message);
    logError(message);
  });
  getPool().then(() => {
    startScheduler().catch(error => {
      const message = `تعذر بدء جدولة النسخ الاحتياطي: ${safeErrorMessage(error)}`;
      console.error(message);
      logError(message);
    });
  }).catch(error => {
    const message = `تعذر الاتصال بقاعدة البيانات. تحقق من متغيرات الاتصال في .env. التفاصيل: ${safeErrorMessage(error)}`;
    console.error(message);
    logError(message);
    server.close(() => process.exitCode = 1);
  });
  return server;
}

module.exports = { app, start };
if (require.main === module) {
  try {
    start();
  } catch (error) {
    console.error(error.message);
    logError(error.message);
    process.exitCode = 1;
  }
}
