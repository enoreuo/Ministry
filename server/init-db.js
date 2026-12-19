const fs = require('fs');
const path = require('path');
const { sql, config, validateConfig, connectDatabase, safeErrorMessage } = require('./database');
const { hashPassword } = require('./auth');
const { generateTemporaryPassword } = require('./passwords');

function sqlIdentifier(value) {
  return `[${value.replace(/]/g, ']]')}]`;
}

function splitBatches(source) {
  return source.split(/^\s*GO\s*$/gim).map(batch => batch.trim()).filter(Boolean);
}

async function initDatabase() {
  validateConfig();
  const schemaPath = path.join(__dirname, '..', 'database', 'schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf8')
    .replace(/\{\{DB_NAME_LITERAL\}\}/g, () => config.database.replace(/'/g, "''"))
    .replace(/\{\{DB_NAME_IDENTIFIER\}\}/g, () => sqlIdentifier(config.database));
  const batches = splitBatches(schema);
  const master = await connectDatabase('master');
  try {
    await master.request().batch(batches[0]);
  } finally {
    await master.close();
  }

  const pool = await connectDatabase(config.database);
  try {
    for (const batch of batches.slice(1)) await pool.request().batch(batch);
    const count = await pool.request().query('SELECT COUNT(*) AS count FROM dbo.App_Users');
    if (count.recordset[0].count === 0) {
      const password = generateTemporaryPassword();
      const { salt, hash } = hashPassword(password);
      await pool.request()
        .input('username', sql.NVarChar(50), 'admin')
        .input('displayName', sql.NVarChar(100), 'مدير النظام')
        .input('role', sql.NVarChar(10), 'supervisor')
        .input('salt', sql.NVarChar(64), salt)
        .input('hash', sql.NVarChar(256), hash)
        .input('mustChangePassword', sql.Bit, 1)
        .query(`INSERT INTO dbo.App_Users
                  (Username, DisplayName, Role, PasswordSalt, PasswordHash, MustChangePassword)
                VALUES (@username, @displayName, @role, @salt, @hash, @mustChangePassword)`);
      console.log(`تم إنشاء مستخدم المشرف الأول.\nاسم المستخدم: admin\nكلمة المرور المؤقتة: ${password}\nاحتفظ بها الآن.`);
    } else {
      console.log('تم تهيئة قاعدة البيانات بنجاح؛ يوجد مستخدمون بالفعل.');
    }
  } finally {
    await pool.close();
  }
}

initDatabase().catch(error => {
  console.error(`تعذرت تهيئة قاعدة البيانات: ${safeErrorMessage(error)}`);
  process.exitCode = 1;
});
