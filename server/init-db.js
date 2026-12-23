const fs = require('fs');
const path = require('path');
const {
  sql, config, validateConfig, connectDatabase, safeErrorMessage, sqlIdentifier
} = require('./database');
const { hashPassword } = require('./auth');
const { generateTemporaryPassword } = require('./passwords');

function splitBatches(source) {
  return source.split(/^\s*GO\s*$/gim).map(batch => batch.trim()).filter(Boolean);
}

async function ensureRoleConstraint(pool) {
  const result = await pool.request().query(`SELECT name, definition
    FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID(N'dbo.App_Users')`);
  const roleConstraints = result.recordset.filter(constraint => /\bRole\b/i.test(constraint.definition));
  if (roleConstraints.length && roleConstraints.every(constraint => /hr_manager/i.test(constraint.definition))) return;
  for (const constraint of roleConstraints) {
    await pool.request().query(`ALTER TABLE dbo.App_Users DROP CONSTRAINT ${sqlIdentifier(constraint.name)}`);
  }
  await pool.request().query(`ALTER TABLE dbo.App_Users ADD CONSTRAINT CK_App_Users_Role
    CHECK (Role IN ('supervisor', 'hr', 'hr_manager'))`);
}

async function ensureManagerAccount(pool) {
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const manager = await new sql.Request(transaction)
      .input('role', sql.NVarChar(10), 'hr_manager')
      .query(`SELECT TOP (1) Id FROM dbo.App_Users WITH (UPDLOCK, HOLDLOCK) WHERE Role = @role`);
    if (manager.recordset.length) {
      await transaction.commit();
      return;
    }

    const username = await new sql.Request(transaction)
      .input('username', sql.NVarChar(50), 'manager')
      .query(`SELECT TOP (1) Id FROM dbo.App_Users WITH (UPDLOCK, HOLDLOCK)
        WHERE LOWER(Username) = @username`);
    if (username.recordset.length) {
      await transaction.commit();
      console.warn('تحذير: اسم المستخدم manager مستخدم لدور آخر؛ لم يتم إنشاء حساب مدير الموارد البشرية.');
      return;
    }

    const { salt, hash } = hashPassword('123');
    await new sql.Request(transaction)
      .input('username', sql.NVarChar(50), 'manager')
      .input('displayName', sql.NVarChar(100), 'MANAGER')
      .input('role', sql.NVarChar(10), 'hr_manager')
      .input('salt', sql.NVarChar(64), salt)
      .input('hash', sql.NVarChar(256), hash)
      .input('mustChangePassword', sql.Bit, 1)
      .query(`INSERT INTO dbo.App_Users
        (Username, DisplayName, Role, PasswordSalt, PasswordHash, MustChangePassword)
        VALUES (@username, @displayName, @role, @salt, @hash, @mustChangePassword)`);
    await transaction.commit();
    console.log('تم إنشاء حساب مدير الموارد البشرية الأولي manager؛ يجب تغيير كلمة المرور 123 عند أول دخول.');
  } catch (error) {
    try { await transaction.rollback(); } catch (rollbackError) {
      console.error(`تعذر التراجع عن معاملة تهيئة المدير: ${safeErrorMessage(rollbackError)}`);
    }
    throw error;
  }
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
    await ensureRoleConstraint(pool);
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
    await ensureManagerAccount(pool);
  } finally {
    await pool.close();
  }
}

initDatabase().catch(error => {
  console.error(`تعذرت تهيئة قاعدة البيانات: ${safeErrorMessage(error)}`);
  process.exitCode = 1;
});
