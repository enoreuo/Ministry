const fs = require('fs');
const path = require('path');
const {
  sql, config, getPool, connectDatabase, safeErrorMessage, sqlIdentifier
} = require('./database');
const { buildBackupFileName, selectFilesToDelete } = require('./backup-settings');
const { logError } = require('./logger');

const defaults = { enabled: false, time: '02:00', path: '', retention: 14 };
const settingKeys = {
  enabled: 'backup.enabled',
  time: 'backup.time',
  path: 'backup.path',
  retention: 'backup.retention'
};
let backupRunning = false;
let schedulerTimer = null;
let schedulerTickRunning = false;

async function getSettings(executor = null) {
  const request = executor ? new sql.Request(executor) : (await getPool()).request();
  const result = await request.query(`SELECT SettingKey AS settingKey, SettingValue AS settingValue
    FROM dbo.App_Settings WHERE SettingKey IN
      (N'backup.enabled', N'backup.time', N'backup.path', N'backup.retention')`);
  const values = new Map(result.recordset.map(row => [row.settingKey, row.settingValue]));
  return {
    enabled: (values.get(settingKeys.enabled) || '0') === '1',
    time: values.get(settingKeys.time) || defaults.time,
    path: values.get(settingKeys.path) || '',
    retention: Number(values.get(settingKeys.retention) || defaults.retention)
  };
}

async function saveSettings(settings, username) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const values = [
      [settingKeys.enabled, settings.enabled ? '1' : '0'],
      [settingKeys.time, settings.time],
      [settingKeys.path, settings.path],
      [settingKeys.retention, String(settings.retention)]
    ];
    for (const [key, value] of values) {
      await new sql.Request(transaction)
        .input('key', sql.NVarChar(50), key)
        .input('value', sql.NVarChar(500), value)
        .input('username', sql.NVarChar(50), username)
        .query(`UPDATE dbo.App_Settings
          SET SettingValue = @value, UpdatedAt = SYSUTCDATETIME(), UpdatedBy = @username
          WHERE SettingKey = @key;
          IF @@ROWCOUNT = 0
            INSERT INTO dbo.App_Settings (SettingKey, SettingValue, UpdatedAt, UpdatedBy)
            VALUES (@key, @value, SYSUTCDATETIME(), @username);`);
    }
    await transaction.commit();
  } catch (error) {
    try { await transaction.rollback(); } catch (rollbackError) {
      logError(`تعذر التراجع عن حفظ إعدادات النسخ الاحتياطي: ${safeErrorMessage(rollbackError)}`);
    }
    throw error;
  }
  return getSettings();
}

async function updateBackupLog(id, status, message, filePath = null, sizeBytes = null) {
  await (await getPool()).request()
    .input('id', sql.BigInt, id)
    .input('status', sql.NVarChar(10), status)
    .input('message', sql.NVarChar(500), message ? String(message).slice(0, 500) : null)
    .input('filePath', sql.NVarChar(400), filePath)
    .input('sizeBytes', sql.BigInt, sizeBytes)
    .query(`UPDATE dbo.App_Backup_Log SET FinishedAt = SYSUTCDATETIME(), Status = @status,
      Message = @message, FilePath = @filePath, SizeBytes = @sizeBytes WHERE Id = @id`);
}

function backupPathJoin(directory, fileName) {
  return /^[a-zA-Z]:\\/.test(directory) || directory.startsWith('\\\\')
    ? path.win32.join(directory, fileName)
    : path.posix.join(directory, fileName);
}

async function runBackup(triggerType, username) {
  if (backupRunning) {
    const error = new Error('هناك نسخة قيد التنفيذ');
    error.code = 'BACKUP_RUNNING';
    throw error;
  }
  backupRunning = true;
  let logId = null;
  let connection = null;
  let filePath = null;
  let sizeBytes = null;
  let message = null;
  try {
    const settings = await getSettings();
    const pool = await getPool();
    const started = await pool.request()
      .input('triggerType', sql.NVarChar(10), triggerType)
      .input('username', sql.NVarChar(50), username || null)
      .query(`INSERT INTO dbo.App_Backup_Log (StartedAt, Status, TriggerType, TriggeredBy)
        OUTPUT INSERTED.Id AS id
        VALUES (SYSUTCDATETIME(), N'running', @triggerType, @username)`);
    logId = started.recordset[0].id;

    if (!settings.path) throw new Error('مجلد النسخ الاحتياطي غير محدد');
    filePath = backupPathJoin(settings.path, buildBackupFileName(config.database, new Date()));
    connection = await connectDatabase(config.database, { requestTimeout: 1800000 });
    await connection.request()
      .input('path', sql.NVarChar(400), filePath)
      .query(`BACKUP DATABASE ${sqlIdentifier(config.database)} TO DISK = @path WITH CHECKSUM, INIT`);

    try {
      const file = await fs.promises.stat(filePath);
      if (file.size <= 0) throw new Error('ملف النسخ الاحتياطي الناتج فارغ');
      sizeBytes = file.size;
      try {
        const files = await fs.promises.readdir(settings.path);
        const oldFiles = selectFilesToDelete(files, config.database, settings.retention);
        for (const oldFile of oldFiles) {
          await fs.promises.unlink(backupPathJoin(settings.path, oldFile));
        }
      } catch (_cleanupError) {
        message = 'تعذر تنظيف النسخ القديمة؛ تحقق من صلاحيات مجلد النسخ';
      }
    } catch (fileError) {
      if (fileError.message === 'ملف النسخ الاحتياطي الناتج فارغ') throw fileError;
      message = 'تعذر قراءة حجم الملف أو تنظيف النسخ القديمة؛ تحقق من صلاحيات مجلد النسخ';
    }

    await updateBackupLog(logId, 'success', message, filePath, sizeBytes);
    return { id: logId, status: 'success', filePath, sizeBytes, message };
  } catch (error) {
    const safeMessage = safeErrorMessage(error).slice(0, 500);
    logError(`فشل النسخ الاحتياطي: ${safeMessage}`);
    if (logId !== null) {
      try {
        await updateBackupLog(logId, 'failed', safeMessage, filePath, sizeBytes);
      } catch (updateError) {
        logError(`تعذر تحديث سجل النسخ الاحتياطي: ${safeErrorMessage(updateError)}`);
      }
    }
    throw error;
  } finally {
    try {
      if (connection) await connection.close();
    } catch (closeError) {
      logError(`تعذر إغلاق اتصال النسخ الاحتياطي: ${safeErrorMessage(closeError)}`);
    }
    backupRunning = false;
  }
}

async function schedulerTick() {
  if (schedulerTickRunning) return;
  schedulerTickRunning = true;
  try {
    const settings = await getSettings();
    if (!settings.enabled || !settings.path) return;
    const now = new Date();
    const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (currentTime < settings.time) return;

    const localStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const localEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const pool = await getPool();
    const attempts = await pool.request()
      .input('startUtc', sql.DateTime2, localStart)
      .input('endUtc', sql.DateTime2, localEnd)
      .query(`SELECT COUNT_BIG(*) AS attemptCount,
        MAX(CASE WHEN Status = N'success' THEN 1 ELSE 0 END) AS hasSuccess,
        MAX(StartedAt) AS lastAttempt
        FROM dbo.App_Backup_Log
        WHERE TriggerType = N'scheduled' AND StartedAt >= @startUtc AND StartedAt < @endUtc`);
    const day = attempts.recordset[0];
    if (Number(day.attemptCount) >= 3 || day.hasSuccess) return;
    if (day.lastAttempt && Date.now() - new Date(day.lastAttempt).getTime() < 30 * 60 * 1000) return;
    await runBackup('scheduled', 'system');
  } finally {
    schedulerTickRunning = false;
  }
}

async function startScheduler() {
  await (await getPool()).request().query(`UPDATE dbo.App_Backup_Log
    SET Status = N'failed', FinishedAt = SYSUTCDATETIME(), Message = N'توقف الخادم أثناء التنفيذ'
    WHERE Status = N'running'`);
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    schedulerTick().catch(error => logError(`تعذر تنفيذ جدولة النسخ الاحتياطي: ${safeErrorMessage(error)}`));
  }, 60000);
  schedulerTimer.unref();
}

async function getBackupHistory() {
  const result = await (await getPool()).request().query(`SELECT TOP (20)
    Id AS id, StartedAt AS startedAt, FinishedAt AS finishedAt, Status AS status,
    TriggerType AS triggerType, TriggeredBy AS triggeredBy, FilePath AS filePath,
    SizeBytes AS sizeBytes, Message AS message
    FROM dbo.App_Backup_Log ORDER BY StartedAt DESC, Id DESC`);
  return result.recordset.map(row => ({
    id: row.id,
    startedAt: row.startedAt ? new Date(row.startedAt).toISOString() : null,
    finishedAt: row.finishedAt ? new Date(row.finishedAt).toISOString() : null,
    status: row.status,
    triggerType: row.triggerType,
    triggeredBy: row.triggeredBy,
    filePath: row.filePath,
    sizeBytes: row.sizeBytes === null ? null : Number(row.sizeBytes),
    message: row.message
  }));
}

module.exports = { getSettings, saveSettings, runBackup, startScheduler, getBackupHistory };
