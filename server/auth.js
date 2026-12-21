const crypto = require('crypto');
const { sql, config, getPool } = require('./database');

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
    .query(`SELECT Id, Username, DisplayName, Role, PasswordSalt, PasswordHash, IsActive, MustChangePassword
            FROM dbo.App_Users WHERE LOWER(Username) = LOWER(@username)`);
  const user = result.recordset[0];
  if (!user || !user.IsActive || !verifyPassword(password, user.PasswordSalt, user.PasswordHash)) return null;
  return {
    id: user.Id,
    username: user.Username,
    displayName: user.DisplayName,
    role: user.Role,
    mustChangePassword: Boolean(user.MustChangePassword)
  };
}

async function createUser(username, password, role, displayName, mustChangePassword = false) {
  const { salt, hash } = hashPassword(password);
  const pool = await getPool();
  await pool.request()
    .input('username', sql.NVarChar(50), username)
    .input('displayName', sql.NVarChar(100), displayName)
    .input('role', sql.NVarChar(10), role)
    .input('salt', sql.NVarChar(64), salt)
    .input('hash', sql.NVarChar(256), hash)
    .input('mustChangePassword', sql.Bit, Boolean(mustChangePassword))
    .query(`INSERT INTO dbo.App_Users
              (Username, DisplayName, Role, PasswordSalt, PasswordHash, MustChangePassword)
            VALUES (@username, @displayName, @role, @salt, @hash, @mustChangePassword)`);
}

function getToken(req) {
  return (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
}

function getSession(token) {
  const session = sessions.get(token);
  if (!session) return null;
  const now = Date.now();
  if (session.exp <= now) {
    sessions.delete(token);
    return null;
  }
  if (now - session.lastActive > config.idleMinutes * 60 * 1000) {
    sessions.delete(token);
    return null;
  }
  session.lastActive = now;
  return session;
}

function auth(req, res, next) {
  const token = getToken(req);
  const session = getSession(token);
  if (!session) {
    return res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة' });
  }
  req.user = session.user;
  req.authSession = session;
  req.sessionToken = token;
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
  const sessionUser = { ...user, mustChangePassword: Boolean(user.mustChangePassword) };
  sessions.set(token, {
    user: sessionUser,
    mustChange: sessionUser.mustChangePassword,
    exp: Date.now() + hours * 3600 * 1000,
    lastActive: Date.now()
  });
  return token;
}

function destroySession(token) {
  sessions.delete(token);
}

function revokeUserSessions(userId, exceptToken = null) {
  for (const [token, session] of sessions) {
    if (token !== exceptToken && session.user.id === userId) sessions.delete(token);
  }
}

module.exports = {
  hashPassword, verifyPassword, authenticateUser, createUser, auth, requireRole, createSession,
  getToken, getSession, destroySession, revokeUserSessions, sessions, sql, getPool
};
