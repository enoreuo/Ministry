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
  const PAGE_SIZE = 25;
  const DEGREE_TYPES = ['بكالوريوس', 'دبلوم عالي', 'ماجستير', 'دكتوراه'];
  let grades = [];
  let timer;
  let requestNumber = 0;
  let currentEmployees = [];
  let currentPage = 1;
  let total = 0;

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
      `<tr class="employee-row" data-employee-index="${index}" tabindex="0" aria-label="عرض ملف الموظف ${esc(employee.name)}" aria-haspopup="dialog">
        <td>${esc(employee.rankNo)}</td><td>${esc(employee.formNo || '')}</td><td>${esc(employee.name)}</td>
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

  function showEmployee(index) {
    const employee = currentEmployees[index];
    if (!employee) return;
    $('employeeTitle').textContent = `ملف الموظف: ${employee.name || ''}`;
    $('employeeDetails').innerHTML = `
      ${detailSection('البيانات الأساسية', [
        ['رقم الأسبقية', employee.rankNo],
        ['رقم الاستمارة', employee.formNo],
        ['رقم الفهرست', employee.fileNo],
        ['الاسم', employee.name],
        ['الولاية', employee.state],
        ['تاريخ الميلاد', employee.birthDate, true],
        ['الدرجة', employee.grade],
        ['تاريخ التعيين', employee.hireDate, true],
        ['تاريخ آخر ترقية', employee.lastPromotionDate, true]
      ])}
      <section class="detail-section">
        <h3>المؤهلات</h3>
        ${employee.qualifications.length ? employee.qualifications.map(qualification => `
          <div class="qualification-card">
            <h4>${esc(qualification.degree)}</h4>
            <div class="detail-grid">${detailItem('التخصص', qualification.major)}</div>
          </div>`).join('') : '<p class="detail-empty">لا توجد مؤهلات مسجلة.</p>'}
      </section>
      ${detailSection('الملاحظات والمصدر', [
        ['الملاحظات', employee.notes],
        ['المصدر', employee.source]
      ])}`;
    $('employeeDialog').showModal();
  }

  function addQualificationRow() {
    const row = document.createElement('div');
    row.className = 'qrow';
    row.innerHTML = `
      <div><label>المؤهل</label><select class="qualification-degree">
        <option value="">اختر...</option>
        ${DEGREE_TYPES.map(degree => `<option value="${esc(degree)}">${esc(degree)}</option>`).join('')}
      </select></div>
      <div><label>التخصص</label><input class="qualification-major" maxlength="100"></div>
      <button type="button" class="btn-ghost remove-qualification" aria-label="حذف المؤهل">حذف</button>`;
    $('quals').appendChild(row);
  }

  function renderForm() {
    const fields = [
      ['name', 'الاسم', 'text', true],
      ['formNo', 'رقم الاستمارة', 'text', true],
      ['grade', 'الدرجة', 'grade', true],
      ['state', 'الولاية', 'text'],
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
      const maxLength = key === 'state' ? ' maxlength="50"' : key === 'name' ? ' maxlength="100"' :
        key === 'formNo' ? ' maxlength="20"' : key === 'fileNo' ? ' maxlength="50"' :
        key === 'source' ? ' maxlength="300"' : '';
      return `<div>${labelHtml}<input id="${key}" name="${key}" type="${type}"${required ? ' required' : ''}${maxLength}></div>`;
    }).join('');
  }

  try {
    grades = await getGrades();
    $('fg').insertAdjacentHTML('beforeend', grades.map(grade =>
      `<option value="${esc(grade)}">${esc(grade)}</option>`
    ).join(''));
    renderForm();
    await loadEmployees(false);
  } catch (error) {
    $('rows').innerHTML = `<tr><td colspan="7" class="empty">${esc(error.message)}</td></tr>`;
  }

  $('rows').addEventListener('click', event => {
    const row = event.target.closest('tr[data-employee-index]');
    if (row) showEmployee(Number(row.dataset.employeeIndex));
  });
  $('rows').addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const row = event.target.closest('tr[data-employee-index]');
    if (row) {
      event.preventDefault();
      showEmployee(Number(row.dataset.employeeIndex));
    }
  });
  $('pagination').addEventListener('click', event => {
    const button = event.target.closest('button[data-page]');
    if (!button || button.disabled) return;
    currentPage = Number(button.dataset.page);
    loadEmployees(false);
  });
  $('closeEmployee').onclick = $('closeEmployeeFooter').onclick = () => $('employeeDialog').close();
  ['q', 'fno'].forEach(id => $(id).oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => loadEmployees(true), 300);
  });
  $('fg').onchange = () => loadEmployees(true);
  $('reset').onclick = () => {
    $('q').value = $('fno').value = $('fg').value = '';
    loadEmployees(true);
  };

  const dialog = $('dlg');
  const form = $('form');
  $('addBtn').onclick = () => {
    form.reset();
    $('quals').replaceChildren();
    $('ferr').textContent = '';
    dialog.showModal();
  };
  $('addQualification').onclick = addQualificationRow;
  $('quals').addEventListener('click', event => {
    const button = event.target.closest('.remove-qualification');
    if (button) button.closest('.qrow').remove();
  });
  $('x').onclick = $('cancel').onclick = () => dialog.close();

  $('save').onclick = async () => {
    const values = new FormData(form);
    const value = name => String(values.get(name) || '').trim();
    if (!value('name') || !value('formNo') || !value('grade')) {
      $('ferr').textContent = 'الاسم ورقم الاستمارة والدرجة مطلوبة';
      return;
    }
    const maxYear = new Date().getFullYear() + 1;
    for (const [field, label] of [['birthDate', 'تاريخ الميلاد'], ['hireDate', 'تاريخ التعيين'], ['lastPromotionDate', 'تاريخ آخر ترقية']]) {
      const date = value(field);
      if (date && !/^(19[4-9]\d|20\d{2}|21\d{2})-\d{2}-\d{2}$/.test(date)) {
        $('ferr').textContent = `${label}: يجب إدخال تاريخ صحيح بصيغة YYYY-MM-DD`;
        return;
      }
      if (date && Number(date.slice(0, 4)) > maxYear) {
        $('ferr').textContent = `${label}: يجب ألا تتجاوز السنة ${maxYear}`;
        return;
      }
    }
    const qualifications = [...$('quals').querySelectorAll('.qrow')].map(row => ({
      degree: row.querySelector('.qualification-degree').value,
      major: row.querySelector('.qualification-major').value.trim()
    }));
    if (qualifications.some(item => !item.degree)) {
      $('ferr').textContent = 'اختر نوع المؤهل لكل صف أو احذف الصف الفارغ';
      return;
    }
    const employee = {
      name: value('name'),
      formNo: value('formNo'),
      grade: value('grade'),
      state: value('state'),
      fileNo: value('fileNo'),
      birthDate: value('birthDate'),
      hireDate: value('hireDate'),
      lastPromotionDate: value('lastPromotionDate'),
      notes: value('notes'),
      source: value('source'),
      qualifications
    };
    $('ferr').textContent = '';
    $('save').disabled = true;
    try {
      const result = await addEmployee(employee);
      dialog.close();
      await loadEmployees(true);
      if (result.warning) alert(result.warning);
      toast('تمت إضافة الموظف بنجاح');
    } catch (error) {
      $('ferr').textContent = error.message;
    } finally {
      $('save').disabled = false;
    }
  };

  function toast(message) {
    const element = $('toast');
    element.textContent = message;
    element.style.display = 'block';
    setTimeout(() => element.style.display = 'none', 2500);
  }
}
