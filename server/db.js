// قاعدة البيانات المحلية (SQLite مدمجة في Node، بدون تثبيت إضافي)
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'ministry.db'));

db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS employees(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  formNo INTEGER, name TEXT NOT NULL, grade TEXT, state TEXT, hireDate TEXT,
  data TEXT NOT NULL,                     -- باقي حقول الاستمارة كاملة بصيغة JSON
  createdAt TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_emp_name  ON employees(name);
CREATE INDEX IF NOT EXISTS idx_emp_form  ON employees(formNo);
CREATE INDEX IF NOT EXISTS idx_emp_grade ON employees(grade);
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT DEFAULT CURRENT_TIMESTAMP,
  username TEXT, action TEXT, detail TEXT);
`);

const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
function setUser(username, password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPw(password, salt);
  const u = db.prepare('SELECT id FROM users WHERE username=?').get(username);
  if (u) db.prepare('UPDATE users SET salt=?, hash=? WHERE id=?').run(salt, hash, u.id);
  else db.prepare('INSERT INTO users(username,salt,hash) VALUES(?,?,?)').run(username, salt, hash);
}
function checkUser(username, password) {
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(username);
  if (!u) return false;
  const a = Buffer.from(hashPw(password, u.salt), 'hex'), b = Buffer.from(u.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const log = (username, action, detail = '') =>
  db.prepare('INSERT INTO audit(username,action,detail) VALUES(?,?,?)').run(username || '', action, detail);

// أول تشغيل: إنشاء مستخدم admin بكلمة مرور عشوائية تُطبع مرة واحدة
function ensureAdmin() {
  if (db.prepare('SELECT COUNT(*) c FROM users').get().c === 0) {
    const pw = crypto.randomBytes(6).toString('base64url');
    setUser('admin', pw);
    console.log('\n=== أول تشغيل ===\nاسم المستخدم: admin\nكلمة المرور: ' + pw + '\n(سجّلها الآن، وغيّرها بـ: npm run set-password admin كلمة_جديدة)\n');
  }
}
module.exports = { db, setUser, checkUser, log, ensureAdmin, DATA_DIR };
