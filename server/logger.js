const fs = require('fs');
const path = require('path');

const logDirectory = path.join(__dirname, '..', 'logs');
const logFile = path.join(logDirectory, 'error.log');
const maxBytes = 5 * 1024 * 1024;

function pad(value) {
  return String(value).padStart(2, '0');
}

function localTimestamp(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function logError(message) {
  const line = `${localTimestamp()} | ${String(message).replace(/[\r\n]+/g, ' ')}\n`;
  try {
    fs.mkdirSync(logDirectory, { recursive: true });
    const currentSize = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;
    if (currentSize + Buffer.byteLength(line, 'utf8') > maxBytes) {
      const previousLog = `${logFile}.1`;
      if (fs.existsSync(previousLog)) fs.unlinkSync(previousLog);
      if (fs.existsSync(logFile)) fs.renameSync(logFile, previousLog);
    }
    fs.appendFileSync(logFile, line, 'utf8');
  } catch (error) {
    console.error('تعذرت كتابة سجل الأخطاء:', error.message);
  }
}

module.exports = { logError };
