const tok = () => sessionStorage.getItem('token');
const hdr = () => ({ 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok() });

async function apiFetch(url, options) {
  try {
    return await fetch(url, options);
  } catch (_error) {
    throw new Error('تعذّر الاتصال بالخادم. تحقق من الاتصال وحاول مجدداً');
  }
}

async function readJson(response) {
  try {
    return await response.json();
  } catch (_error) {
    throw new Error('استجابة الخادم غير صالحة');
  }
}

async function login(username, password) {
  const response = await apiFetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  const result = await readJson(response);
  if (!response.ok) throw new Error(result.error || 'تعذر تسجيل الدخول');
  sessionStorage.setItem('token', result.token);
  sessionStorage.setItem('role', result.role);
  sessionStorage.setItem('displayName', result.displayName);
  return result;
}

function logout() {
  sessionStorage.removeItem('token');
  sessionStorage.removeItem('role');
  sessionStorage.removeItem('displayName');
  location.href = 'login.html';
}

function requireRole(role) {
  if (!tok() || sessionStorage.getItem('role') !== role) {
    location.replace('login.html');
    return false;
  }
  return true;
}

async function getEmployees({ q = '', formNo = '', grade = '', page = 1, pageSize = 25 } = {}) {
  const params = new URLSearchParams({ q, formNo, grade, page, pageSize });
  const response = await apiFetch('/api/employees?' + params, { headers: hdr() });
  if (response.status === 401) return logout();
  const result = await readJson(response);
  if (!response.ok) throw new Error(result.error || 'تعذّر تحميل البيانات');
  return { items: result.items, total: result.total };
}

async function getGrades() {
  const response = await apiFetch('/api/grades', { headers: hdr() });
  if (response.status === 401) return logout();
  const result = await readJson(response);
  if (!response.ok) throw new Error(result.error || 'تعذّر تحميل الدرجات');
  return result;
}

async function getEmployee(id) {
  const response = await apiFetch('/api/employees/' + encodeURIComponent(id), { headers: hdr() });
  if (response.status === 401) return logout();
  const result = await readJson(response);
  if (!response.ok) throw new Error(result.error || 'تعذّر تحميل ملف الموظف');
  return result;
}

async function addEmployee(employee) {
  const response = await apiFetch('/api/employees', {
    method: 'POST',
    headers: hdr(),
    body: JSON.stringify(employee)
  });
  const result = await readJson(response);
  if (!response.ok) throw new Error(result && result.error ? result.error : 'تعذّر حفظ الموظف');
  return result;
}
