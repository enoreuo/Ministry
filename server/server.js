const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { db, checkUser, log, ensureAdmin, DATA_DIR } = require('./db');

const app = express();
app.use(express.json({ limit: '5mb' }));
// يجب أن تطابق هذه القائمة GRADES في Frontend/js/api.js.
const GRADES = ['التاسعة','الثامنة','السابعة','السادسة','الخامسة','الرابعة','الثالثة','الثانية','الأولى','القطاع الثالث الخاص','القطاع الثاني الخاص','القطاع الأول الخاص'];

// ---- الجلسات (في الذاكرة، 8 ساعات) ----
const sessions = new Map();
const TTL = 8 * 3600 * 1000;
function auth(req, res, next) {
  const t = (req.headers.authorization || '').replace('Bearer ', '');
  const s = sessions.get(t);
  if (!s || s.exp < Date.now()) { sessions.delete(t); return res.status(401).json({ error: 'unauthorized' }); }
  req.user = s.username; next();
}

app.post('/api/login', async (req, res) => {
  const { username = '', password = '' } = req.body || {};
  if (!checkUser(String(username), String(password))) {
    await new Promise(r => setTimeout(r, 600));           // إبطاء محاولات التخمين
    log(username, 'login_failed');
    return res.status(401).json({ error: 'invalid credentials' });
  }
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { username, exp: Date.now() + TTL });
  log(username, 'login');
  res.json({ token });
});

// ---- الموظفون ----
const esc = s => s.replace(/[\\%_]/g, c => '\\' + c);
const toObj = r => ({ ...JSON.parse(r.data), id: r.id, formNo: r.formNo, name: r.name, grade: r.grade, state: r.state, hireDate: r.hireDate });
const validateDate = (value, label, maxYear) => {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return `${label}: يجب إدخال التاريخ بصيغة YYYY-MM-DD`;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day)
    return `${label}: التاريخ غير صحيح`;
  if (year < 1940 || year > maxYear)
    return `${label}: يجب أن تكون السنة بين 1940 و${maxYear}`;
  return null;
};

// ترتيب القائمة: مؤقتاً برقم الاستمارة. هنا تُضاف لاحقاً معادلة الأسبقيات.
const ORDER = 'ORDER BY formNo, id';

app.get('/api/employees', auth, (req, res) => {
  const { q = '', formNo = '', grade = '' } = req.query;
  let sql = 'SELECT * FROM employees WHERE 1=1'; const args = [];
  if (q)      { sql += " AND name LIKE ? ESCAPE '\\'";               args.push('%' + esc(String(q)) + '%'); }
  if (formNo) { sql += " AND CAST(formNo AS TEXT) LIKE ? ESCAPE '\\'"; args.push('%' + esc(String(formNo)) + '%'); }
  if (grade)  { sql += ' AND grade = ?';                              args.push(String(grade)); }
  res.json(db.prepare(`${sql} ${ORDER}`).all(...args).map(toObj));
});

app.post('/api/employees', auth, (req, res) => {
  const e = req.body || {};
  if (!e.name || !e.grade || e.formNo === undefined || e.formNo === '')
    return res.status(400).json({ error: 'الاسم ورقم الاستمارة والدرجة مطلوبة' });
  if (!GRADES.includes(String(e.grade)))
    return res.status(400).json({ error: 'الدرجة غير صحيحة' });
  const maxYear = new Date().getFullYear() + 1;
  const dateFields = [
    ['hireDate','تاريخ التعيين'], ['letterDate','تاريخ الخطاب'], ['birthDate','تاريخ الميلاد'], ['certDate','تاريخ الاستخراج']
  ];
  for (const [field,label] of dateFields) {
    const error = validateDate(e[field], label, maxYear);
    if (error) return res.status(400).json({ error });
  }
  if (e.promotions && typeof e.promotions === 'object') {
    for (const [grade,date] of Object.entries(e.promotions)) {
      const error = validateDate(date, `تاريخ الترقية (${grade})`, maxYear);
      if (error) return res.status(400).json({ error });
    }
  }
  if (Array.isArray(e.qualifications)) {
    for (const [index,qualification] of e.qualifications.entries()) {
      if (!qualification || typeof qualification !== 'object') continue;
      const error = validateDate(qualification.gradDate, `تاريخ التخرج في المؤهل رقم ${index + 1}`, maxYear);
      if (error) return res.status(400).json({ error });
    }
  }
  const formNo = Number(e.formNo);
  if (!Number.isSafeInteger(formNo))
    return res.status(400).json({ error: 'رقم الاستمارة غير صحيح' });
  if (db.prepare('SELECT id FROM employees WHERE formNo=? LIMIT 1').get(formNo))
    return res.status(409).json({ error: 'رقم الاستمارة مسجل مسبقاً' });
  const { lastInsertRowid } = db.prepare(
    'INSERT INTO employees(formNo,name,grade,state,hireDate,data) VALUES(?,?,?,?,?,?)'
  ).run(formNo, String(e.name), String(e.grade), e.state || null, e.hireDate || null, JSON.stringify(e));
  log(req.user, 'add_employee', e.name + ' (#' + e.formNo + ')');
  res.status(201).json(toObj(db.prepare('SELECT * FROM employees WHERE id=?').get(lastInsertRowid)));
});

// ---- الواجهات ----
app.use(express.static(path.join(__dirname, '..', 'Frontend')));
app.get('/', (_q, res) => res.redirect('/login.html'));

function start(port = process.env.PORT || 3000) {
  ensureAdmin();
  return app.listen(port, '127.0.0.1', () =>      // محلي فقط، غير مفتوح للشبكة
    console.log(`البرنامج يعمل على http://127.0.0.1:${port}  (البيانات في: ${DATA_DIR})`));
}
module.exports = { app, start };
if (require.main === module) start();
