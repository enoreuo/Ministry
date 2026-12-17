const { sql, getPool } = require('./database');

const GRADES = ['التاسعة', 'الثامنة', 'السابعة', 'السادسة', 'الخامسة', 'الرابعة', 'الثالثة', 'الثانية', 'الأولى', 'القطاع الثالث', 'القطاع الثاني', 'القطاع الأول'];

async function getGrades() {
  const pool = await getPool();
  const result = await pool.request().query(
    'SELECT DISTINCT [الدرجة] AS grade FROM dbo.Job_data WHERE [الدرجة] IS NOT NULL'
  );
  const known = new Set(GRADES);
  const additional = result.recordset.map(row => row.grade).filter(grade => !known.has(grade));
  return [...GRADES, ...[...new Set(additional)].sort((a, b) => a.localeCompare(b, 'ar'))];
}

module.exports = { GRADES, getGrades };
