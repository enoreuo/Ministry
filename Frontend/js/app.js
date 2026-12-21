function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));
}

function fmt(value) {
  if (!value) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  if (!match) return String(value);
  return `${match[3]}/${match[2]}/${match[1]}`;
}

if (requireRole('hr')) initializeEmployeePage();

async function initializeEmployeePage() {
  const $ = id => document.getElementById(id);
  $('form').addEventListener('submit', event => event.preventDefault());
  $('archiveForm').addEventListener('submit', event => event.preventDefault());
  const PAGE_SIZE = 25;
  const DEGREE_TYPES = ['بكالوريوس', 'دبلوم عالي', 'ماجستير', 'دكتوراه'];
  const DATE_FIELDS = {
    birthDate: { label: 'تاريخ الميلاد', min: '1900-01-01' },
    hireDate: { label: 'تاريخ التعيين', min: '1970-01-01' },
    lastPromotionDate: { label: 'تاريخ آخر ترقية', min: '1970-01-01' }
  };
  const NAME_PATTERN = /^[\p{L}\p{M} .()\/\-']+$/u;
  let grades = [];
  let states = [];
  let majors = [];
  let timer;
  let requestNumber = 0;
  let currentEmployees = [];
  let currentPage = 1;
  let total = 0;
  let selectedEmployee = null;
  let editingEmployeeId = null;
  let editEtag = null;
  let today = '';

  function localToday() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  function convertDigits(value) {
    const digits = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹';
    return String(value).replace(/[٠-٩۰-۹]/g, digit => {
      const position = digits.indexOf(digit);
      return String(position < 10 ? position : position - 10);
    });
  }

  function detailItem(label, value) {
    const shown = value === null || value === undefined || value === '' ? '—' : value;
    return `<div class="detail-item"><span>${esc(label)}</span><strong>${esc(shown)}</strong></div>`;
  }

  function detailSection(title, fields) {
    const items = fields.map(([label, value, isDate]) =>
      detailItem(label, isDate ? fmt(value) : value)
    ).join('');
    return `<section class="detail-section"><h3>${esc(title)}</h3><div class="detail-grid">${items}</div></section>`;
  }

  function renderPagination() {
    const pagination = $('pagination');
    const totalPages = Math.ceil(total / PAGE_SIZE);
    if (totalPages <= 1) {
      pagination.innerHTML = '';
      return;
    }
    const button = (page, label, disabled = false, current = false) =>
      `<button type="button" class="page-btn${current ? ' is-current' : ''}" data-page="${page}"${disabled ? ' disabled' : ''}${current ? ' aria-current="page"' : ''} aria-label="${esc(label)}">${esc(label)}</button>`;
    let start = Math.max(1, currentPage - 2);
    let end = Math.min(totalPages, start + 4);
    start = Math.max(1, end - 4);
    const pages = [];
    if (start > 1) {
      pages.push(button(1, '1', false, currentPage === 1));
      if (start > 2) pages.push('<span class="page-ellipsis" aria-hidden="true">…</span>');
    }
    for (let page = start; page <= end; page++) {
      if (page === 1 && start > 1) continue;
      pages.push(button(page, String(page), false, page === currentPage));
    }
    if (end < totalPages) {
      if (end < totalPages - 1) pages.push('<span class="page-ellipsis" aria-hidden="true">…</span>');
      pages.push(button(totalPages, String(totalPages), false, currentPage === totalPages));
    }
    pagination.innerHTML = [
      button(currentPage - 1, 'السابق', currentPage === 1),
      ...pages,
      button(currentPage + 1, 'التالي', currentPage === totalPages)
    ].join('');
  }

  function renderEmployees() {
    const start = total ? (currentPage - 1) * PAGE_SIZE + 1 : 0;
    const end = start + currentEmployees.length - 1;
    $('count').textContent = total
      ? `عدد نتائج البحث: ${total} — عرض ${start} إلى ${end}`
      : 'عدد نتائج البحث: 0';
    $('rows').innerHTML = currentEmployees.length ? currentEmployees.map((employee, index) =>
      `<tr class="employee-row${employee.archived ? ' is-archived' : ''}" data-employee-index="${index}" tabindex="0" aria-label="عرض ملف الموظف ${esc(employee.name)}" aria-haspopup="dialog">
        <td title="ترتيب الموظف داخل درجته حسب أقدم تاريخ آخر ترقية ثم التعيين ثم الميلاد. للعرض فقط وقد يختلف عن معايير الجهة." aria-label="ترتيب الموظف داخل درجته حسب أقدم تاريخ آخر ترقية ثم التعيين ثم الميلاد. للعرض فقط وقد يختلف عن معايير الجهة.">${esc(employee.rankNo || '—')}</td><td>${esc(employee.formNo || '')}</td><td>${esc(employee.name)}${employee.archived ? ' <span class="status-badge">مؤرشف</span>' : ''}</td>
        <td>${esc(employee.grade || '')}</td><td>${esc(employee.state || '—')}</td>
        <td>${esc(fmt(employee.hireDate))}</td><td>${esc(fmt(employee.lastPromotionDate))}</td></tr>`
    ).join('') : '<tr><td colspan="7" class="empty">لا توجد نتائج</td></tr>';
    renderPagination();
  }

  async function loadEmployees(resetPage) {
    if (resetPage) currentPage = 1;
    const sequence = ++requestNumber;
    $('rows').innerHTML = '<tr><td colspan="7" class="empty">جارٍ التحميل...</td></tr>';
    $('pagination').innerHTML = '';
    try {
      const result = await getEmployees({
        q: $('q').value.trim(),
        formNo: $('fno').value.trim(),
        grade: $('fg').value,
        status: $('status').value,
        sort: $('sort').value,
        page: currentPage,
        pageSize: PAGE_SIZE
      });
      if (sequence !== requestNumber) return;
      currentEmployees = result.items;
      total = result.total;
      renderEmployees();
    } catch (error) {
      if (sequence !== requestNumber) return;
      currentEmployees = [];
      total = 0;
      $('count').textContent = '';
      $('rows').innerHTML = `<tr><td colspan="7" class="empty">${esc(error.message)}</td></tr>`;
    }
  }

  function updateEmployeeActions(employee) {
    $('editEmployee').hidden = employee.archived;
    $('archiveEmployee').hidden = employee.archived;
    $('restoreEmployee').hidden = !employee.archived;
  }

  async function showEmployee(employee) {
    const employeeId = employee.id;
    selectedEmployee = employee;
    $('employeeTitle').textContent = `ملف الموظف: ${employee.name || ''}`;
    $('employeeDetails').innerHTML = renderEmployeeDetails(employee, []);
    updateEmployeeActions(employee);
    $('employeeDialog').showModal();
    try {
      const [latest, history] = await Promise.all([
        getEmployee(employeeId), getEmployeeHistory(employeeId)
      ]);
      if (!selectedEmployee || selectedEmployee.id !== employeeId) return;
      selectedEmployee = latest;
      $('employeeTitle').textContent = `ملف الموظف: ${latest.name || ''}`;
      $('employeeDetails').innerHTML = renderEmployeeDetails(latest, history);
      updateEmployeeActions(latest);
    } catch (error) {
      if (!selectedEmployee || selectedEmployee.id !== employeeId) return;
      $('employeeDetails').insertAdjacentHTML('beforeend', `<p class="err">${esc(error.message)}</p>`);
    }
  }

  function renderEmployeeDetails(employee, history) {
    const qualificationHtml = employee.qualifications.length ? employee.qualifications.map(qualification => `
      <div class="qualification-card">
        <h4>${esc(qualification.degree)}</h4>
        <div class="detail-grid">${detailItem('التخصص', qualification.major)}</div>
      </div>`).join('') : '<p class="detail-empty">لا توجد مؤهلات مسجلة.</p>';
    const statusFields = employee.archived ? [
      ['سبب الأرشفة', employee.archiveReason],
      ['تاريخ الأرشفة', employee.archiveDate, true],
      ['أرشف بواسطة', employee.archivedBy]
    ] : [];
    const historyHtml = `<details class="detail-section history-section">
      <summary>تاريخ التغييرات</summary>
      ${history.length ? `<div class="history-list">${history.map(item => {
        const time = new Date(item.timestamp);
        const shownTime = Number.isNaN(time.getTime()) ? item.timestamp :
          new Intl.DateTimeFormat('ar', { dateStyle: 'medium', timeStyle: 'short' }).format(time);
        let detail = item.detail || '—';
        try {
          const parsed = JSON.parse(detail);
          detail = typeof parsed === 'string' ? parsed : JSON.stringify(parsed, null, 2);
        } catch (_error) {}
        const actionNames = { add: 'إضافة', edit: 'تعديل', archive: 'أرشفة', restore: 'استرجاع' };
        return `<article class="history-item"><strong>${esc(actionNames[item.action] || item.action)}</strong>
          <span>${esc(shownTime)} — ${esc(item.username || '—')}</span><pre>${esc(detail)}</pre></article>`;
      }).join('')}</div>` : '<p class="detail-empty">لا توجد تغييرات مسجلة.</p>'}
    </details>`;
    return `
      ${detailSection('البيانات الأساسية', [
        ['رقم الأسبقية', employee.rankNo || '—'],
        ['رقم الاستمارة', employee.formNo],
        ['رقم الفهرست', employee.fileNo],
        ['الاسم', employee.name],
        ['الولاية', employee.state],
        ['تاريخ الميلاد', employee.birthDate, true],
        ['الدرجة', employee.grade],
        ['تاريخ التعيين', employee.hireDate, true],
        ['تاريخ آخر ترقية', employee.lastPromotionDate, true]
      ])}
      ${employee.archived ? detailSection('بيانات الأرشفة', statusFields) : ''}
      <section class="detail-section">
        <h3>المؤهلات</h3>${qualificationHtml}
      </section>
      ${detailSection('الملاحظات والمصدر', [['الملاحظات', employee.notes], ['المصدر', employee.source]])}
      ${historyHtml}`;
  }

  function addQualificationRow(qualification = {}) {
    const row = document.createElement('div');
    row.className = 'qrow';
    const additionalDegree = qualification.degree && !DEGREE_TYPES.includes(qualification.degree)
      ? `<option value="${esc(qualification.degree)}">${esc(qualification.degree)}</option>` : '';
    row.innerHTML = `
      <div><label>المؤهل</label><select class="qualification-degree">
        <option value="">اختر...</option>
        ${additionalDegree}
        ${DEGREE_TYPES.map(degree => `<option value="${esc(degree)}">${esc(degree)}</option>`).join('')}
      </select></div>
      <div><label>التخصص</label><input class="qualification-major" maxlength="100" list="majorOptions"></div>
      <button type="button" class="btn-ghost remove-qualification" aria-label="حذف المؤهل">حذف</button>`;
    row.querySelector('.qualification-degree').value = qualification.degree || '';
    row.querySelector('.qualification-major').value = qualification.major || '';
    $('quals').appendChild(row);
  }

  function renderForm() {
    const fields = [
      ['name', 'الاسم', 'text', true],
      ['formNo', 'رقم الاستمارة', 'text', true],
      ['grade', 'الدرجة', 'grade', true],
      ['state', 'الولاية', 'state'],
      ['fileNo', 'رقم الفهرست', 'text'],
      ['birthDate', 'تاريخ الميلاد', 'date'],
      ['hireDate', 'تاريخ التعيين', 'date'],
      ['lastPromotionDate', 'تاريخ آخر ترقية', 'date'],
      ['notes', 'الملاحظات', 'textarea'],
      ['source', 'المصدر', 'text']
    ];
    $('basic').innerHTML = fields.map(([key, label, type, required]) => {
      const requiredMark = required ? ' <span style="color:var(--danger)">*</span>' : '';
      const labelHtml = `<label for="${key}">${label}${requiredMark}</label>`;
      if (type === 'grade') {
        return `<div>${labelHtml}<select id="${key}" name="${key}" required>
          <option value="">اختر...</option>${grades.map(grade => `<option value="${esc(grade)}">${esc(grade)}</option>`).join('')}
        </select></div>`;
      }
      if (type === 'textarea') return `<div>${labelHtml}<textarea id="${key}" name="${key}" rows="2" maxlength="500"></textarea></div>`;
      if (type === 'state') {
        return `<div>${labelHtml}<input id="${key}" name="${key}" type="text" list="stateOptions" maxlength="50">
          <datalist id="stateOptions">${states.map(state => `<option value="${esc(state)}">`).join('')}</datalist></div>`;
      }
      const maxLength = key === 'name' ? ' maxlength="100"' :
        key === 'formNo' ? ' maxlength="20" inputmode="numeric" pattern="[0-9]*"' :
        key === 'fileNo' ? ' maxlength="50"' : key === 'source' ? ' maxlength="300"' : '';
      const dateAttributes = DATE_FIELDS[key] ? ` min="${DATE_FIELDS[key].min}" max="${today}"` : '';
      return `<div>${labelHtml}<input id="${key}" name="${key}" type="${type}"${required ? ' required' : ''}${maxLength}${key === 'name' || key === 'formNo' ? ' autocomplete="off"' : ''}${dateAttributes}></div>`;
    }).join('');
  }

  function setFormValues(employee) {
    $('form').reset();
    $('quals').replaceChildren();
    if (!employee) return;
    for (const field of ['name', 'formNo', 'grade', 'state', 'fileNo', 'birthDate', 'hireDate', 'lastPromotionDate', 'notes', 'source']) {
      $(field).value = employee[field] || '';
    }
    employee.qualifications.forEach(addQualificationRow);
  }

  function normalizeFormNoInput(input) {
    input.value = convertDigits(input.value).replace(/\D/g, '').slice(0, 20);
  }

  function validDateText(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  }

  function eighteenthBirthday(value) {
    const [year, month, day] = value.split('-').map(Number);
    const targetYear = year + 18;
    const lastDay = new Date(Date.UTC(targetYear, month, 0)).getUTCDate();
    return `${targetYear}-${String(month).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
  }

  function currentFormInput() {
    const formData = new FormData($('form'));
    const value = field => String(formData.get(field) || '').trim();
    const qualifications = [...$('quals').querySelectorAll('.qrow')].map(row => ({
      degree: row.querySelector('.qualification-degree').value,
      major: row.querySelector('.qualification-major').value.trim()
    }));
    return {
      name: value('name'), formNo: convertDigits(value('formNo')), grade: value('grade'),
      state: value('state'), fileNo: value('fileNo'), birthDate: value('birthDate'),
      hireDate: value('hireDate'), lastPromotionDate: value('lastPromotionDate'),
      notes: value('notes'), source: value('source'), qualifications
    };
  }

  function changedFormFields(input) {
    const changed = new Set();
    const baseline = selectedEmployee || {};
    for (const field of ['name', 'formNo', 'grade', 'state', 'fileNo', 'birthDate', 'hireDate', 'lastPromotionDate', 'notes', 'source']) {
      if (String(input[field] || '') !== String(baseline[field] || '')) changed.add(field);
    }
    const oldQualifications = JSON.stringify((baseline.qualifications || []).map(item => [item.degree || '', item.major || '']));
    const newQualifications = JSON.stringify(input.qualifications.map(item => [item.degree || '', item.major || '']));
    if (oldQualifications !== newQualifications) changed.add('qualifications');
    return changed;
  }

  function validateForm(input, changed) {
    const shouldCheck = field => !editingEmployeeId || changed.has(field);
    if (!input.name) return 'الاسم مطلوب';
    if (shouldCheck('name')) {
      if (input.name.length > 100) return 'الاسم يجب ألا يتجاوز 100 حرف';
      if (/\d|[٠-٩۰-۹]/u.test(input.name)) return 'الاسم لا يجوز أن يحتوي على أرقام';
      if (!NAME_PATTERN.test(input.name)) return 'الاسم يحتوي على رموز غير مسموحة';
    }
    if (!input.formNo) return 'رقم الاستمارة مطلوب';
    if (shouldCheck('formNo') && (input.formNo.length > 20 || !/^\d{1,20}$/.test(input.formNo))) {
      return 'رقم الاستمارة يجب أن يتكون من 1 إلى 20 رقماً';
    }
    if (!input.grade) return 'الدرجة مطلوبة';
    if (shouldCheck('grade')) {
      if (input.grade.length > 30) return 'الدرجة يجب ألا تتجاوز 30 حرفاً';
      if (!grades.includes(input.grade)) return 'الدرجة غير صحيحة';
    }
    if (shouldCheck('state') && input.state && !states.includes(input.state)) return 'الولاية غير موجودة في القائمة المعتمدة';
    const limits = [['fileNo', 'رقم الفهرست', 50], ['notes', 'الملاحظات', 500], ['source', 'المصدر', 300]];
    for (const [field, label, limit] of limits) {
      if (shouldCheck(field) && input[field].length > limit) return `${label} يجب ألا يتجاوز ${limit} حرفاً`;
    }
    for (const [field, rule] of Object.entries(DATE_FIELDS)) {
      const date = input[field];
      if (!shouldCheck(field) || !date) continue;
      if (!validDateText(date)) return `${rule.label}: يجب إدخال تاريخ صحيح بصيغة YYYY-MM-DD`;
      if (date < rule.min) return `${rule.label}: التاريخ يجب ألا يسبق ${rule.min}`;
      if (date > today) return `${rule.label}: لا يجوز أن يكون التاريخ بعد اليوم`;
    }
    if ((!editingEmployeeId || changed.has('birthDate') || changed.has('hireDate')) &&
        input.birthDate && input.hireDate && validDateText(input.birthDate) &&
        validDateText(input.hireDate) && input.hireDate < eighteenthBirthday(input.birthDate)) {
      return 'عمر الموظف عند التعيين أقل من 18 سنة';
    }
    if (shouldCheck('qualifications')) {
      for (const [index, item] of input.qualifications.entries()) {
        if (!DEGREE_TYPES.includes(item.degree)) return `نوع المؤهل رقم ${index + 1} غير صحيح`;
        if (item.major.length > 100) return `تخصص المؤهل رقم ${index + 1} يجب ألا يتجاوز 100 حرف`;
      }
    }
    return '';
  }

  function showConflict(error) {
    $('ferr').textContent = error.message;
    if (error.status !== 409 || !editingEmployeeId) return;
    const reload = document.createElement('button');
    reload.type = 'button';
    reload.className = 'btn-ghost conflict-reload';
    reload.textContent = 'إعادة تحميل البيانات';
    reload.addEventListener('click', async () => {
      reload.disabled = true;
      try {
        const latest = await getEmployee(editingEmployeeId);
        selectedEmployee = latest;
        editEtag = latest.etag;
        setFormValues(latest);
        $('ferr').textContent = 'تم تحميل أحدث نسخة. راجع البيانات ثم احفظ مجدداً.';
      } catch (loadError) {
        $('ferr').textContent = loadError.message;
      }
    });
    $('ferr').appendChild(document.createElement('br'));
    $('ferr').appendChild(reload);
  }

  function toast(message) {
    const element = $('toast');
    element.textContent = message;
    element.style.display = 'block';
    setTimeout(() => element.style.display = 'none', 3500);
  }

  try {
    [grades, states, majors] = await Promise.all([getGrades(), getStates(), getMajors()]);
    $('fg').insertAdjacentHTML('beforeend', grades.map(grade =>
      `<option value="${esc(grade)}">${esc(grade)}</option>`
    ).join(''));
    $('majorOptions').innerHTML = majors.map(major => `<option value="${esc(major)}">`).join('');
    today = localToday();
    renderForm();
    await loadEmployees(false);
  } catch (error) {
    $('rows').innerHTML = `<tr><td colspan="7" class="empty">${esc(error.message)}</td></tr>`;
  }

  $('rows').addEventListener('click', event => {
    const row = event.target.closest('tr[data-employee-index]');
    if (row) showEmployee(currentEmployees[Number(row.dataset.employeeIndex)]);
  });
  $('rows').addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const row = event.target.closest('tr[data-employee-index]');
    if (row) {
      event.preventDefault();
      showEmployee(currentEmployees[Number(row.dataset.employeeIndex)]);
    }
  });
  $('pagination').addEventListener('click', event => {
    const button = event.target.closest('button[data-page]');
    if (!button || button.disabled) return;
    currentPage = Number(button.dataset.page);
    loadEmployees(false);
  });
  const closeEmployee = () => $('employeeDialog').close();
  $('closeEmployee').addEventListener('click', closeEmployee);
  $('closeEmployeeFooter').addEventListener('click', closeEmployee);
  ['q', 'fno'].forEach(id => $(id).addEventListener('input', () => {
    if (id === 'fno') normalizeFormNoInput($('fno'));
    clearTimeout(timer);
    timer = setTimeout(() => loadEmployees(true), 300);
  }));
  const reloadEmployees = () => loadEmployees(true);
  $('fg').addEventListener('change', reloadEmployees);
  $('status').addEventListener('change', reloadEmployees);
  $('sort').addEventListener('change', reloadEmployees);
  $('reset').addEventListener('click', () => {
    $('q').value = $('fno').value = $('fg').value = '';
    $('status').value = 'active';
    $('sort').value = 'seniority';
    loadEmployees(true);
  });

  const dialog = $('dlg');
  const form = $('form');
  $('addBtn').addEventListener('click', () => {
    editingEmployeeId = null;
    editEtag = null;
    selectedEmployee = null;
    setFormValues(null);
    $('formTitle').textContent = 'إضافة موظف جديد';
    $('ferr').textContent = '';
    dialog.showModal();
  });
  $('editEmployee').addEventListener('click', async () => {
    if (!selectedEmployee) return;
    try {
      const latest = await getEmployee(selectedEmployee.id);
      selectedEmployee = latest;
      editingEmployeeId = latest.id;
      editEtag = latest.etag;
      setFormValues(latest);
      $('formTitle').textContent = 'تعديل بيانات الموظف';
      $('ferr').textContent = '';
      dialog.showModal();
    } catch (error) {
      toast(error.message);
    }
  });
  $('addQualification').addEventListener('click', () => addQualificationRow());
  $('quals').addEventListener('click', event => {
    const button = event.target.closest('.remove-qualification');
    if (button) button.closest('.qrow').remove();
  });
  $('form').addEventListener('input', event => {
    if (event.target.id === 'formNo') normalizeFormNoInput(event.target);
    if (event.target.id === 'name') event.target.value = event.target.value.replace(/[0-9٠-٩۰-۹]/g, '');
  });
  $('form').addEventListener('paste', event => {
    if (event.target.id !== 'name') return;
    const pasted = event.clipboardData ? event.clipboardData.getData('text') : '';
    if (!/[0-9٠-٩۰-۹]/.test(pasted)) return;
    event.preventDefault();
    const input = event.target;
    const clean = pasted.replace(/[0-9٠-٩۰-۹]/g, '');
    input.setRangeText(clean, input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const closeFormDialog = () => dialog.close();
  $('x').addEventListener('click', closeFormDialog);
  $('cancel').addEventListener('click', closeFormDialog);

  $('save').addEventListener('click', async () => {
    const employee = currentFormInput();
    const changed = changedFormFields(employee);
    const errorMessage = validateForm(employee, changed);
    if (errorMessage) {
      $('ferr').textContent = errorMessage;
      return;
    }
    if (editingEmployeeId) {
      employee.etag = editEtag;
    }
    $('ferr').textContent = '';
    $('save').disabled = true;
    try {
      const result = editingEmployeeId
        ? await saveEmployee(editingEmployeeId, employee)
        : await addEmployee(employee);
      dialog.close();
      await loadEmployees(true);
      if (result.unchanged) {
        toast('لم تتغير بيانات الموظف');
      } else {
        if (result.warnings && result.warnings.length) alert(result.warnings.join('\n'));
        toast(editingEmployeeId ? 'تم تعديل بيانات الموظف بنجاح' : 'تمت إضافة الموظف بنجاح');
      }
      if (editingEmployeeId && selectedEmployee) {
        const latest = await getEmployee(editingEmployeeId);
        const history = await getEmployeeHistory(editingEmployeeId);
        selectedEmployee = latest;
        $('employeeTitle').textContent = `ملف الموظف: ${latest.name || ''}`;
        $('employeeDetails').innerHTML = renderEmployeeDetails(latest, history);
        updateEmployeeActions(latest);
      }
    } catch (error) {
      showConflict(error);
    } finally {
      $('save').disabled = false;
    }
  });

  $('archiveEmployee').addEventListener('click', () => {
    if (!selectedEmployee) return;
    $('archiveReason').value = '';
    $('archiveDate').value = today;
    $('archiveDate').min = '1970-01-01';
    $('archiveDate').max = today;
    $('archiveNote').value = '';
    $('archiveNoteWrap').hidden = true;
    $('archiveError').textContent = '';
    $('archiveDialog').showModal();
  });
  $('archiveReason').addEventListener('change', () => {
    $('archiveNoteWrap').hidden = $('archiveReason').value !== 'أخرى';
  });
  const closeArchiveDialog = () => $('archiveDialog').close();
  $('closeArchive').addEventListener('click', closeArchiveDialog);
  $('cancelArchive').addEventListener('click', closeArchiveDialog);
  $('confirmArchive').addEventListener('click', async () => {
    const reason = $('archiveReason').value;
    const date = $('archiveDate').value;
    const note = $('archiveNote').value.trim();
    if (!reason) {
      $('archiveError').textContent = 'سبب الأرشفة مطلوب';
      return;
    }
    if (reason === 'أخرى' && !note) {
      $('archiveError').textContent = 'ملاحظة سبب أخرى مطلوبة';
      return;
    }
    if (note.length > 80) {
      $('archiveError').textContent = 'ملاحظة الأرشفة يجب ألا تتجاوز 80 حرفاً';
      return;
    }
    if (!validDateText(date) || date < '1970-01-01' || date > today) {
      $('archiveError').textContent = 'تاريخ الأرشفة يجب أن يكون صحيحاً بين 1970-01-01 واليوم';
      return;
    }
    $('confirmArchive').disabled = true;
    try {
      await archiveEmployeeRequest(selectedEmployee.id, { reason, date, note });
      $('archiveDialog').close();
      $('employeeDialog').close();
      await loadEmployees(true);
      toast('تمت أرشفة الموظف');
    } catch (error) {
      $('archiveError').textContent = error.message;
    } finally {
      $('confirmArchive').disabled = false;
    }
  });
  $('restoreEmployee').addEventListener('click', async () => {
    if (!selectedEmployee || !confirm('هل تريد استرجاع هذا الموظف؟')) return;
    try {
      await restoreEmployeeRequest(selectedEmployee.id);
      $('employeeDialog').close();
      await loadEmployees(true);
      toast('تم استرجاع الموظف');
    } catch (error) {
      toast(error.message);
    }
  });
}
