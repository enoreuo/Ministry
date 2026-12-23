const { validateConfig, safeErrorMessage } = require('./database');
const { createUser } = require('./auth');

async function main() {
  validateConfig();
  const args = process.argv.slice(2);
  const mustChangePassword = args.includes('--must-change');
  const [usernameInput, password, role, ...displayNameParts] = args.filter(argument => argument !== '--must-change');
  const username = usernameInput && usernameInput.trim();
  const displayName = displayNameParts.join(' ').trim();
  if (!username || !password || !role || !displayName) {
    throw new Error('الاستخدام: npm run create-user -- اسم_مستخدم كلمة_مرور الدور(hr|hr_manager|supervisor) "الاسم الظاهر" [--must-change]');
  }
  if (username.length > 50 || displayName.length > 100) {
    throw new Error('اسم المستخدم يجب ألا يتجاوز 50 حرفاً والاسم الظاهر 100 حرف');
  }
  if (password.length < 8) throw new Error('كلمة المرور يجب ألا تقل عن 8 أحرف');
  if (!['hr', 'hr_manager', 'supervisor'].includes(role)) throw new Error('الدور يجب أن يكون hr أو hr_manager أو supervisor');
  await createUser(username, password, role, displayName, mustChangePassword);
  console.log(`تم إنشاء المستخدم ${username} بنجاح.`);
}

main().catch(error => {
  console.error(`تعذر إنشاء المستخدم: ${safeErrorMessage(error)}`);
  process.exitCode = 1;
});
