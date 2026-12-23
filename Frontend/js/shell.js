(function initializeShell() {
  const container = document.getElementById('userShell');
  if (!container) return;
  const isManager = sessionStorage.getItem('role') === 'hr_manager';

  container.innerHTML = `
    <div class="user-shell">
      <button type="button" class="btn-ghost top-action" id="profileButton" aria-haspopup="true" aria-expanded="false"></button>
      <div class="profile-dropdown" id="profileDropdown" hidden>
        <button type="button" id="openPassword">تغيير كلمة المرور</button>
        ${isManager ? '<button type="button" id="openUsername">تغيير اسم المستخدم</button>' : ''}
        <button type="button" id="shellLogout">تسجيل الخروج</button>
      </div>
    </div>
    <dialog id="shellPasswordDialog" aria-labelledby="passwordDialogTitle">
      <form id="shellPasswordForm">
        <div class="dlg-head">
          <h2 id="passwordDialogTitle">تغيير كلمة المرور</h2>
          <button type="button" class="btn-ghost" id="passwordClose" aria-label="إغلاق">✕</button>
        </div>
        <div class="dlg-body">
          <p id="temporaryPasswordNotice" class="password-notice" hidden>هذه كلمة مرور مؤقتة، يجب تغييرها قبل المتابعة</p>
          <div class="password-field">
            <label for="currentPassword">كلمة المرور الحالية</label>
            <div class="password-input"><input id="currentPassword" type="password" autocomplete="current-password" maxlength="128"><button type="button" class="btn-ghost password-toggle" data-target="currentPassword">إظهار</button></div>
          </div>
          <div class="password-field">
            <label for="newPassword">كلمة المرور الجديدة</label>
            <div class="password-input"><input id="newPassword" type="password" autocomplete="new-password" maxlength="128"><button type="button" class="btn-ghost password-toggle" data-target="newPassword">إظهار</button></div>
          </div>
          <div class="password-field">
            <label for="confirmPassword">تأكيد كلمة المرور الجديدة</label>
            <div class="password-input"><input id="confirmPassword" type="password" autocomplete="new-password" maxlength="128"><button type="button" class="btn-ghost password-toggle" data-target="confirmPassword">إظهار</button></div>
          </div>
          <div class="err" id="passwordError" role="alert" aria-live="polite"></div>
        </div>
        <div class="dlg-foot">
          <button type="button" class="btn" id="savePassword">تغيير كلمة المرور</button>
          <button type="button" class="btn-ghost" id="passwordCancel">إلغاء</button>
          <button type="button" class="btn-ghost" id="passwordLogout">تسجيل الخروج</button>
        </div>
      </form>
    </dialog>
    ${isManager ? `<dialog id="shellUsernameDialog" aria-labelledby="usernameDialogTitle">
      <form id="shellUsernameForm">
        <div class="dlg-head">
          <h2 id="usernameDialogTitle">تغيير اسم المستخدم</h2>
          <button type="button" class="btn-ghost" id="usernameClose" aria-label="إغلاق">✕</button>
        </div>
        <div class="dlg-body">
          <div class="field"><label for="usernameCurrentPassword">كلمة المرور الحالية</label>
            <input id="usernameCurrentPassword" type="password" autocomplete="current-password" maxlength="128"></div>
          <div class="field"><label for="newUsername">اسم المستخدم الجديد</label>
            <input id="newUsername" type="text" autocomplete="username" minlength="3" maxlength="50"></div>
          <div class="err" id="usernameError" role="alert" aria-live="polite"></div>
        </div>
        <div class="dlg-foot">
          <button type="button" class="btn" id="saveUsername">تغيير اسم المستخدم</button>
          <button type="button" class="btn-ghost" id="usernameCancel">إلغاء</button>
        </div>
      </form>
    </dialog>` : ''}`;

  const $ = id => document.getElementById(id);
  const profileButton = $('profileButton');
  const dropdown = $('profileDropdown');
  const dialog = $('shellPasswordDialog');
  const form = $('shellPasswordForm');
  form.addEventListener('submit', event => event.preventDefault());
  let username = sessionStorage.getItem('username') || '';
  let forced = false;

  function profileLabel(profile) {
    return profile.role === 'hr_manager'
      ? `${profile.displayName} — ${profile.username}` : profile.displayName;
  }

  function openPasswordDialog(force) {
    forced = forced || Boolean(force);
    $('temporaryPasswordNotice').hidden = !forced;
    $('passwordClose').hidden = forced;
    $('passwordCancel').hidden = forced;
    dropdown.hidden = true;
    profileButton.setAttribute('aria-expanded', 'false');
    $('passwordError').textContent = '';
    if (!dialog.open) dialog.showModal();
  }

  function clearPasswordFields() {
    ['currentPassword', 'newPassword', 'confirmPassword'].forEach(id => {
      $(id).value = '';
      $(id).type = 'password';
    });
    document.querySelectorAll('.password-toggle').forEach(button => {
      button.textContent = 'إظهار';
      button.setAttribute('aria-pressed', 'false');
    });
  }

  function closePasswordDialog() {
    dialog.close();
    clearPasswordFields();
    forced = false;
  }

  profileButton.addEventListener('click', () => {
    dropdown.hidden = !dropdown.hidden;
    profileButton.setAttribute('aria-expanded', String(!dropdown.hidden));
  });
  document.addEventListener('click', event => {
    if (!container.contains(event.target)) {
      dropdown.hidden = true;
      profileButton.setAttribute('aria-expanded', 'false');
    }
  });
  $('openPassword').addEventListener('click', () => openPasswordDialog(false));
  $('shellLogout').addEventListener('click', () => logout());
  $('passwordLogout').addEventListener('click', () => logout());
  $('passwordClose').addEventListener('click', closePasswordDialog);
  $('passwordCancel').addEventListener('click', closePasswordDialog);
  dialog.addEventListener('cancel', event => {
    if (forced) event.preventDefault();
  });
  dialog.addEventListener('close', clearPasswordFields);
  form.addEventListener('click', event => {
    const button = event.target.closest('.password-toggle');
    if (!button) return;
    const input = $(button.dataset.target);
    const showing = input.type === 'password';
    input.type = showing ? 'text' : 'password';
    button.textContent = showing ? 'إخفاء' : 'إظهار';
    button.setAttribute('aria-pressed', String(showing));
  });

  $('savePassword').addEventListener('click', async () => {
    const currentPassword = $('currentPassword').value;
    const newPassword = $('newPassword').value;
    const confirmation = $('confirmPassword').value;
    if (newPassword.length < 8 || newPassword.length > 128) {
      $('passwordError').textContent = 'كلمة المرور الجديدة يجب أن تكون من 8 إلى 128 حرفاً';
      return;
    }
    if (newPassword === currentPassword) {
      $('passwordError').textContent = 'كلمة المرور الجديدة يجب أن تختلف عن الحالية';
      return;
    }
    if (username && newPassword.toLocaleLowerCase('en-US') === username.toLocaleLowerCase('en-US')) {
      $('passwordError').textContent = 'كلمة المرور الجديدة لا يجوز أن تطابق اسم المستخدم';
      return;
    }
    if (newPassword !== confirmation) {
      $('passwordError').textContent = 'تأكيد كلمة المرور الجديدة غير مطابق';
      return;
    }
    $('passwordError').textContent = '';
    $('savePassword').disabled = true;
    try {
      await changeMyPassword(currentPassword, newPassword);
      sessionStorage.setItem('mustChangePassword', 'false');
      forced = false;
      dialog.close();
      location.reload();
    } catch (error) {
      $('passwordError').textContent = error.message;
    } finally {
      $('savePassword').disabled = false;
    }
  });

  if (isManager) {
    const usernameDialog = $('shellUsernameDialog');
    const usernameForm = $('shellUsernameForm');
    usernameForm.addEventListener('submit', event => event.preventDefault());
    const closeUsernameDialog = () => {
      usernameDialog.close();
      $('usernameCurrentPassword').value = '';
      $('newUsername').value = '';
      $('usernameError').textContent = '';
    };

    $('openUsername').addEventListener('click', () => {
      dropdown.hidden = true;
      profileButton.setAttribute('aria-expanded', 'false');
      $('usernameError').textContent = '';
      usernameDialog.showModal();
    });
    $('usernameClose').addEventListener('click', closeUsernameDialog);
    $('usernameCancel').addEventListener('click', closeUsernameDialog);
    usernameDialog.addEventListener('close', () => {
      $('usernameCurrentPassword').value = '';
      $('newUsername').value = '';
    });
    $('saveUsername').addEventListener('click', async () => {
      const currentPassword = $('usernameCurrentPassword').value;
      const newUsername = $('newUsername').value.trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,50}$/.test(newUsername)) {
        $('usernameError').textContent = 'اسم المستخدم يجب أن يكون من 3 إلى 50 حرفاً إنجليزياً أو رقماً أو . _ -';
        return;
      }
      if (newUsername === username.toLowerCase()) {
        $('usernameError').textContent = 'اسم المستخدم الجديد يجب أن يختلف عن الحالي';
        return;
      }
      $('usernameError').textContent = '';
      $('saveUsername').disabled = true;
      try {
        const response = await apiFetch('/api/me/username', {
          method: 'POST',
          headers: hdr(),
          body: JSON.stringify({ currentPassword, newUsername })
        });
        const result = await readJson(response);
        if (!response.ok) throw new Error(result.error || 'تعذّر تغيير اسم المستخدم');
        username = result.username;
        sessionStorage.setItem('username', result.username);
        sessionStorage.setItem('displayName', result.displayName);
        profileButton.textContent = profileLabel(result);
        closeUsernameDialog();
      } catch (error) {
        $('usernameError').textContent = error.message;
      } finally {
        $('saveUsername').disabled = false;
      }
    });
  }

  window.addEventListener('must-change-password', () => openPasswordDialog(true));
  if (sessionStorage.getItem('mustChangePassword') === 'true') openPasswordDialog(true);
  getMe().then(profile => {
    username = profile.username;
    sessionStorage.setItem('username', profile.username);
    sessionStorage.setItem('displayName', profile.displayName);
    sessionStorage.setItem('mustChangePassword', String(Boolean(profile.mustChangePassword)));
    profileButton.textContent = profileLabel(profile);
    if (profile.mustChangePassword) openPasswordDialog(true);
  }).catch(error => {
    if (error.status === 401) {
      sessionStorage.clear();
      location.replace('login.html');
      return;
    }
    profileButton.textContent = isManager
      ? `${sessionStorage.getItem('displayName') || 'الحساب'} — ${username}`
      : sessionStorage.getItem('displayName') || 'الحساب';
    profileButton.title = error.message;
  });
})();
