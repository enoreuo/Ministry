const express = require('express');
const path = require('path');
const { sql, config, getPool, safeErrorMessage, validateConfig } = require('./database');
const { authenticateUser, auth, requireRole, createSession } = require('./auth');
const { GRADES, getGrades } = require('./grades');

const app = express();
app.use(express.json({ limit: '1mb' }));

function reportError(error) {
  console.error('خطأ في قاعدة البيانات أو الخادم:', safeErrorMessage(error));
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(error => {
    reportError(error);
    if (!res.headersSent) res.status(500).json({ error: 'حدث خطأ أثناء تنفيذ الطلب. يرجى المحاولة لاحقاً' });
  });
}

async function writeAudit(username, category, action, employeeId = null, detail = null) {
  const pool = await getPool();
  await pool.request()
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
  const user = username.length <= 50 ? await authenticateUser(username, password) : null;
  if (!user) {
    await new Promise(resolve => setTimeout(resolve, 600));
    await writeAudit(username, 'account', 'login_failed');
    return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
  }
  const token = createSession(user, config.sessionHours);
  await writeAudit(user.username, 'account', 'login');
  res.json({ token, role: user.role, displayName: user.displayName });
}));

const hrOnly = [auth, requireRole('hr')];

app.get('/api/grades', ...hrOnly, asyncRoute(async (_req, res) => {
  res.json(await getGrades());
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

function filterRequest(req, request) {
  const conditions = [];
  if (req.query.q) {
    request.input('q', sql.NVarChar(4000), `%${escapeLike(req.query.q)}%`);
    conditions.push(`e.[الاسم] LIKE @q ESCAPE '\\'`);
  }
  if (req.query.formNo) {
    request.input('formNo', sql.NVarChar(4000), `%${escapeLike(req.query.formNo)}%`);
    conditions.push(`r.[رقم_الاستمارة] LIKE @formNo ESCAPE '\\'`);
  }
  if (req.query.grade) {
    request.input('grade', sql.NVarChar(30), String(req.query.grade));
    conditions.push('j.[الدرجة] = @grade');
  }
  return conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
}

function employeeFromRow(row, qualifications = []) {
  return {
    id: row.id,
    rankNo: row.rankNo,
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
    qualifications
  };
}

const EMPLOYEE_SELECT = `SELECT e.[معرف_الموظف] AS id,
  e.[الرقم] AS rankNo,
  e.[الاسم] AS name,
  e.[الولاية] AS state,
  CONVERT(varchar(10), e.[تاريخ_الميلاد], 23) AS birthDate,
  j.[الدرجة] AS grade,
  CONVERT(varchar(10), j.[تاريخ_التعيين], 23) AS hireDate,
  CONVERT(varchar(10), j.[تاريخ_آخر_ترقية], 23) AS lastPromotionDate,
  r.[رقم_الاستمارة] AS formNo,
  r.[رقم_الفهرست] AS fileNo,
  r.[ملاحظات_البيانات] AS notes,
  r.[المصدر] AS source
  FROM dbo.Employees e
  LEFT JOIN dbo.Job_data j ON j.[معرف_الموظف] = e.[معرف_الموظف]
  LEFT JOIN dbo.Record r ON r.[معرف_الموظف] = e.[معرف_الموظف]`;

async function loadQualifications(employeeIds) {
  if (!employeeIds.length) return new Map();
  const pool = await getPool();
  const request = pool.request();
  const placeholders = employeeIds.map((id, index) => {
    request.input(`employee${index}`, sql.Int, id);
    return `@employee${index}`;
  });
  const rows = await request.query(`SELECT [معرف_الموظف] AS employeeId,
    [المؤهل_العلمي] AS degree, [التخصص] AS major
    FROM dbo.Qualifications WHERE [معرف_الموظف] IN (${placeholders.join(', ')})
    ORDER BY [معرف_المؤهل]`);
  const result = new Map(employeeIds.map(id => [id, []]));
  for (const row of rows.recordset) result.get(row.employeeId).push({ degree: row.degree, major: row.major });
  return result;
}

app.get('/api/employees', ...hrOnly, asyncRoute(async (req, res) => {
  const page = parsePage(req.query.page, 1);
  const pageSize = parsePage(req.query.pageSize, 25, 100);
  if (page === null || pageSize === null || (page - 1) * pageSize > 2147483647) {
    return res.status(400).json({ error: 'رقم الصفحة أو حجمها غير صحيح' });
  }
  const pool = await getPool();
  const countRequest = pool.request();
  const where = filterRequest(req, countRequest);
  const count = await countRequest.query(`SELECT COUNT_BIG(*) AS total
    FROM dbo.Employees e
    LEFT JOIN dbo.Job_data j ON j.[معرف_الموظف] = e.[معرف_الموظف]
    LEFT JOIN dbo.Record r ON r.[معرف_الموظف] = e.[معرف_الموظف]
    ${where}`);
  const request = pool.request();
  const rowsWhere = filterRequest(req, request);
  const sortGrades = [...GRADES].reverse();
  const cases = sortGrades.map((grade, index) => {
    request.input(`sortGrade${index}`, sql.NVarChar(30), grade);
    return `WHEN @sortGrade${index} THEN ${index}`;
  }).join(' ');
  request.input('offset', sql.Int, (page - 1) * pageSize)
    .input('pageSize', sql.Int, pageSize);
  // ترتيب الأسبقيات يأتي من القاعدة؛ ترتيب الدرجة مشتق من قائمة grades.js.
  const result = await request.query(`${EMPLOYEE_SELECT}
    ${rowsWhere}
    ORDER BY CASE j.[الدرجة] ${cases} ELSE 999 END,
      e.[الرقم] ASC, e.[معرف_الموظف] ASC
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
  const result = await pool.request().input('id', sql.Int, id).query(`${EMPLOYEE_SELECT}
    WHERE e.[معرف_الموظف] = @id`);
  if (!result.recordset.length) return res.status(404).json({ error: 'الموظف غير موجود' });
  const qualifications = await loadQualifications([id]);
  res.json(employeeFromRow(result.recordset[0], qualifications.get(id) || []));
}));

const DEGREE_TYPES = ['بكالوريوس', 'دبلوم عالي', 'ماجستير', 'دكتوراه'];
const DATE_FIELDS = [
  ['birthDate', 'تاريخ الميلاد'],
  ['hireDate', 'تاريخ التعيين'],
  ['lastPromotionDate', 'تاريخ آخر ترقية']
];
const STRING_LIMITS = [
  ['name', 'الاسم', 100, true],
  ['state', 'الولاية', 50],
  ['formNo', 'رقم الاستمارة', 20, true],
  ['fileNo', 'رقم الفهرست', 50],
  ['notes', 'الملاحظات', 500],
  ['source', 'المصدر', 300]
];

function optionalText(value, label, maxLength, required = false) {
  if (value === undefined || value === null || value === '') return required ? `${label} مطلوب` : null;
  if (typeof value !== 'string') return `${label} يجب أن يكون نصاً`;
  if (!value.trim()) return required ? `${label} مطلوب` : null;
  if (value.length > maxLength) return `${label} يجب ألا يتجاوز ${maxLength} حرفاً`;
  return null;
}

function validDate(value, label, maxYear) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return `${label}: يجب إدخال التاريخ بصيغة YYYY-MM-DD`;
  }
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    return `${label}: التاريخ غير صحيح`;
  }
  if (year < 1940 || year > maxYear) return `${label}: يجب أن تكون السنة بين 1940 و${maxYear}`;
  return null;
}

function dbText(value) {
  return value === undefined || value === null || value === '' ? null : String(value).trim();
}

function dbDate(value) {
  const date = dbText(value);
  return date ? new Date(`${date}T00:00:00.000Z`) : null;
}

async function nextId(request, table, column) {
  const result = await request.query(`SELECT ISNULL(MAX(${column}), 0) + 1 AS nextId FROM ${table} WITH (UPDLOCK, HOLDLOCK)`);
  return result.recordset[0].nextId;
}

app.post('/api/employees', ...hrOnly, asyncRoute(async (req, res) => {
  const employee = req.body || {};
  for (const [field, label, limit, required] of STRING_LIMITS) {
    const error = optionalText(employee[field], label, limit, required);
    if (error) return res.status(400).json({ error });
  }
  if (typeof employee.grade !== 'string' || !employee.grade.trim()) {
    return res.status(400).json({ error: 'الدرجة مطلوبة' });
  }
  const grade = employee.grade.trim();
  if (grade.length > 30) return res.status(400).json({ error: 'الدرجة يجب ألا تتجاوز 30 حرفاً' });
  const grades = await getGrades();
  if (!grades.includes(grade)) return res.status(400).json({ error: 'الدرجة غير صحيحة' });

  const maxYear = new Date().getFullYear() + 1;
  for (const [field, label] of DATE_FIELDS) {
    const error = validDate(employee[field], label, maxYear);
    if (error) return res.status(400).json({ error });
  }
  const qualifications = employee.qualifications === undefined ? [] : employee.qualifications;
  if (!Array.isArray(qualifications)) return res.status(400).json({ error: 'المؤهلات يجب أن تكون قائمة' });
  for (const [index, qualification] of qualifications.entries()) {
    if (!qualification || typeof qualification !== 'object' || Array.isArray(qualification)) {
      return res.status(400).json({ error: `بيانات المؤهل رقم ${index + 1} غير صحيحة` });
    }
    if (!DEGREE_TYPES.includes(qualification.degree)) {
      return res.status(400).json({ error: `نوع المؤهل رقم ${index + 1} غير صحيح` });
    }
    const majorError = optionalText(qualification.major, `تخصص المؤهل رقم ${index + 1}`, 100);
    if (majorError) return res.status(400).json({ error: majorError });
  }

  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const request = new sql.Request(transaction);
    const employeeId = await nextId(request, 'dbo.Employees', '[معرف_الموظف]');
    const jobId = await nextId(request, 'dbo.Job_data', '[معرف_البيانات_الوظيفية]');
    const recordId = await nextId(request, 'dbo.Record', '[معرف_السجل]');
    const qualificationBaseId = await nextId(request, 'dbo.Qualifications', '[معرف_المؤهل]');

    const rankResult = await request
      .input('rankGrade', sql.NVarChar(30), grade)
      .query(`SELECT ISNULL(MAX(e.[الرقم]), 0) + 1 AS nextRank
        FROM dbo.Employees e WITH (UPDLOCK, HOLDLOCK)
        INNER JOIN dbo.Job_data j WITH (UPDLOCK, HOLDLOCK)
          ON j.[معرف_الموظف] = e.[معرف_الموظف]
        WHERE j.[الدرجة] = @rankGrade`);
    const rankNo = rankResult.recordset[0].nextRank;
    const duplicateResult = await request
      .input('duplicateFormNo', sql.NVarChar(20), dbText(employee.formNo))
      .query(`SELECT TOP (1) [معرف_الموظف] AS id FROM dbo.Record WITH (UPDLOCK, HOLDLOCK)
        WHERE [رقم_الاستمارة] = @duplicateFormNo`);
    const duplicateFormNo = duplicateResult.recordset.length > 0;

    await request
      .input('employeeId', sql.Int, employeeId)
      .input('rankNo', sql.Int, rankNo)
      .input('name', sql.NVarChar(100), dbText(employee.name))
      .input('birthDate', sql.Date, dbDate(employee.birthDate))
      .input('state', sql.NVarChar(50), dbText(employee.state))
      .query(`INSERT INTO dbo.Employees ([معرف_الموظف], [الرقم], [الاسم], [تاريخ_الميلاد], [الولاية])
        VALUES (@employeeId, @rankNo, @name, @birthDate, @state)`);

    await request
      .input('jobId', sql.Int, jobId)
      .input('grade', sql.NVarChar(30), grade)
      .input('hireDate', sql.Date, dbDate(employee.hireDate))
      .input('lastPromotionDate', sql.Date, dbDate(employee.lastPromotionDate))
      .query(`INSERT INTO dbo.Job_data ([معرف_البيانات_الوظيفية], [معرف_الموظف], [الدرجة], [تاريخ_التعيين], [تاريخ_آخر_ترقية])
        VALUES (@jobId, @employeeId, @grade, @hireDate, @lastPromotionDate)`);

    await request
      .input('recordId', sql.Int, recordId)
      .input('formNo', sql.NVarChar(20), dbText(employee.formNo))
      .input('fileNo', sql.NVarChar(50), dbText(employee.fileNo))
      .input('notes', sql.NVarChar(500), dbText(employee.notes))
      .input('source', sql.NVarChar(300), dbText(employee.source))
      .query(`INSERT INTO dbo.Record ([معرف_السجل], [معرف_الموظف], [رقم_الاستمارة], [رقم_الفهرست], [ملاحظات_البيانات], [المصدر])
        VALUES (@recordId, @employeeId, @formNo, @fileNo, @notes, @source)`);

    for (let index = 0; index < qualifications.length; index++) {
      const qualification = qualifications[index];
      await new sql.Request(transaction)
        .input('employeeId', sql.Int, employeeId)
        .input(`qualificationId${index}`, sql.Int, qualificationBaseId + index)
        .input(`degree${index}`, sql.NVarChar(30), qualification.degree)
        .input(`major${index}`, sql.NVarChar(100), dbText(qualification.major))
        .query(`INSERT INTO dbo.Qualifications ([معرف_المؤهل], [معرف_الموظف], [المؤهل_العلمي], [التخصص])
          VALUES (@qualificationId${index}, @employeeId, @degree${index}, @major${index})`);
    }

    const auditDetail = `الاسم: ${dbText(employee.name)}، رقم الاستمارة: ${dbText(employee.formNo)}`;
    await request
      .input('auditUsername', sql.NVarChar(50), req.user.username)
      .input('auditCategory', sql.NVarChar(10), 'employee')
      .input('auditAction', sql.NVarChar(50), 'add')
      .input('auditDetail', sql.NVarChar(sql.MAX), auditDetail)
      .query(`INSERT INTO dbo.App_Audit (Username, Category, Action, EmployeeId, Detail)
        VALUES (@auditUsername, @auditCategory, @auditAction, @employeeId, @auditDetail)`);
    await transaction.commit();

    const result = employeeFromRow({
      id: employeeId,
      rankNo,
      name: dbText(employee.name),
      state: dbText(employee.state),
      birthDate: dbText(employee.birthDate),
      grade,
      hireDate: dbText(employee.hireDate),
      lastPromotionDate: dbText(employee.lastPromotionDate),
      formNo: dbText(employee.formNo),
      fileNo: dbText(employee.fileNo),
      notes: dbText(employee.notes),
      source: dbText(employee.source)
    }, qualifications.map(item => ({ degree: item.degree, major: dbText(item.major) })));
    if (duplicateFormNo) result.warning = 'تنبيه: رقم الاستمارة مسجل لموظف آخر، وتم حفظ الموظف.';
    res.status(201).json(result);
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      reportError(rollbackError);
    }
    throw error;
  }
}));

app.use(express.static(path.join(__dirname, '..', 'Frontend')));
app.get('/', (_req, res) => res.redirect('/login.html'));
app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError && error.status === 400) {
    return res.status(400).json({ error: 'صيغة البيانات المرسلة غير صحيحة' });
  }
  reportError(error);
  res.status(500).json({ error: 'حدث خطأ أثناء تنفيذ الطلب. يرجى المحاولة لاحقاً' });
});

function start() {
  validateConfig();
  const server = app.listen(config.port, config.host, () => {
    console.log(`يستمع الخادم على ${config.host}:${config.port}`);
  });
  server.on('error', error => {
    console.error(`تعذر تشغيل الخادم على العنوان المحدد: ${error.message}`);
  });
  getPool().catch(error => {
    console.error(`تعذر الاتصال بقاعدة البيانات. تحقق من متغيرات الاتصال في .env. التفاصيل: ${safeErrorMessage(error)}`);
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
    process.exitCode = 1;
  }
}
