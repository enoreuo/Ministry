function validateBackupSettings(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'إعدادات النسخ الاحتياطي غير صحيحة' };
  }
  const { enabled, time, path, retention } = input;
  const isEnabled = enabled === true || enabled === 1 || enabled === '1' || enabled === 'true';
  const isDisabled = enabled === false || enabled === 0 || enabled === '0' || enabled === 'false';
  if (!isEnabled && !isDisabled) return { error: 'قيمة تفعيل النسخ الاحتياطي غير صحيحة' };
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    return { error: 'وقت النسخ الاحتياطي يجب أن يكون بصيغة HH:mm صحيحة' };
  }
  const retentionValue = Number(retention);
  if (!Number.isInteger(retentionValue) || retentionValue < 1 || retentionValue > 365) {
    return { error: 'عدد النسخ المحفوظة يجب أن يكون بين 1 و365' };
  }
  if (typeof path !== 'string') return { error: 'مجلد النسخ الاحتياطي غير صحيح' };
  const backupPath = path.trim();
  if (backupPath.length > 260 || /[<>"|?*\x00-\x1f\x7f]/.test(backupPath) ||
      /(^|[\\/])\.\.([\\/]|$)/.test(backupPath)) {
    return { error: 'مسار مجلد النسخ الاحتياطي غير صالح' };
  }
  const absolute = backupPath.startsWith('/') || /^[a-zA-Z]:\\/.test(backupPath) ||
    /^\\\\[^\\]+\\[^\\]+/.test(backupPath);
  if (backupPath && !absolute) return { error: 'مجلد النسخ الاحتياطي يجب أن يكون مساراً مطلقاً' };
  if (isEnabled && !backupPath) return { error: 'مجلد النسخ الاحتياطي مطلوب عند تفعيل النسخ التلقائي' };
  return {
    settings: {
      enabled: isEnabled,
      time,
      path: backupPath,
      retention: retentionValue
    }
  };
}

function buildBackupFileName(dbName, date) {
  const pad = value => String(value).padStart(2, '0');
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${dbName}_${stamp}.bak`;
}

function selectFilesToDelete(fileNames, dbName, keep) {
  const escapedName = String(dbName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${escapedName}_(\\d{8}_\\d{6})\\.bak$`);
  const matching = fileNames
    .map(name => ({ name, match: pattern.exec(name) }))
    .filter(file => file.match)
    .sort((left, right) => right.match[1].localeCompare(left.match[1]));
  return matching.slice(Math.max(0, keep)).map(file => file.name);
}

module.exports = { validateBackupSettings, buildBackupFileName, selectFilesToDelete };
