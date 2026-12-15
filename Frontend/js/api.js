/* ===== كل اتصالات الباك إند في هذا الملف فقط =====
   لربط الباك إند: غيّر USE_MOCK إلى false وعدّل الروابط إن لزم.
   العقد المتفق عليه (للزميل):
   POST /api/login       body:{username,password}  -> {token}  أو 401
   GET  /api/employees   ?q=الاسم&formNo=رقم&grade=الدرجة -> [{...موظف}] (الترتيب يحدده الباك إند)
   POST /api/employees   body: كائن الموظف (الحقول أدناه)  -> الموظف المضاف
   الترويسة بعد الدخول: Authorization: Bearer <token>
*/
const USE_MOCK = true;

const GRADES = ['الثامنة','السابعة','الخامسة','الرابعة','الثالثة','الأولى','القطاع الثالث','القطاع الثاني','القطاع الأول'];

/* حقل الموظف:
   البيانات الأساسية، الترقيات، المؤهلات، التدريب، الإجازات،
   الانتداب/الإلحاق، الأسرة، السجلات، العمل السابق، والاعتماد. */

// Local sample records are loaded by index.html; never place production personnel data here.
const MOCK = window.MOCK_EMPLOYEES || [];

const delay = ms => new Promise(r => setTimeout(r, ms));
const tok = () => sessionStorage.getItem('token');
const hdr = () => ({'Content-Type':'application/json', 'Authorization':'Bearer ' + tok()});

async function login(username, password){
  if (USE_MOCK){ await delay(300);
    if (username && password){ sessionStorage.setItem('token','mock'); return true; }
    throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة'); }
  const r = await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
  if (!r.ok) throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة');
  sessionStorage.setItem('token',(await r.json()).token); return true;
}
function logout(){ sessionStorage.removeItem('token'); location.href='login.html'; }
function requireLogin(){ if(!tok()) location.href='login.html'; }

async function getEmployees({q='',formNo='',grade=''}={}){
  if (USE_MOCK){ await delay(150);
    return MOCK.filter(e => (!q || e.name.includes(q)) && (!formNo || String(e.formNo).includes(formNo)) && (!grade || e.grade===grade)); }
  const p = new URLSearchParams({q,formNo,grade});
  const r = await fetch('/api/employees?'+p,{headers:hdr()});
  if (r.status===401) return logout();
  if (!r.ok) throw new Error('تعذّر تحميل البيانات');
  return r.json();
}
async function addEmployee(emp){
  if (USE_MOCK){ await delay(250); MOCK.push(emp); return emp; }
  const r = await fetch('/api/employees',{method:'POST',headers:hdr(),body:JSON.stringify(emp)});
  if (!r.ok) throw new Error('تعذّر حفظ الموظف');
  return r.json();
}
