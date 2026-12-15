requireLogin();
const $ = id => document.getElementById(id);
const fmt = d => d ? (/^\d{4}$/.test(String(d)) ? String(d) : new Date(d).toLocaleDateString('ar-EG-u-nu-latn',{year:'numeric',month:'2-digit',day:'2-digit'})) : '—';

/* ---- القائمة والبحث ---- */
GRADES.forEach(g => $('fg').insertAdjacentHTML('beforeend', `<option>${g}</option>`));
const PAGE_SIZE = 25;
let timer, currentEmployees = [], currentPage = 1;

const renderPagination = totalPages => {
  const pagination = $('pagination');
  if (totalPages <= 1) {
    pagination.innerHTML = '';
    return;
  }

  const button = (page, label, disabled = false, current = false) =>
    `<button type="button" class="page-btn${current ? ' is-current' : ''}" data-page="${page}"${disabled ? ' disabled' : ''}${current ? ' aria-current="page"' : ''} aria-label="${label}">${label}</button>`;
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
};

const renderEmployees = () => {
  const total = currentEmployees.length;
  const totalPages = Math.ceil(total / PAGE_SIZE);
  currentPage = Math.min(currentPage, Math.max(totalPages, 1));
  const start = (currentPage - 1) * PAGE_SIZE;
  const visibleEmployees = currentEmployees.slice(start, start + PAGE_SIZE);

  $('count').textContent = total
    ? `عدد نتائج البحث: ${total} — عرض ${start + 1} إلى ${start + visibleEmployees.length}`
    : 'عدد نتائج البحث: 0';
  $('rows').innerHTML = visibleEmployees.length ? visibleEmployees.map((e, index) => {
    const last = Object.values(e.promotions||{}).filter(Boolean).sort().pop();
    return `<tr class="employee-row" data-employee-index="${start + index}" tabindex="0" aria-label="عرض ملف الموظف ${esc(e.name)}" aria-haspopup="dialog"><td>${esc(e.formNo??'')}</td><td>${esc(e.name)}</td><td>${esc(e.grade)}</td><td>${esc(e.state||'—')}</td><td>${fmt(e.hireDate)}</td><td>${fmt(last)}</td></tr>`;
  }).join('') : '<tr><td colspan="6" class="empty">لا توجد نتائج</td></tr>';
  renderPagination(totalPages);
};

const load = async () => {
  currentPage = 1;
  $('rows').innerHTML = '<tr><td colspan="6" class="empty">جارٍ التحميل...</td></tr>';
  $('pagination').innerHTML = '';
  try {
    const list = await getEmployees({q:$('q').value.trim(), formNo:$('fno').value.trim(), grade:$('fg').value});
    currentEmployees = list;
    renderEmployees();
  } catch (e) {
    currentEmployees = [];
    $('count').textContent = '';
    $('rows').innerHTML = `<tr><td colspan="6" class="empty">${esc(e.message)}</td></tr>`;
  }
};
const esc = s => String(s??'').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

function detailItem(label, value) {
  const shown = value === null || value === undefined || value === '' ? '—' : value;
  return `<div class="detail-item"><span>${esc(label)}</span><strong>${esc(shown)}</strong></div>`;
}

function optionalDetail(label, value, format = value => value) {
  return value === null || value === undefined || value === '' ? '' : detailItem(label, format(value));
}

function detailSection(title, items) {
  const content = items.filter(Boolean).join('');
  return content ? `<section class="detail-section"><h3>${esc(title)}</h3><div class="detail-grid">${content}</div></section>` : '';
}

function showEmployee(index) {
  const employee = currentEmployees[index];
  if (!employee) return;

  const promotions = employee.promotions || {};
  const qualifications = Array.isArray(employee.qualifications) ? employee.qualifications : [];
  const training = employee.training || {};
  const unpaidLeave = Array.isArray(employee.unpaidLeave) ? employee.unpaidLeave : [];
  $('employeeTitle').textContent = `ملف الموظف: ${employee.name || ''}`;
  $('employeeDetails').innerHTML = `
    <section class="detail-section">
      <h3>البيانات الأساسية</h3>
      <div class="detail-grid">
        ${detailItem('رقم الاستمارة', employee.formNo)}
        ${detailItem('النمرة بالحاسوب', employee.computerNo)}
        ${detailItem('النمرة في الكابنت', employee.cabinetNo)}
        ${detailItem('الاسم', employee.name)}
        ${detailItem('الدرجة', employee.grade)}
        ${detailItem('الولاية', employee.state)}
        ${detailItem('رقم الفهرست', employee.fileNo)}
        ${detailItem('تاريخ التعيين', fmt(employee.hireDate))}
        ${detailItem('رقم الخطاب', employee.letterNo)}
        ${detailItem('تاريخ الخطاب', fmt(employee.letterDate))}
        ${detailItem('تاريخ الميلاد', fmt(employee.birthDate))}
        ${detailItem('رقم الشهادة', employee.certNo)}
        ${detailItem('تاريخ الاستخراج', fmt(employee.certDate))}
      </div>
    </section>
    ${detailSection('تواريخ الترقيات', GRADES.map(grade => optionalDetail(grade, promotions[grade], fmt)))}
    <section class="detail-section">
      <h3>المؤهلات</h3>
      ${qualifications.length ? qualifications.map(qualification => `
        <div class="qualification-card">
          <h4>${esc(qualification.degree || 'مؤهل')}</h4>
          <div class="detail-grid">
            ${detailItem('التخصص', qualification.major)}
            ${detailItem('الجامعة', qualification.university)}
            ${detailItem('تاريخ التخرج', fmt(qualification.gradDate))}
          </div>
        </div>
      `).join('') : '<p class="detail-empty">لا توجد مؤهلات مسجلة.</p>'}
    </section>
    ${detailSection('الدورات التدريبية', [
      optionalDetail('الدورة الداخلية', training.internalCourse),
      optionalDetail('تاريخ الدورة الداخلية', training.internalDate, fmt),
      optionalDetail('الدورة الخارجية', training.externalCourse),
      optionalDetail('التاريخ / الدولة', training.externalDetails)
    ])}
    ${detailSection('الإجازة بدون أجر', unpaidLeave.map(leave => optionalDetail(leave.year, leave.date, fmt)))}
    ${detailSection('الانتداب والإلحاق', [
      optionalDetail('جهة الانتداب', employee.deputationEntity),
      optionalDetail('تاريخ الانتداب', employee.deputationDate, fmt),
      optionalDetail('مدة الانتداب', employee.deputationDuration),
      optionalDetail('جهة الإلحاق', employee.attachmentEntity),
      optionalDetail('تاريخ الإلحاق', employee.attachmentDate, fmt),
      optionalDetail('مدة الإلحاق', employee.attachmentDuration)
    ])}
    <section class="detail-section">
      <h3>الحالة الاجتماعية</h3>
      <div class="detail-grid">
        ${detailItem('الحالة الاجتماعية', employee.marital)}
        ${detailItem('عدد الأبناء', employee.children)}
        ${detailItem('ذكور', employee.sons)}
        ${detailItem('إناث', employee.daughters)}
      </div>
    </section>`;
  $('employeeDetails').insertAdjacentHTML('beforeend', `
    ${detailSection('الملحوظات والمفقودات', [
      optionalDetail('ملحوظات', employee.notes),
      optionalDetail('مفقودات', employee.missingItems),
      optionalDetail('الترقيات لـــ', employee.promotionPending),
      optionalDetail('ترقية إلى الدرجة الأولى', employee.promotionToFirstGrade)
    ])}
    ${detailSection('الشهادات وسجل الخدمة', [
      optionalDetail('شهادات', employee.certificates),
      optionalDetail('الفهرست', employee.indexDetails),
      optionalDetail('سجل الخدمة', employee.serviceRecord),
      optionalDetail('حالة الاكتمال', employee.completionStatus),
      optionalDetail('أخرى', employee.otherDetails)
    ])}
    ${detailSection('أماكن العمل السابقة', [
      optionalDetail('ولايات', employee.previousWorkStates),
      optionalDetail('أخرى', employee.previousWorkOther)
    ])}
    ${detailSection('الاعتماد', [
      optionalDetail('الاعتماد', employee.approval),
      optionalDetail('حرر بواسطة', employee.preparedBy),
      optionalDetail('روجع بواسطة', employee.reviewedBy)
    ])}`);
  $('employeeDialog').showModal();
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
  renderEmployees();
});
$('closeEmployee').onclick = $('closeEmployeeFooter').onclick = () => $('employeeDialog').close();

['q','fno'].forEach(id => $(id).oninput = () => { clearTimeout(timer); timer = setTimeout(load, 300); });
$('fg').onchange = load;
$('reset').onclick = () => { $('q').value = $('fno').value = $('fg').value = ''; load(); };

/* ---- استمارة الإضافة ---- */
const BASIC = [['formNo','رقم الاستمارة','text',1],['computerNo','النمرة بالحاسوب'],['cabinetNo','النمرة في الكابنت'],['name','الاسم','text',1],['grade','الدرجة','grade',1],['state','الولاية'],['fileNo','رقم الفهرست'],['hireDate','تاريخ التعيين','date'],['letterNo','رقم الخطاب'],['letterDate','تاريخه','date'],['birthDate','تاريخ الميلاد','date'],['certNo','رقم الشهادة'],['certDate','تاريخ الاستخراج','date']];
const DEGREES = ['بكلاريوس','دبلوم عالي','ماجستير','دكتوراة'];
const TRAINING = [['internalCourse','الدورة الداخلية'],['internalDate','تاريخ الدورة الداخلية','date'],['externalCourse','الدورة الخارجية'],['externalDetails','التاريخ / الدولة']];
const ASSIGNMENTS = [['deputationEntity','جهة الانتداب'],['deputationDate','تاريخ الانتداب','date'],['deputationDuration','مدة الانتداب'],['attachmentEntity','جهة الإلحاق'],['attachmentDate','تاريخ الإلحاق','date'],['attachmentDuration','مدة الإلحاق']];
const FAMILY = [['marital','الحالة الاجتماعية'],['children','عدد الأبناء','number'],['sons','ذكور','number'],['daughters','إناث','number']];
const SERVICE = [['certificates','شهادات','textarea'],['indexDetails','الفهرست'],['serviceRecord','سجل الخدمة','textarea'],['completionStatus','حالة الاكتمال'],['otherDetails','أخرى']];
const PREVIOUS_WORK = [['previousWorkStates','ولايات','textarea'],['previousWorkOther','أخرى','textarea']];
const APPROVAL = [['approval','الاعتماد'],['preparedBy','حرر بواسطة'],['reviewedBy','روجع بواسطة']];
const LEAVE_YEARS = ['عام أول','عام ثانٍ','عام ثالث','عام رابع','عام خامس'];
const renderFields = fields => fields.map(([key,label,type='text',required]) => {
  const labelHtml = `<label for="${key}">${label}${required ? ' <span style="color:var(--err)">*</span>' : ''}</label>`;
  if (type === 'grade') return `<div>${labelHtml}<select id="${key}" name="${key}"><option value="">اختر...</option>${GRADES.map(grade => `<option>${grade}</option>`).join('')}</select></div>`;
  if (type === 'textarea') return `<div>${labelHtml}<textarea id="${key}" name="${key}" rows="2"></textarea></div>`;
  return `<div>${labelHtml}<input id="${key}" name="${key}" type="${type}"${required ? ' required' : ''}></div>`;
}).join('');

$('basic').innerHTML = renderFields(BASIC);
$('promos').innerHTML = GRADES.map(g => `<div><label>${g}</label><input type="date" name="promo_${g}"></div>`).join('');
$('quals').innerHTML = DEGREES.map((d,i) => `<div class="qrow"><b>${d}</b><div><label>التخصص</label><input name="q${i}_major"></div><div><label>الجامعة</label><input name="q${i}_uni"></div><div><label>تاريخ التخرج</label><input type="date" name="q${i}_date"></div></div>`).join('');
$('training').innerHTML = renderFields(TRAINING);
$('unpaidLeave').innerHTML = LEAVE_YEARS.map((year,index) => `<div><label for="unpaidLeave_${index+1}">${year}</label><input id="unpaidLeave_${index+1}" name="unpaidLeave_${index+1}" type="date"></div>`).join('');
$('assignments').innerHTML = renderFields(ASSIGNMENTS);
$('family').innerHTML = renderFields(FAMILY);
$('records').innerHTML = renderFields([['missingItems','مفقودات'],['promotionPending','الترقيات لـــ'],['promotionToFirstGrade','ترقية إلى الدرجة الأولى']]);
$('service').innerHTML = renderFields(SERVICE);
$('previousWork').innerHTML = renderFields(PREVIOUS_WORK);
$('approval').innerHTML = renderFields(APPROVAL);

const dlg = $('dlg'), form = $('form');
$('addBtn').onclick = () => { form.reset(); $('ferr').textContent = ''; dlg.showModal(); };
$('x').onclick = $('cancel').onclick = () => dlg.close();

$('save').onclick = async () => {
  const f = new FormData(form), v = k => (f.get(k) || '').toString().trim();
  if (!v('formNo') || !v('name') || !v('grade')) { $('ferr').textContent = 'الرجاء تعبئة: رقم الاستمارة، الاسم، الدرجة'; return; }
  const emp = { formNo:v('formNo'), computerNo:v('computerNo'), cabinetNo:v('cabinetNo'), name:v('name'), grade:v('grade'), state:v('state'), fileNo:v('fileNo'), hireDate:v('hireDate'), letterNo:v('letterNo'), letterDate:v('letterDate'), birthDate:v('birthDate'), certNo:v('certNo'), certDate:v('certDate'),
    promotions: Object.fromEntries(GRADES.map(g => [g, v('promo_'+g)]).filter(([,d]) => d)),
    qualifications: DEGREES.map((d,i) => ({degree:d, major:v(`q${i}_major`), university:v(`q${i}_uni`), gradDate:v(`q${i}_date`)})).filter(q => q.major || q.university || q.gradDate),
    training:{internalCourse:v('internalCourse'),internalDate:v('internalDate'),externalCourse:v('externalCourse'),externalDetails:v('externalDetails')},
    unpaidLeave:LEAVE_YEARS.map((year,index) => ({year,date:v(`unpaidLeave_${index+1}`)})).filter(leave => leave.date),
    deputationEntity:v('deputationEntity'),deputationDate:v('deputationDate'),deputationDuration:v('deputationDuration'),
    attachmentEntity:v('attachmentEntity'),attachmentDate:v('attachmentDate'),attachmentDuration:v('attachmentDuration'),
    marital:v('marital'),children:v('children') ? +v('children') : null,sons:v('sons') ? +v('sons') : null,daughters:v('daughters') ? +v('daughters') : null,
    notes:v('notes'),missingItems:v('missingItems'),promotionPending:v('promotionPending'),promotionToFirstGrade:v('promotionToFirstGrade'),
    certificates:v('certificates'),indexDetails:v('indexDetails'),serviceRecord:v('serviceRecord'),completionStatus:v('completionStatus'),otherDetails:v('otherDetails'),
    previousWorkStates:v('previousWorkStates'),previousWorkOther:v('previousWorkOther'),
    approval:v('approval'),preparedBy:v('preparedBy'),reviewedBy:v('reviewedBy') };
  $('save').disabled = true;
  try { await addEmployee(emp); dlg.close(); load(); toast('تمت إضافة الموظف بنجاح'); }
  catch (e) { $('ferr').textContent = e.message; }
  $('save').disabled = false;
};
function toast(m){ const t = $('toast'); t.textContent = m; t.style.display = 'block'; setTimeout(() => t.style.display = 'none', 2500); }

load();
