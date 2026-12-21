const tok = () => sessionStorage.getItem('token');
const hdr = () => ({ 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok() });

async function apiFetch(url, options) {
  try {
    const response = await fetch(url, options);
    if (response.status === 401 && !String(url).endsWith('/api/login')) {
      sessionStorage.clear();
      location.replace('login.html');
    }
    if (response.status === 403) {
      try {
        const body = await response.clone().json();
        if (body && body.code === 'must_change_password') {
          window.dispatchEvent(new CustomEvent('must-change-password'));
        }
      } catch (_error) {}
    }
    return response;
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
  sessionStorage.setItem('username', result.username);
  sessionStorage.setItem('mustChangePassword', String(Boolean(result.mustChangePassword)));
  return result;
}

async function logout() {
  const token = tok();
  try {
    if (token) {
      await fetch('/api/logout', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + token }
      });
    }
  } finally {
  sessionStorage.removeItem('token');
  sessionStorage.removeItem('role');
  sessionStorage.removeItem('displayName');
    sessionStorage.removeItem('username');
    sessionStorage.removeItem('mustChangePassword');
    location.replace('login.html');
  }
}

function requireRole(role) {
  if (!tok() || sessionStorage.getItem('role') !== role) {
    location.replace('login.html');
    return false;
  }
  return true;
}

async function getMe() {
  const response = await apiFetch('/api/me', { headers: hdr() });
  if (!response.ok) {
    const result = await readJson(response);
    const error = new Error(result.error || 'تعذّر تحميل بيانات الحساب');
    error.status = response.status;
    throw error;
  }
  return readJson(response);
}

async function changeMyPassword(currentPassword, newPassword) {
  const response = await apiFetch('/api/me/password', {
    method: 'POST',
    headers: hdr(),
    body: JSON.stringify({ currentPassword, newPassword })
  });
  const result = await readJson(response);
  if (!response.ok) {
    const error = new Error(result.error || 'تعذّر تغيير كلمة المرور');
    error.status = response.status;
    throw error;
  }
  return result;
}

async function getEmployees({ q = '', formNo = '', grade = '', page = 1, pageSize = 25, status = 'active', sort = 'seniority' } = {}) {
  const params = new URLSearchParams({ q, formNo, grade, page, pageSize, status, sort });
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

async function getStates() {
  const response = await apiFetch('/api/states', { headers: hdr() });
  if (response.status === 401) return logout();
  const result = await readJson(response);
  if (!response.ok) throw new Error(result.error || 'تعذّر تحميل الولايات');
  return result;
}

async function getMajors() {
  const response = await apiFetch('/api/majors', { headers: hdr() });
  if (response.status === 401) return logout();
  const result = await readJson(response);
  if (!response.ok) throw new Error(result.error || 'تعذّر تحميل التخصصات');
  return result;
}

async function getEmployee(id) {
  const response = await apiFetch('/api/employees/' + encodeURIComponent(id), { headers: hdr() });
  if (response.status === 401) return logout();
  const result = await readJson(response);
  if (!response.ok) {
    const error = new Error(result.error || 'تعذّر تحميل ملف الموظف');
    error.status = response.status;
    throw error;
  }
  return result;
}

async function getEmployeeHistory(id) {
  const response = await apiFetch('/api/employees/' + encodeURIComponent(id) + '/history', { headers: hdr() });
  if (response.status === 401) return logout();
  const result = await readJson(response);
  if (!response.ok) throw new Error(result.error || 'تعذّر تحميل تاريخ التغييرات');
  return result;
}

async function saveEmployee(id, employee) {
  const response = await apiFetch('/api/employees/' + encodeURIComponent(id), {
    method: 'PUT', headers: hdr(), body: JSON.stringify(employee)
  });
  const result = await readJson(response);
  if (!response.ok) {
    const error = new Error(result && result.error ? result.error : 'تعذّر حفظ الموظف');
    error.status = response.status;
    throw error;
  }
  return result;
}

async function addEmployee(employee) {
  const response = await apiFetch('/api/employees', {
    method: 'POST',
    headers: hdr(),
    body: JSON.stringify(employee)
  });
  const result = await readJson(response);
  if (!response.ok) {
    const error = new Error(result && result.error ? result.error : 'تعذّر حفظ الموظف');
    error.status = response.status;
    throw error;
  }
  return result;
}

async function archiveEmployeeRequest(id, data) {
  const response = await apiFetch('/api/employees/' + encodeURIComponent(id) + '/archive', {
    method: 'POST', headers: hdr(), body: JSON.stringify(data)
  });
  const result = await readJson(response);
  if (!response.ok) {
    const error = new Error(result.error || 'تعذّرت أرشفة الموظف');
    error.status = response.status;
    throw error;
  }
  return result;
}

async function restoreEmployeeRequest(id) {
  const response = await apiFetch('/api/employees/' + encodeURIComponent(id) + '/restore', {
    method: 'POST', headers: hdr(), body: JSON.stringify({})
  });
  const result = await readJson(response);
  if (!response.ok) {
    const error = new Error(result.error || 'تعذّر استرجاع الموظف');
    error.status = response.status;
    throw error;
  }
  return result;
}
