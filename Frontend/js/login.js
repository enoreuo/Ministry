const go = document.getElementById('go');
const usernameInput = document.getElementById('u');
const passwordInput = document.getElementById('p');
const errorMessage = document.getElementById('err');

async function submitLogin() {
  errorMessage.textContent = '';
  go.disabled = true;
  go.textContent = 'جارٍ الدخول...';
  try {
    const result = await login(usernameInput.value.trim(), passwordInput.value);
    location.href = result.role === 'hr' ? 'index.html' :
      result.role === 'hr_manager' ? 'manager.html' : 'admin.html';
  } catch (error) {
    errorMessage.textContent = error.message;
    go.disabled = false;
    go.textContent = 'دخول';
  }
}

go.addEventListener('click', submitLogin);
document.addEventListener('keydown', event => {
  if (event.key === 'Enter') submitLogin();
});
