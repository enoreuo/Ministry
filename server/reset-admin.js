const {
  sql, validateConfig, getPool, safeErrorMessage
} = require('./database');
const { generateTemporaryPassword } = require('./passwords');
const { hashPassword } = require('./auth');

async function resetAdmin() {
  validateConfig();
  const username = (process.argv[2] || 'admin').trim();
  if (!username || username.length > 50) throw new Error('اسم المستخدم غير صحيح');

  const pool = await getPool();
  try {
    const result = await pool.request()
      .input('username', sql.NVarChar(50), username)
      .query(`SELECT Id, Username, Role FROM dbo.App_Users
        WHERE LOWER(Username) = LOWER(@username)`);
    const account = result.recordset[0];
    if (!account) throw new Error('الحساب غير موجود');
    if (account.Role !== 'supervisor') throw new Error('الحساب المحدد ليس حساب مشرف');

    const temporaryPassword = generateTemporaryPassword();
    const { salt, hash } = hashPassword(temporaryPassword);
    const transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      await new sql.Request(transaction)
        .input('id', sql.Int, account.Id)
        .input('salt', sql.NVarChar(64), salt)
        .input('hash', sql.NVarChar(256), hash)
        .query(`UPDATE dbo.App_Users SET PasswordSalt = @salt, PasswordHash = @hash,
          MustChangePassword = 1, IsActive = 1 WHERE Id = @id`);
      await new sql.Request(transaction)
        .input('username', sql.NVarChar(50), account.Username)
        .query(`INSERT INTO dbo.App_Audit (Username, Category, Action, EmployeeId, Detail)
          VALUES (N'cli', N'account', N'password_reset', NULL, @username)`);
      await transaction.commit();
    } catch (error) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        console.error(`تعذر التراجع عن إعادة تعيين الحساب: ${safeErrorMessage(rollbackError)}`);
      }
      throw error;
    }
    console.log(`كلمة المرور المؤقتة: ${temporaryPassword}\nأعد تشغيل الخادم لإغلاق الجلسات القديمة`);
  } finally {
    await pool.close();
  }
}

resetAdmin().catch(error => {
  console.error(`تعذر إعادة تعيين حساب المشرف: ${safeErrorMessage(error)}`);
  process.exitCode = 1;
});
