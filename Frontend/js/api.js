/* ===== كل اتصالات الباك إند في هذا الملف فقط =====
   الواجهة متصلة بالسيرفر، ونمط USE_MOCK معطّل.
   العقد المتفق عليه (للزميل):
   POST /api/login       body:{username,password}  -> {token}  أو 401
   GET  /api/employees   ?q=الاسم&formNo=رقم&grade=الدرجة -> [{...موظف}] (الترتيب يحدده الباك إند)
   POST /api/employees   body: كائن الموظف (الحقول أدناه)  -> الموظف المضاف
   الترويسة بعد الدخول: Authorization: Bearer <token>
*/
const USE_MOCK = false;

const GRADES = ['التاسعة','الثامنة','السابعة','السادسة','الخامسة','الرابعة','الثالثة','الثانية','الأولى','القطاع الثالث الخاص','القطاع الثاني الخاص','القطاع الأول الخاص'];

/* حقل الموظف:
   البيانات الأساسية، الترقيات، المؤهلات، التدريب، الإجازات،
   الانتداب/الإلحاق، الأسرة، السجلات، العمل السابق، والاعتماد. */

const tok = () => sessionStorage.getItem('token');
const hdr = () => ({'Content-Type':'application/json', 'Authorization':'Bearer ' + tok()});

async function login(username, password){
  const r = await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
  if (!r.ok) throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة');
  sessionStorage.setItem('token',(await r.json()).token); return true;
}
function logout(){ sessionStorage.removeItem('token'); location.href='login.html'; }
function requireLogin(){ if(!tok()) location.href='login.html'; }

async function getEmployees({q='',formNo='',grade=''}={}){
  const p = new URLSearchParams({q,formNo,grade});
  const r = await fetch('/api/employees?'+p,{headers:hdr()});
  if (r.status===401) return logout();
  if (!r.ok) throw new Error('تعذّر تحميل البيانات');
  return r.json();
}
async function addEmployee(emp){
  const r = await fetch('/api/employees',{method:'POST',headers:hdr(),body:JSON.stringify(emp)});
  const result = await r.json();
  if (!r.ok) throw new Error(result && result.error ? result.error : 'تعذّر حفظ الموظف');
  return result;
}
