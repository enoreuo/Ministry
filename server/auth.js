const crypto = require('crypto');
const { sql, getPool } = require('./database');

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return {
    salt,
    hash: crypto.scryptSync(password, salt, 64).toString('hex')
  };
}

function verifyPassword(password, salt, expectedHash) {
  const actual = Buffer.from(hashPassword(password, salt).hash, 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function authenticateUser(username, password) {
  const pool = await getPool();
  const result = await pool.request()
    .input('username', sql.NVarChar(50), username)
    .query(`SELECT Id, Username, DisplayName, Role, PasswordSalt, PasswordHash, IsActive
            FROM dbo.App_Users WHERE Username = @username`);
  const user = result.recordset[0];
  if (!user || !user.IsActive || !verifyPassword(password, user.PasswordSalt, user.PasswordHash)) return null;
  return { id: user.Id, username: user.Username, displayName: user.DisplayName, role: user.Role };
}

async function createUser(username, password, role, displayName) {
  const { salt, hash } = hashPassword(password);
  const pool = await getPool();
  await pool.request()
    .input('username', sql.NVarChar(50), username)
    .input('displayName', sql.NVarChar(100), displayName)
    .input('role', sql.NVarChar(10), role)
    .input('salt', sql.NVarChar(64), salt)
    .input('hash', sql.NVarChar(256), hash)
    .query(`INSERT INTO dbo.App_Users (Username, DisplayName, Role, PasswordSalt, PasswordHash)
            VALUES (@username, @displayName, @role, @salt, @hash)`);
}

function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const session = sessions.get(token);
  if (!session || session.exp < Date.now()) {
    sessions.delete(token);
    return res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة' });
  }
  req.user = session.user;
  next();
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.user || req.user.role !== role) {
      return res.status(403).json({ error: 'ليس لديك صلاحية للوصول إلى هذه الصفحة' });
    }
    next();
  };
}

const sessions = new Map();
function createSession(user, hours) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { user, exp: Date.now() + hours * 3600 * 1000 });
  return token;
}

module.exports = { hashPassword, verifyPassword, authenticateUser, createUser, auth, requireRole, createSession, sql, getPool };
