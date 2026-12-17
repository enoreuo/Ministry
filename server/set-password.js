const { setUser } = require('./db');
const [u, p] = process.argv.slice(2);
if (!u || !p) { console.log('الاستخدام: npm run set-password اسم_المستخدم كلمة_المرور'); process.exit(1); }
setUser(u, p); console.log('تم تحديث المستخدم: ' + u);
