const express = require('express');
const { sql, getPool } = require('./database');
const { GRADES } = require('./grades');
const { normalizeDigits } = require('./validation');
const { RANK_CTE } = require('./seniority');
const { highestDegree, toCsv } = require('./dashboard-logic');

const DEGREE_ORDER = ['بكالوريوس', 'دبلوم عالي', 'ماجستير', 'دكتوراه'];
const EXPORT_SECTIONS = new Set([
  'activeEmployees', 'archivedThisYear', 'archivedTotal', 'byGrade', 'byQualification',
  'byQualificationAndGrade', 'byState', 'hiresPerYear', 'archiveReasons'
]);

function escapeLike(value) {
  return String(value).replace(/[\\%_\[]/g, '\\$&');
}

function countBy(rows, key) {
  const counts = new Map();
  for (const row of rows) {
    const label = key(row) || 'غير محدد';
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return counts;
}

function gradeSort(a, b) {
  const left = GRADES.indexOf(a);
  const right = GRADES.indexOf(b);
  if (left !== -1 || right !== -1) return (left === -1 ? GRADES.length : left) -
    (right === -1 ? GRADES.length : right);
  return String(a).localeCompare(String(b), 'ar');
}

function createDashboardRouter(dependencies) {
  const {
    auth, requireRole, asyncRoute, employeeRecord, loadQualifications, employeeFromRow,
    employeeHistory, writeAudit
  } = dependencies;
  const router = express.Router();
  router.use(auth, requireRole('hr_manager'));

  async function chartData() {
    const pool = await getPool();
    const activeQuery = await pool.request().query(`SELECT e.[معرف_الموظف] AS id,
      j.[الدرجة] AS grade, e.[الولاية] AS state,
      YEAR(j.[تاريخ_التعيين]) AS hireYear
      FROM dbo.Employees e
      LEFT JOIN dbo.Job_data j ON j.[معرف_الموظف] = e.[معرف_الموظف]
      LEFT JOIN dbo.Employee_Status es ON es.EmployeeId = e.[معرف_الموظف]
      WHERE ISNULL(es.IsArchived, 0) = 0`);
    const qualificationQuery = await pool.request().query(`SELECT q.[معرف_الموظف] AS employeeId,
      q.[المؤهل_العلمي] AS degree
      FROM dbo.Qualifications q
      INNER JOIN dbo.Employees e ON e.[معرف_الموظف] = q.[معرف_الموظف]
      LEFT JOIN dbo.Employee_Status es ON es.EmployeeId = e.[معرف_الموظف]
      WHERE ISNULL(es.IsArchived, 0) = 0`);
    const archiveQuery = await pool.request().query(`SELECT es.Reason AS reason
      FROM dbo.Employee_Status es WHERE es.IsArchived = 1`);
    const active = activeQuery.recordset;
    const qualifications = new Map(active.map(row => [row.id, []]));
    for (const row of qualificationQuery.recordset) {
      if (qualifications.has(row.employeeId)) qualifications.get(row.employeeId).push(row.degree);
    }

    const byGrade = [...countBy(active, row => row.grade)]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => gradeSort(a.label, b.label));
    const qualificationCounts = new Map(DEGREE_ORDER.map(degree => [degree, 0]));
    qualificationCounts.set('بدون مؤهل مسجل', 0);
    const qualificationGradeCounts = new Map();
    for (const employee of active) {
      const highest = highestDegree(qualifications.get(employee.id) || []) || 'بدون مؤهل مسجل';
      qualificationCounts.set(highest, qualificationCounts.get(highest) + 1);
      const key = `${employee.grade || 'غير محدد'}\u0000${highest}`;
      qualificationGradeCounts.set(key, (qualificationGradeCounts.get(key) || 0) + 1);
    }
    const byQualification = [...qualificationCounts].map(([label, count]) => ({ label, count }));
    const byQualificationAndGrade = [...qualificationGradeCounts].map(([key, count]) => {
      const [grade, qualification] = key.split('\u0000');
      return { grade, qualification, count };
    }).sort((a, b) => gradeSort(a.grade, b.grade) ||
      DEGREE_ORDER.indexOf(a.qualification) - DEGREE_ORDER.indexOf(b.qualification));
    const byState = [...countBy(active, row => row.state)]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ar'));
    const hiresPerYear = [...countBy(active.filter(row => row.hireYear), row => String(row.hireYear))]
      .map(([year, count]) => ({ year: Number(year), count }))
      .sort((a, b) => a.year - b.year);
    const archiveReasons = [...countBy(archiveQuery.recordset, row =>
      String(row.reason || 'غير محدد').startsWith('أخرى') ? 'أخرى' : row.reason)]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ar'));
    return { byGrade, byQualification, byQualificationAndGrade, byState, hiresPerYear, archiveReasons };
  }

  router.get('/summary', asyncRoute(async (_req, res) => {
    const pool = await getPool();
    const [activeResult, archiveResult] = await Promise.all([
      pool.request().query(`SELECT COUNT_BIG(*) AS activeCount FROM dbo.Employees e
        LEFT JOIN dbo.Employee_Status es ON es.EmployeeId = e.[معرف_الموظف]
        WHERE ISNULL(es.IsArchived, 0) = 0`),
      pool.request().query(`SELECT COUNT_BIG(*) AS archivedTotal,
        SUM(CASE WHEN YEAR(ArchivedAt) = YEAR(GETDATE()) THEN 1 ELSE 0 END) AS archivedThisYear
        FROM dbo.Employee_Status WHERE IsArchived = 1`)
    ]);
    res.json({
      activeCount: Number(activeResult.recordset[0].activeCount),
      archivedThisYear: Number(archiveResult.recordset[0].archivedThisYear || 0),
      archivedTotal: Number(archiveResult.recordset[0].archivedTotal || 0)
    });
  }));

  router.get('/charts', asyncRoute(async (_req, res) => res.json(await chartData())));

  router.get('/search', asyncRoute(async (req, res) => {
    const query = typeof req.query.q === 'string' ? normalizeDigits(req.query.q).trim() : '';
    if ([...query].length < 2) return res.json([]);
    const pool = await getPool();
    const result = await pool.request()
      .input('q', sql.NVarChar(4000), `%${escapeLike(query)}%`)
      .query(`SELECT TOP (10) e.[معرف_الموظف] AS id, e.[الاسم] AS name, j.[الدرجة] AS grade,
          r.[رقم_الاستمارة] AS formNo, ISNULL(es.IsArchived, 0) AS archived
        FROM dbo.Employees e
        LEFT JOIN dbo.Job_data j ON j.[معرف_الموظف] = e.[معرف_الموظف]
        LEFT JOIN dbo.Record r ON r.[معرف_الموظف] = e.[معرف_الموظف]
        LEFT JOIN dbo.Employee_Status es ON es.EmployeeId = e.[معرف_الموظف]
        WHERE e.[الاسم] LIKE @q ESCAPE '\\' OR
          r.[رقم_الاستمارة] LIKE @q ESCAPE '\\'
        ORDER BY ISNULL(es.IsArchived, 0), e.[الاسم], e.[معرف_الموظف]`);
    res.json(result.recordset.map(row => ({ ...row, archived: Boolean(row.archived) })));
  }));

  router.get('/employees/:id/history', asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'معرف الموظف غير صحيح' });
    const pool = await getPool();
    res.json(await employeeHistory(pool, id));
  }));

  router.get('/employees/:id', asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'معرف الموظف غير صحيح' });
    const pool = await getPool();
    const row = await employeeRecord(pool, id);
    if (!row) return res.status(404).json({ error: 'الموظف غير موجود' });
    const qualifications = (await loadQualifications([id])).get(id) || [];
    const audit = await pool.request().input('id', sql.Int, id).query(`SELECT
      (SELECT TOP (1) a.Username FROM dbo.App_Audit a
        WHERE a.Category = 'employee' AND a.EmployeeId = @id AND a.Action = 'add'
        ORDER BY a.Ts ASC, a.Id ASC) AS createdUsername,
      (SELECT TOP (1) a.Ts FROM dbo.App_Audit a
        WHERE a.Category = 'employee' AND a.EmployeeId = @id AND a.Action = 'add'
        ORDER BY a.Ts ASC, a.Id ASC) AS createdAt,
      (SELECT TOP (1) a.Username FROM dbo.App_Audit a
        WHERE a.Category = 'employee' AND a.EmployeeId = @id AND a.Action = 'edit'
        ORDER BY a.Ts DESC, a.Id DESC) AS editedUsername,
      (SELECT TOP (1) a.Ts FROM dbo.App_Audit a
        WHERE a.Category = 'employee' AND a.EmployeeId = @id AND a.Action = 'edit'
        ORDER BY a.Ts DESC, a.Id DESC) AS editedAt`);
    const auditRow = audit.recordset[0];
    const resolveAuditUser = async username => {
      if (!username) return null;
      const result = await pool.request().input('username', sql.NVarChar(50), username)
        .query(`SELECT TOP (1) COALESCE(NULLIF(DisplayName, N''), Username) AS name
          FROM dbo.App_Users WHERE LOWER(Username) = LOWER(@username)`);
      return result.recordset[0] ? result.recordset[0].name : username;
    };
    const [createdName, editedName] = await Promise.all([
      resolveAuditUser(auditRow.createdUsername), resolveAuditUser(auditRow.editedUsername)
    ]);
    const employee = employeeFromRow(row, qualifications);
    employee.createdBy = auditRow.createdUsername ? {
      name: createdName, at: auditRow.createdAt.toISOString()
    } : null;
    employee.lastEditedBy = auditRow.editedUsername ? {
      name: editedName, at: auditRow.editedAt.toISOString()
    } : null;
    res.json(employee);
  }));

  async function exportRows(section) {
    const pool = await getPool();
    if (section === 'activeEmployees') {
      const result = await pool.request().query(`WITH ${RANK_CTE}
        SELECT e.[الاسم] AS name, r.[رقم_الاستمارة] AS formNo, j.[الدرجة] AS grade,
          e.[الولاية] AS state, CONVERT(varchar(10), j.[تاريخ_التعيين], 23) AS hireDate,
          CONVERT(varchar(10), j.[تاريخ_آخر_ترقية], 23) AS lastPromotionDate, re.rankNo
        FROM dbo.Employees e
        LEFT JOIN dbo.Job_data j ON j.[معرف_الموظف] = e.[معرف_الموظف]
        LEFT JOIN dbo.Record r ON r.[معرف_الموظف] = e.[معرف_الموظف]
        LEFT JOIN RankedEmployees re ON re.id = e.[معرف_الموظف]
        LEFT JOIN dbo.Employee_Status es ON es.EmployeeId = e.[معرف_الموظف]
        WHERE ISNULL(es.IsArchived, 0) = 0
        ORDER BY CASE j.[الدرجة] ${GRADES.map((grade, index) =>
    `WHEN N'${grade.replace(/'/g, "''")}' THEN ${index}`).join(' ')} ELSE ${GRADES.length} END,
          re.rankNo`);
      return {
        columns: ['الاسم', 'رقم الاستمارة', 'الدرجة', 'الولاية', 'تاريخ التعيين', 'تاريخ آخر ترقية', 'رقم الأسبقية'],
        rows: result.recordset.map(row => [row.name, row.formNo, row.grade, row.state, row.hireDate, row.lastPromotionDate, row.rankNo])
      };
    }
    if (section === 'archivedThisYear' || section === 'archivedTotal') {
      const condition = section === 'archivedThisYear' ? 'AND YEAR(es.ArchivedAt) = YEAR(GETDATE())' : '';
      const result = await pool.request().query(`SELECT e.[الاسم] AS name,
        r.[رقم_الاستمارة] AS formNo, j.[الدرجة] AS grade, es.Reason AS reason,
        CONVERT(varchar(10), es.ArchivedAt, 23) AS archivedAt, es.ArchivedBy AS archivedBy
        FROM dbo.Employee_Status es
        INNER JOIN dbo.Employees e ON e.[معرف_الموظف] = es.EmployeeId
        LEFT JOIN dbo.Job_data j ON j.[معرف_الموظف] = e.[معرف_الموظف]
        LEFT JOIN dbo.Record r ON r.[معرف_الموظف] = e.[معرف_الموظف]
        WHERE es.IsArchived = 1 ${condition} ORDER BY es.ArchivedAt DESC`);
      return {
        columns: ['الاسم', 'رقم الاستمارة', 'الدرجة', 'سبب الأرشفة', 'تاريخ الأرشفة', 'أرشف بواسطة'],
        rows: result.recordset.map(row => [row.name, row.formNo, row.grade, row.reason, row.archivedAt, row.archivedBy])
      };
    }

    const charts = await chartData();
    const lists = {
      byGrade: charts.byGrade,
      byQualification: charts.byQualification,
      byQualificationAndGrade: charts.byQualificationAndGrade,
      byState: charts.byState,
      hiresPerYear: charts.hiresPerYear,
      archiveReasons: charts.archiveReasons
    };
    const headings = {
      byGrade: ['الدرجة', 'العدد'],
      byQualification: ['أعلى مؤهل', 'العدد'],
      byQualificationAndGrade: ['الدرجة', 'أعلى مؤهل', 'العدد'],
      byState: ['الولاية', 'العدد'],
      hiresPerYear: ['السنة', 'عدد التعيينات'],
      archiveReasons: ['سبب الأرشفة', 'العدد']
    };
    const values = {
      byGrade: row => [row.label, row.count],
      byQualification: row => [row.label, row.count],
      byQualificationAndGrade: row => [row.grade, row.qualification, row.count],
      byState: row => [row.label, row.count],
      hiresPerYear: row => [row.year, row.count],
      archiveReasons: row => [row.label, row.count]
    };
    return { columns: headings[section], rows: lists[section].map(values[section]) };
  }

  router.get('/export/:section', asyncRoute(async (req, res) => {
    const { section } = req.params;
    if (!EXPORT_SECTIONS.has(section)) return res.status(400).json({ error: 'قسم التصدير غير معروف' });
    const data = await exportRows(section);
    await writeAudit(req.user.username, 'account', 'dashboard_export', null,
      `${section} — عدد الصفوف: ${data.rows.length}`);
    const filename = `${section}-${new Date().toISOString().slice(0, 10)}.csv`;
    res.status(200)
      .set('Content-Type', 'text/csv; charset=utf-8')
      .set('Content-Disposition', `attachment; filename="${filename}"`)
      .send(toCsv(data.columns, data.rows));
  }));

  return router;
}

module.exports = { createDashboardRouter };
