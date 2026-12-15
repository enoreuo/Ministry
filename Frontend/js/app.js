requireLogin();
const $ = id => document.getElementById(id);
const fmt = d => d ? new Date(d).toLocaleDateString('ar-EG-u-nu-latn',{year:'numeric',month:'2-digit',day:'2-digit'}) : '—';

/* ---- القائمة والبحث ---- */
GRADES.forEach(g => $('fg').insertAdjacentHTML('beforeend', `<option>${g}</option>`));
let timer, currentEmployees = [];
const load = async () => {
  $('rows').innerHTML = '<tr><td colspan="6" class="empty">جارٍ التحميل...</td></tr>';
  try {
    const list = await getEmployees({q:$('q').value.trim(), formNo:$('fno').value.trim(), grade:$('fg').value});
    currentEmployees = list;
    $('count').textContent = `عدد النتائج: ${list.length}`;
    $('rows').innerHTML = list.length ? list.map((e, index) => {
      const last = Object.values(e.promotions||{}).filter(Boolean).sort().pop();
      return `<tr class="employee-row" data-employee-index="${index}" tabindex="0" aria-label="عرض ملف الموظف ${esc(e.name)}" aria-haspopup="dialog"><td>${esc(e.formNo??'')}</td><td>${esc(e.name)}</td><td>${esc(e.grade)}</td><td>${esc(e.state||'—')}</td><td>${fmt(e.hireDate)}</td><td>${fmt(last)}</td></tr>`;
    }).join('') : '<tr><td colspan="6" class="empty">لا توجد نتائج</td></tr>';
  } catch (e) { $('rows').innerHTML = `<tr><td colspan="6" class="empty">${esc(e.message)}</td></tr>`; }
};
const esc = s => String(s??'').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

function detailItem(label, value) {
  const shown = value === null || value === undefined || value === '' ? '—' : value;
  return `<div class="detail-item"><span>${esc(label)}</span><strong>${esc(shown)}</strong></div>`;
}

function showEmployee(index) {
  const employee = currentEmployees[index];
  if (!employee) return;

  const promotions = employee.promotions || {};
  const qualifications = Array.isArray(employee.qualifications) ? employee.qualifications : [];
  $('employeeTitle').textContent = `ملف الموظف: ${employee.name || ''}`;
  $('employeeDetails').innerHTML = `
    <section class="detail-section">
      <h3>البيانات الأساسية</h3>
      <div class="detail-grid">
        ${detailItem('رقم الاستمارة', employee.formNo)}
        ${detailItem('الاسم الرباعي', employee.name)}
        ${detailItem('الدرجة الحالية', employee.grade)}
        ${detailItem('الولاية', employee.state)}
        ${detailItem('رقم الفهرست', employee.fileNo)}
        ${detailItem('تاريخ التعيين', fmt(employee.hireDate))}
        ${detailItem('رقم الخطاب', employee.letterNo)}
        ${detailItem('تاريخ الخطاب', fmt(employee.letterDate))}
        ${detailItem('تاريخ الميلاد', fmt(employee.birthDate))}
        ${detailItem('رقم الشهادة', employee.certNo)}
        ${detailItem('تاريخ استخراج الشهادة', fmt(employee.certDate))}
      </div>
    </section>
    <section class="detail-section">
      <h3>تواريخ الترقيات</h3>
      <div class="detail-grid">
        ${GRADES.map(grade => detailItem(grade, fmt(promotions[grade]))).join('')}
      </div>
    </section>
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
    <section class="detail-section">
      <h3>الحالة الاجتماعية والملاحظات</h3>
      <div class="detail-grid">
        ${detailItem('الحالة الاجتماعية', employee.marital)}
        ${detailItem('عدد الأبناء', employee.children)}
      </div>
      <div class="detail-notes"><span>ملحوظات</span><p>${esc(employee.notes || '—')}</p></div>
    </section>`;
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
$('closeEmployee').onclick = $('closeEmployeeFooter').onclick = () => $('employeeDialog').close();

['q','fno'].forEach(id => $(id).oninput = () => { clearTimeout(timer); timer = setTimeout(load, 300); });
$('fg').onchange = load;
$('reset').onclick = () => { $('q').value = $('fno').value = $('fg').value = ''; load(); };

/* ---- استمارة الإضافة ---- */
const BASIC = [['formNo','رقم الاستمارة','number',1],['name','الاسم الرباعي','text',1],['grade','الدرجة الحالية','grade',1],['state','الولاية','text'],['fileNo','رقم الفهرست','text'],['hireDate','تاريخ التعيين','date'],['letterNo','رقم الخطاب','text'],['letterDate','تاريخ الخطاب','date'],['birthDate','تاريخ الميلاد','date'],['certNo','رقم الشهادة','text'],['certDate','تاريخ الاستخراج','date']];
const DEGREES = ['بكالوريوس','دبلوم عالي','ماجستير','دكتوراة'];
$('basic').innerHTML = BASIC.map(([k,l,t,req]) => `<div><label>${l}${req?' <span style="color:var(--err)">*</span>':''}</label>` +
  (t==='grade' ? `<select name="${k}"><option value="">اختر...</option>${GRADES.map(g=>`<option>${g}</option>`).join('')}</select>` : `<input name="${k}" type="${t}">`) + '</div>').join('');
$('promos').innerHTML = GRADES.map(g => `<div><label>${g}</label><input type="date" name="promo_${g}"></div>`).join('');
$('quals').innerHTML = DEGREES.map((d,i) => `<div class="qrow"><b>${d}</b><div><label>التخصص</label><input name="q${i}_major"></div><div><label>الجامعة</label><input name="q${i}_uni"></div><div><label>تاريخ التخرج</label><input type="date" name="q${i}_date"></div></div>`).join('');

const dlg = $('dlg'), form = $('form');
$('addBtn').onclick = () => { form.reset(); $('ferr').textContent = ''; dlg.showModal(); };
$('x').onclick = $('cancel').onclick = () => dlg.close();

$('save').onclick = async () => {
  const f = new FormData(form), v = k => (f.get(k) || '').toString().trim();
  if (!v('formNo') || !v('name') || !v('grade')) { $('ferr').textContent = 'الرجاء تعبئة: رقم الاستمارة، الاسم، الدرجة الحالية'; return; }
  const emp = { formNo:+v('formNo'), name:v('name'), grade:v('grade'), state:v('state'), fileNo:v('fileNo'), hireDate:v('hireDate'), letterNo:v('letterNo'), letterDate:v('letterDate'), birthDate:v('birthDate'), certNo:v('certNo'), certDate:v('certDate'),
    promotions: Object.fromEntries(GRADES.map(g => [g, v('promo_'+g)]).filter(([,d]) => d)),
    qualifications: DEGREES.map((d,i) => ({degree:d, major:v(`q${i}_major`), university:v(`q${i}_uni`), gradDate:v(`q${i}_date`)})).filter(q => q.major || q.university || q.gradDate),
    marital:v('marital'), children:v('children') ? +v('children') : null, notes:v('notes') };
  $('save').disabled = true;
  try { await addEmployee(emp); dlg.close(); load(); toast('تمت إضافة الموظف بنجاح'); }
  catch (e) { $('ferr').textContent = e.message; }
  $('save').disabled = false;
};
function toast(m){ const t = $('toast'); t.textContent = m; t.style.display = 'block'; setTimeout(() => t.style.display = 'none', 2500); }

load();
