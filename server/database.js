const sql = require('mssql');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const config = {
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 3000),
  server: process.env.DB_SERVER,
  database: process.env.DB_NAME || 'min_gover',
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  trustServerCertificate: String(process.env.DB_TRUST_CERT || 'true').toLowerCase() === 'true',
  sessionHours: Number(process.env.SESSION_HOURS || 8),
  idleMinutes: Number(process.env.IDLE_MINUTES || 30),
  trustProxy: process.env.TRUST_PROXY === '1',
  dbPort: process.env.DB_PORT ? Number(process.env.DB_PORT) : undefined
};

function validateConfig() {
  const missing = ['DB_SERVER', 'DB_USER', 'DB_PASSWORD'].filter(key => !process.env[key]);
  if (missing.length) {
    throw new Error(`متغيرات الاتصال بقاعدة البيانات غير مكتملة في ملف .env: ${missing.join('، ')}`);
  }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error('قيمة PORT في ملف .env غير صحيحة');
  }
  if (config.dbPort !== undefined && (!Number.isInteger(config.dbPort) || config.dbPort < 1 || config.dbPort > 65535)) {
    throw new Error('قيمة DB_PORT في ملف .env غير صحيحة');
  }
  if (!Number.isFinite(config.sessionHours) || config.sessionHours <= 0) {
    throw new Error('قيمة SESSION_HOURS في ملف .env غير صحيحة');
  }
  if (!Number.isFinite(config.idleMinutes) || config.idleMinutes <= 0) {
    throw new Error('قيمة IDLE_MINUTES في ملف .env غير صحيحة');
  }
}

function makeSqlConfig(database, extraOptions = {}) {
  const result = {
    server: config.server,
    database: database || config.database,
    user: config.user,
    password: config.password,
    options: { trustServerCertificate: config.trustServerCertificate }
  };
  if (config.dbPort !== undefined) result.port = config.dbPort;
  Object.assign(result, extraOptions);
  return result;
}

function sqlIdentifier(value) {
  return `[${String(value).replace(/]/g, ']]')}]`;
}

function safeErrorMessage(error) {
  let message = error && error.message ? String(error.message) : String(error);
  if (config.password) message = message.split(config.password).join('[محجوب]');
  return message;
}

let poolPromise;
function getPool() {
  validateConfig();
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool(makeSqlConfig()).connect().catch(error => {
      poolPromise = null;
      throw error;
    });
  }
  return poolPromise;
}

async function connectDatabase(database, extraOptions = {}) {
  validateConfig();
  return new sql.ConnectionPool(makeSqlConfig(database, extraOptions)).connect();
}

module.exports = {
  sql, config, validateConfig, getPool, connectDatabase, makeSqlConfig, safeErrorMessage, sqlIdentifier
};
