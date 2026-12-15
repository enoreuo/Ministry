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

/* حقل الموظف (أسماء المفاتيح):
   formNo, name, grade, state, fileNo, hireDate, letterNo, letterDate, birthDate, certNo, certDate,
   promotions: {الثامنة:'تاريخ', ...},
   qualifications: [{degree, major, university, gradDate}],
   marital, children, notes */

const MOCK = [
  {formNo:1701,name:'موظف تجريبي أ',grade:'السابعة',state:'الخرطوم',hireDate:'2012-01-08',promotions:{'الثامنة':'2016-01-08','السابعة':'2022-10-23'}},
  {formNo:1702,name:'موظفة تجريبية ب',grade:'السابعة',state:'كسلا',hireDate:'2014-01-03',promotions:{'الثامنة':'2018-01-02','السابعة':'2022-10-23'}},
  {formNo:1724,name:'موظف تجريبي ج',grade:'الخامسة',state:'سنار',hireDate:'2013-01-08',promotions:{'الثامنة':'2007-01-08','الخامسة':'2022-11-21'}},
  {formNo:1745,name:'موظف تجريبي د',grade:'الخامسة',state:'الخرطوم',hireDate:'2007-02-04',promotions:{'الثامنة':'2011-02-04','الخامسة':'2022-11-21'}},
  {formNo:2353,name:'موظف تجريبي هـ',grade:'الأولى',state:'الشمالية',hireDate:'1991-01-11',promotions:{'الثالثة':'2015-01-01','الأولى':'2022-11-29'}},
  {formNo:2365,name:'موظف تجريبي و',grade:'الثالثة',state:'غرب دارفور',hireDate:'2023-11-06',promotions:{'الثالثة':'2023-06-11'}}
];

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
