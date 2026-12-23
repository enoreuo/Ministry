function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));
}

if (requireRole('supervisor')) initializeAdminPage();

async function initializeAdminPage() {
  const $ = id => document.getElementById(id);
  $('createUserForm').addEventListener('submit', event => event.preventDefault());
  const PAGE_SIZE = 50;
  const actionLabels = {
    login: 'دخول',
    login_failed: 'فشل دخول',
    account_create: 'إنشاء حساب',
    password_reset: 'إعادة تعيين كلمة المرور',
    account_deactivate: 'تعطيل حساب',
    account_activate: 'تفعيل حساب',
    password_change: 'تغيير كلمة المرور',
    password_change_failed: 'فشل تغيير كلمة المرور',
    username_change: 'تغيير اسم المستخدم',
    username_change_failed: 'فشل تغيير اسم المستخدم',
    dashboard_export: 'تصدير بيانات'
  };
  const namePattern = /^[\p{L}\p{M} .()\/\-']+$/u;
  let auditPage = 1;
  let totalAudit = 0;
  let temporaryPasswordOpen = false;

  function localDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat('ar', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  async function adminRequest(url, method = 'GET', body) {
    const response = await apiFetch(url, {
      method,
      headers: hdr(),
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const result = await readJson(response);
    if (!response.ok) {
      const error = new Error(result.error || 'تعذّر تنفيذ الطلب');
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function toast(message) {
    $('adminToast').textContent = message;
    $('adminToast').style.display = 'block';
    setTimeout(() => $('adminToast').style.display = 'none', 3000);
  }

  async function loadUsers() {
    $('accountRows').innerHTML = '<tr><td colspan="8" class="empty">جارٍ التحميل...</td></tr>';
    try {
      const users = await adminRequest('/api/admin/users');
      $('accountRows').innerHTML = users.length ? users.map(user => `
        <tr>
          <td>${esc(user.username)}</td><td>${esc(user.displayName)}</td>
          <td>${user.role === 'supervisor' ? 'مشرف' : user.role === 'hr_manager' ? 'مدير موارد بشرية' : 'موارد بشرية'}</td>
          <td><span class="status-badge ${user.isActive ? 'is-active' : 'is-disabled'}">${user.isActive ? 'نشط' : 'معطّل'}</span></td>
          <td>${user.mustChangePassword ? 'نعم' : 'لا'}</td>
          <td>${esc(localDate(user.createdAt))}</td><td>${esc(localDate(user.lastLogin))}</td>
          <td>${user.role === 'hr' ? `<div class="account-actions">
            <button type="button" class="btn-ghost" data-action="reset" data-id="${user.id}">إعادة تعيين كلمة المرور</button>
            <button type="button" class="btn-ghost" data-action="${user.isActive ? 'deactivate' : 'activate'}" data-id="${user.id}">
              ${user.isActive ? 'تعطيل' : 'تفعيل'}
            </button>
          </div>` : user.role === 'hr_manager' ? `<div class="account-actions">
            <button type="button" class="btn-ghost" data-action="reset" data-id="${user.id}">إعادة تعيين كلمة المرور</button>
          </div>` : '<span class="muted">للعرض فقط</span>'}</td>
        </tr>`).join('') : '<tr><td colspan="8" class="empty">لا توجد حسابات</td></tr>';
    } catch (error) {
      $('accountRows').innerHTML = `<tr><td colspan="8" class="empty">${esc(error.message)}</td></tr>`;
    }
  }

  function renderAuditPagination() {
    const nav = $('auditPagination');
    const pages = Math.ceil(totalAudit / PAGE_SIZE);
    if (pages <= 1) {
      nav.innerHTML = '';
      return;
    }
    const button = (page, label, disabled) =>
      `<button type="button" class="page-btn" data-page="${page}"${disabled ? ' disabled' : ''}>${esc(label)}</button>`;
    nav.innerHTML = `${button(auditPage - 1, 'السابق', auditPage === 1)}
      <span class="page-ellipsis">الصفحة ${auditPage} من ${pages}</span>
      ${button(auditPage + 1, 'التالي', auditPage === pages)}`;
  }

  async function loadAudit(resetPage = false) {
    if (resetPage) auditPage = 1;
    const params = new URLSearchParams({
      page: String(auditPage),
      username: $('auditUsername').value.trim(),
      action: $('auditAction').value
    });
    $('auditRows').innerHTML = '<tr><td colspan="4" class="empty">جارٍ التحميل...</td></tr>';
    try {
      const result = await adminRequest('/api/admin/audit?' + params);
      totalAudit = result.total;
      $('auditRows').innerHTML = result.items.length ? result.items.map(event => `
        <tr><td>${esc(localDate(event.timestamp))}</td>
          <td>${esc(event.username || '—')}</td>
          <td>${esc(actionLabels[event.action] || event.action)}</td>
          <td>${esc(event.detail || '—')}</td></tr>`).join('') :
        '<tr><td colspan="4" class="empty">لا توجد أحداث</td></tr>';
      renderAuditPagination();
    } catch (error) {
      totalAudit = 0;
      $('auditRows').innerHTML = `<tr><td colspan="4" class="empty">${esc(error.message)}</td></tr>`;
      renderAuditPagination();
    }
  }

  async function loadBackup() {
    $('backupRows').innerHTML = '<tr><td colspan="6" class="empty">جارٍ التحميل...</td></tr>';
    try {
      const [settings, history] = await Promise.all([
        adminRequest('/api/admin/backup/settings'),
        adminRequest('/api/admin/backup/history')
      ]);
      $('backupEnabled').checked = Boolean(settings.enabled);
      $('backupTime').value = settings.time;
      $('backupPath').value = settings.path;
      $('backupRetention').value = String(settings.retention);
      const statusLabels = { running: 'نشط', success: 'نجح', failed: 'فشل' };
      const statusClasses = { running: 'is-running', success: 'is-active', failed: 'is-disabled' };
      const latest = history[0];
      $('backupLastState').textContent = latest
        ? `آخر نسخة: ${localDate(latest.startedAt)} — ${statusLabels[latest.status] || latest.status}`
        : 'لا توجد عمليات نسخ احتياطي';
      $('backupRows').innerHTML = history.length ? history.map(item => `
        <tr><td>${esc(localDate(item.startedAt))}</td>
          <td>${item.triggerType === 'scheduled' ? 'تلقائي' : 'يدوي'}</td>
          <td>${esc(item.triggeredBy || '—')}</td>
          <td><span class="status-badge ${statusClasses[item.status] || ''}">${esc(statusLabels[item.status] || item.status)}</span></td>
          <td>${item.sizeBytes === null ? '—' : (item.sizeBytes / 1024 / 1024).toFixed(2)}</td>
          <td>${esc(item.message || '—')}</td></tr>`).join('') :
        '<tr><td colspan="6" class="empty">لا توجد عمليات نسخ احتياطي</td></tr>';
    } catch (error) {
      $('backupRows').innerHTML = `<tr><td colspan="6" class="empty">${esc(error.message)}</td></tr>`;
      $('backupLastState').textContent = 'تعذر تحميل حالة النسخ الاحتياطي';
    }
  }

  function showTemporaryPassword(password) {
    temporaryPasswordOpen = true;
    $('temporaryPasswordValue').value = password;
    $('copyMessage').textContent = '';
    $('temporaryPasswordDialog').showModal();
  }

  function closeTemporaryPassword() {
    $('temporaryPasswordDialog').close();
    $('temporaryPasswordValue').value = '';
    $('copyMessage').textContent = '';
    temporaryPasswordOpen = false;
  }

  $('createUserButton').addEventListener('click', () => {
    $('createUserForm').reset();
    $('createUserError').textContent = '';
    $('createUserDialog').showModal();
  });
  const closeCreateUser = () => $('createUserDialog').close();
  $('closeCreateUser').addEventListener('click', closeCreateUser);
  $('cancelCreateUser').addEventListener('click', closeCreateUser);
  $('saveNewUser').addEventListener('click', async () => {
    const username = $('newUsername').value.trim();
    const displayName = $('newDisplayName').value.trim();
    if (!/^[a-zA-Z0-9._-]{3,50}$/.test(username)) {
      $('createUserError').textContent = 'اسم المستخدم يجب أن يكون من 3 إلى 50 حرفاً إنجليزياً أو رقماً أو . _ -';
      return;
    }
    if (!displayName) {
      $('createUserError').textContent = 'الاسم الظاهر مطلوب';
      return;
    }
    if (displayName.length > 100) {
      $('createUserError').textContent = 'الاسم الظاهر يجب ألا يتجاوز 100 حرف';
      return;
    }
    if (/\d|[٠-٩۰-۹]/u.test(displayName) || !namePattern.test(displayName)) {
      $('createUserError').textContent = 'الاسم الظاهر لا يجوز أن يحتوي على أرقام أو رموز غير مسموحة';
      return;
    }
    $('saveNewUser').disabled = true;
    $('createUserError').textContent = '';
    try {
      const result = await adminRequest('/api/admin/users', 'POST', { username, displayName });
      $('createUserDialog').close();
      await loadUsers();
      await loadAudit(true);
      showTemporaryPassword(result.temporaryPassword);
    } catch (error) {
      $('createUserError').textContent = error.message;
    } finally {
      $('saveNewUser').disabled = false;
    }
  });

  $('accountRows').addEventListener('click', async event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const id = button.dataset.id;
    const action = button.dataset.action;
    const row = button.closest('tr');
    const username = row.cells[0].textContent;
    if (action === 'reset' && !confirm(`إعادة تعيين كلمة مرور الحساب ${username}؟ ستُغلق جلساته الحالية.`)) return;
    if (action === 'deactivate' && !confirm(`تعطيل الحساب ${username}؟`)) return;
    if (action === 'activate' && !confirm(`تفعيل الحساب ${username}؟`)) return;
    button.disabled = true;
    try {
      if (action === 'reset') {
        const result = await adminRequest(`/api/admin/users/${encodeURIComponent(id)}/reset-password`, 'POST', {});
        await loadUsers();
        await loadAudit(true);
        showTemporaryPassword(result.temporaryPassword);
      } else {
        await adminRequest(`/api/admin/users/${encodeURIComponent(id)}/${action}`, 'POST', {});
        await loadUsers();
        await loadAudit(true);
        toast(action === 'deactivate' ? 'تم تعطيل الحساب' : 'تم تفعيل الحساب');
      }
    } catch (error) {
      $('adminError').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  $('closeTemporaryPassword').addEventListener('click', closeTemporaryPassword);
  $('doneTemporaryPassword').addEventListener('click', closeTemporaryPassword);
  $('temporaryPasswordDialog').addEventListener('close', () => {
    if (temporaryPasswordOpen) {
      $('temporaryPasswordValue').value = '';
      $('copyMessage').textContent = '';
      temporaryPasswordOpen = false;
    }
  });
  $('copyTemporaryPassword').addEventListener('click', async () => {
    const value = $('temporaryPasswordValue').value;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        $('temporaryPasswordValue').select();
        if (!document.execCommand('copy')) throw new Error('تعذّر نسخ كلمة المرور');
      }
      $('copyMessage').textContent = 'تم نسخ كلمة المرور';
    } catch (error) {
      $('copyMessage').textContent = error.message || 'تعذّر نسخ كلمة المرور';
    }
  });

  $('filterAudit').addEventListener('click', () => loadAudit(true));
  $('auditUsername').addEventListener('keydown', event => {
    if (event.key === 'Enter') loadAudit(true);
  });
  $('auditPagination').addEventListener('click', event => {
    const button = event.target.closest('button[data-page]');
    if (!button || button.disabled) return;
    auditPage = Number(button.dataset.page);
    loadAudit(false);
  });
  $('temporaryPasswordDialog').addEventListener('cancel', event => {
    event.preventDefault();
    closeTemporaryPassword();
  });

  $('saveBackupSettings').addEventListener('click', async () => {
    const settings = {
      enabled: $('backupEnabled').checked,
      time: $('backupTime').value,
      path: $('backupPath').value,
      retention: $('backupRetention').value
    };
    $('saveBackupSettings').disabled = true;
    try {
      await adminRequest('/api/admin/backup/settings', 'PUT', settings);
      toast('تم حفظ إعدادات النسخ الاحتياطي');
      await loadBackup();
    } catch (error) {
      $('adminError').textContent = error.message;
    } finally {
      $('saveBackupSettings').disabled = false;
    }
  });
  $('runBackupNow').addEventListener('click', async () => {
    const button = $('runBackupNow');
    button.disabled = true;
    button.textContent = 'جارٍ النسخ...';
    try {
      await adminRequest('/api/admin/backup/run', 'POST', {});
      toast('اكتملت عملية النسخ الاحتياطي');
      await loadBackup();
    } catch (error) {
      $('adminError').textContent = error.message;
      await loadBackup();
    } finally {
      button.disabled = false;
      button.textContent = 'نسخ احتياطي الآن';
    }
  });

  await Promise.all([loadUsers(), loadAudit(true), loadBackup()]);
}
