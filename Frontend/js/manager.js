function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));
}

function fmt(value) {
  if (!value) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : String(value);
}

if (requireRole('hr_manager')) initializeManagerPage();

async function initializeManagerPage() {
  const $ = id => document.getElementById(id);
  const degreeOrder = ['بكالوريوس', 'دبلوم عالي', 'ماجستير', 'دكتوراه', 'بدون مؤهل مسجل'];
  let charts = null;
  let qualificationView = 'total';
  let searchTimer;
  let searchSequence = 0;
  let selectedEmployeeId = null;

  async function getJson(url) {
    const response = await apiFetch(url, { headers: hdr() });
    const result = await readJson(response);
    if (!response.ok) throw new Error(result.error || 'تعذّر تحميل البيانات');
    return result;
  }

  function toast(message) {
    const element = $('managerToast');
    element.textContent = message;
    element.style.display = 'block';
    setTimeout(() => element.style.display = 'none', 3500);
  }

  function showState(container, message, retry = false) {
    container.innerHTML = `<p class="empty">${esc(message)}</p>${retry
      ? '<button type="button" class="btn-ghost" data-retry-charts>إعادة المحاولة</button>' : ''}`;
  }

  async function loadSummary() {
    $('managerError').hidden = true;
    ['activeCount', 'archivedThisYear', 'archivedTotal']
      .forEach(id => { $(id).textContent = 'جارٍ التحميل...'; });
    try {
      const summary = await getJson('/api/manager/summary');
      $('activeCount').textContent = summary.activeCount.toLocaleString('ar');
      $('archivedThisYear').textContent = summary.archivedThisYear.toLocaleString('ar');
      $('archivedTotal').textContent = summary.archivedTotal.toLocaleString('ar');
    } catch (error) {
      ['activeCount', 'archivedThisYear', 'archivedTotal']
        .forEach(id => { $(id).textContent = '—'; });
      $('managerError').querySelector('span').textContent = error.message;
      $('managerError').hidden = false;
    }
  }

  function chartFailure(message = 'تعذّر تحميل الرسم البياني') {
    ['chartGrades', 'chartQualifications', 'chartStates', 'chartHires', 'chartArchiveReasons']
      .forEach(id => showState($(id), message, true));
  }

  function renderBarChart(container, items, labelFor, countFor, ariaText, stack = null) {
    if (!items.length || items.every(item => Number(countFor(item)) === 0)) {
      container.innerHTML = '<p class="detail-empty">لا توجد بيانات لعرضها.</p>';
      return;
    }
    const widthPerItem = 82;
    const width = Math.max(360, items.length * widthPerItem);
    const height = 250;
    const top = 32;
    const bottom = 62;
    const chartHeight = height - top - bottom;
    const max = Math.max(1, ...items.map(countFor));
    const barWidth = Math.min(42, widthPerItem * 0.58);
    const markup = items.map((item, index) => {
      const x = index * widthPerItem + (widthPerItem - barWidth) / 2;
      const value = Number(countFor(item));
      const barHeight = Math.max(value ? 2 : 0, value / max * chartHeight);
      const y = top + chartHeight - barHeight;
      const label = labelFor(item);
      let bar;
      if (stack) {
        let currentY = top + chartHeight;
        bar = stack(item).map((segment, segmentIndex) => {
          if (!segment.count) return '';
          const segmentHeight = segment.count / max * chartHeight;
          currentY -= segmentHeight;
          return `<rect class="chart-segment chart-segment-${segmentIndex % 5}" x="${x}" y="${currentY.toFixed(2)}" width="${barWidth}" height="${segmentHeight.toFixed(2)}"><title>${esc(segment.label)}: ${segment.count}</title></rect>`;
        }).join('');
      } else {
        bar = `<rect class="chart-bar" x="${x}" y="${y.toFixed(2)}" width="${barWidth}" height="${barHeight.toFixed(2)}"><title>${esc(label)}: ${value}</title></rect>`;
      }
      return `${bar}<text class="chart-value" x="${x + barWidth / 2}" y="${Math.max(18, y - 7)}">${value}</text>
        <text class="chart-label" x="${x + barWidth / 2}" y="${height - 24}">${esc(label)}</text>`;
    }).join('');
    const descriptions = items.map(item => `${labelFor(item)}: ${countFor(item)}`).join('، ');
    container.innerHTML = `<div class="chart-scroll"><svg class="manager-chart" role="img" aria-label="${esc(ariaText)}: ${esc(descriptions)}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <desc>${esc(ariaText)}: ${esc(descriptions)}</desc><line class="chart-axis" x1="0" y1="${top + chartHeight}" x2="${width}" y2="${top + chartHeight}"></line>${markup}</svg></div>
      <p class="chart-alt">${esc(ariaText)}: ${esc(descriptions)}</p>`;
  }

  function renderHires(container, items) {
    if (!items.length) {
      container.innerHTML = '<p class="detail-empty">لا توجد بيانات لعرضها.</p>';
      return;
    }
    const width = Math.max(360, items.length * 82);
    const height = 250;
    const top = 35;
    const bottom = 58;
    const chartHeight = height - top - bottom;
    const max = Math.max(1, ...items.map(item => item.count));
    const points = items.map((item, index) => ({
      x: items.length === 1 ? width / 2 : 36 + index * ((width - 72) / (items.length - 1)),
      y: top + chartHeight - (item.count / max * chartHeight),
      ...item
    }));
    const path = points.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y.toFixed(2)}`).join(' ');
    const nodes = points.map(point => `<circle class="chart-point" cx="${point.x}" cy="${point.y.toFixed(2)}" r="5"><title>${point.year}: ${point.count}</title></circle>
      <text class="chart-value" x="${point.x}" y="${Math.max(20, point.y - 12)}">${point.count}</text>
      <text class="chart-label" x="${point.x}" y="${height - 24}">${point.year}</text>`).join('');
    const description = items.map(item => `${item.year}: ${item.count}`).join('، ');
    container.innerHTML = `<div class="chart-scroll"><svg class="manager-chart" role="img" aria-label="التعيينات في كل سنة: ${esc(description)}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <desc>التعيينات في كل سنة: ${esc(description)}</desc><path class="chart-line" d="${path}"></path>${nodes}</svg></div>
      <p class="chart-alt">التعيينات في كل سنة: ${esc(description)}</p>`;
  }

  function renderCharts() {
    if (!charts) return chartFailure();
    renderBarChart($('chartGrades'), charts.byGrade, item => item.label, item => item.count, 'عدد الموظفين حسب الدرجة');
    if (qualificationView === 'total') {
      renderBarChart($('chartQualifications'), charts.byQualification, item => item.label, item => item.count, 'عدد الموظفين حسب أعلى مؤهل');
    } else {
      const grades = [...new Set(charts.byQualificationAndGrade.map(item => item.grade))];
      const items = grades.map(grade => ({
        grade,
        segments: degreeOrder.map(degree => ({
          label: degree,
          count: charts.byQualificationAndGrade.find(item => item.grade === grade && item.qualification === degree)?.count || 0
        }))
      }));
      renderBarChart($('chartQualifications'), items, item => item.grade,
        item => item.segments.reduce((sum, segment) => sum + segment.count, 0),
        'المؤهلات حسب الدرجة', item => item.segments);
      $('chartQualifications').insertAdjacentHTML('beforeend', `<div class="chart-legend" aria-label="مفتاح المؤهلات">
        ${degreeOrder.map((degree, index) => `<span><i class="chart-legend-color chart-segment-${index % 5}" aria-hidden="true"></i>${esc(degree)}</span>`).join('')}
      </div>`);
    }
    renderBarChart($('chartStates'), charts.byState, item => item.label, item => item.count, 'عدد الموظفين حسب الولاية');
    renderHires($('chartHires'), charts.hiresPerYear);
    renderBarChart($('chartArchiveReasons'), charts.archiveReasons, item => item.label, item => item.count, 'عدد الأرشيف حسب السبب');
  }

  async function loadCharts() {
    ['chartGrades', 'chartQualifications', 'chartStates', 'chartHires', 'chartArchiveReasons']
      .forEach(id => { $(id).innerHTML = '<p class="empty">جارٍ التحميل...</p>'; });
    try {
      charts = await getJson('/api/manager/charts');
      renderCharts();
    } catch (error) {
      charts = null;
      chartFailure(error.message);
    }
  }

  function detailItem(label, value, date = false) {
    const shown = value === null || value === undefined || value === '' ? '—' : date ? fmt(value) : value;
    return `<div class="detail-item"><span>${esc(label)}</span><strong>${esc(shown)}</strong></div>`;
  }

  function detailSection(title, fields) {
    return `<section class="detail-section"><h3>${esc(title)}</h3><div class="detail-grid">${
      fields.map(([label, value, date]) => detailItem(label, value, date)).join('')
    }</div></section>`;
  }

  function displayTimestamp(value) {
    if (!value) return '—';
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime())
      ? fmt(value)
      : new Intl.DateTimeFormat('ar', { dateStyle: 'medium', timeStyle: 'short' }).format(parsed);
  }

  function renderEmployee(employee, history) {
    const qualifications = employee.qualifications.length ? employee.qualifications.map(item =>
      `<article class="qualification-card"><h4>${esc(item.degree)}</h4><div class="detail-grid">${detailItem('التخصص', item.major)}</div></article>`
    ).join('') : '<p class="detail-empty">لا توجد مؤهلات مسجلة.</p>';
    const changes = history.length ? history.map(item => {
      let detail = item.detail || '—';
      try {
        const parsed = JSON.parse(detail);
        detail = typeof parsed === 'string' ? parsed : JSON.stringify(parsed, null, 2);
      } catch (_error) {}
      const actionNames = { add: 'إضافة', edit: 'تعديل', archive: 'أرشفة', restore: 'استرجاع' };
      return `<article class="history-item"><strong>${esc(actionNames[item.action] || item.action)}</strong>
        <span>${esc(displayTimestamp(item.timestamp))} — ${esc(item.username || '—')}</span><pre>${esc(detail)}</pre></article>`;
    }).join('') : '<p class="detail-empty">لا توجد تغييرات مسجلة.</p>';
    const created = employee.createdBy;
    const edited = employee.lastEditedBy;
    return `<div class="employee-audit-summary">
      <p>أدخله: ${esc(created ? `${created.name} — ${displayTimestamp(created.at)}` : '—')}</p>
      <p>آخر تعديل: ${esc(edited ? `${edited.name} — ${displayTimestamp(edited.at)}` : '—')}</p>
    </div>
    ${detailSection('البيانات الأساسية', [
      ['رقم الأسبقية', employee.rankNo || '—'], ['رقم الاستمارة', employee.formNo], ['رقم الفهرست', employee.fileNo],
      ['الاسم', employee.name], ['الولاية', employee.state], ['تاريخ الميلاد', employee.birthDate, true],
      ['الدرجة', employee.grade], ['تاريخ التعيين', employee.hireDate, true],
      ['تاريخ آخر ترقية', employee.lastPromotionDate, true]
    ])}
    ${employee.archived ? detailSection('بيانات الأرشفة', [
      ['سبب الأرشفة', employee.archiveReason], ['تاريخ الأرشفة', employee.archiveDate, true],
      ['أرشف بواسطة', employee.archivedBy]
    ]) : ''}
    <section class="detail-section"><h3>المؤهلات</h3>${qualifications}</section>
    ${detailSection('الملاحظات والمصدر', [['الملاحظات', employee.notes], ['المصدر', employee.source]])}
    <details class="detail-section history-section" open><summary>تاريخ التغييرات</summary>
      <div class="history-list">${changes}</div></details>`;
  }

  async function openEmployee(id) {
    selectedEmployeeId = id;
    $('employeeTitle').textContent = 'ملف الموظف';
    $('employeeDetails').innerHTML = '<p class="empty">جارٍ تحميل ملف الموظف...</p>';
    $('employeeDialog').showModal();
    try {
      const [employee, history] = await Promise.all([
        getJson(`/api/manager/employees/${encodeURIComponent(id)}`),
        getJson(`/api/manager/employees/${encodeURIComponent(id)}/history`)
      ]);
      if (selectedEmployeeId !== id) return;
      $('employeeTitle').textContent = `ملف الموظف: ${employee.name || ''}`;
      $('employeeDetails').innerHTML = renderEmployee(employee, history);
    } catch (error) {
      if (selectedEmployeeId === id) $('employeeDetails').innerHTML = `<p class="err">${esc(error.message)}</p>`;
    }
  }

  function renderSearchResults(items) {
    const target = $('searchResults');
    target.hidden = items.length === 0;
    target.innerHTML = items.map(item => `<button type="button" class="search-result" role="option"
      aria-selected="false" data-employee-id="${Number(item.id)}">
      <span><strong>${esc(item.name)}</strong><small>${esc(item.grade || '—')}</small></span>
      ${item.archived ? '<span class="status-badge">مؤرشف</span>' : ''}
    </button>`).join('');
  }

  async function searchEmployees() {
    const sequence = ++searchSequence;
    const query = $('employeeSearch').value.trim();
    $('searchError').textContent = '';
    if ([...query].length < 2) {
      $('searchResults').hidden = true;
      $('searchResults').replaceChildren();
      return;
    }
    try {
      const results = await getJson(`/api/manager/search?q=${encodeURIComponent(query)}`);
      if (sequence !== searchSequence) return;
      renderSearchResults(results);
      if (!results.length) $('searchError').textContent = 'لا توجد نتائج';
    } catch (error) {
      if (sequence !== searchSequence) return;
      $('searchResults').hidden = true;
      $('searchError').textContent = error.message;
    }
  }

  async function exportSection(section) {
    const url = `/api/manager/export/${encodeURIComponent(section)}`;
    try {
      const response = await apiFetch(url, { headers: hdr() });
      if (!response.ok) {
        const body = await readJson(response);
        throw new Error(body.error || 'تعذّر تصدير البيانات');
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `${section}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
    } catch (error) {
      toast(error.message);
    }
  }

  $('employeeSearch').addEventListener('input', () => {
    searchSequence++;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(searchEmployees, 300);
  });
  $('clearSearch').addEventListener('click', () => {
    clearTimeout(searchTimer);
    searchSequence++;
    $('employeeSearch').value = '';
    $('searchResults').replaceChildren();
    $('searchResults').hidden = true;
    $('searchError').textContent = '';
    $('employeeSearch').focus();
  });
  $('searchResults').addEventListener('click', event => {
    const button = event.target.closest('button[data-employee-id]');
    if (!button) return;
    searchSequence++;
    $('searchResults').hidden = true;
    openEmployee(button.dataset.employeeId);
  });
  $('employeeSearch').addEventListener('keydown', event => {
    if (event.key === 'Escape') $('searchResults').hidden = true;
  });
  $('retryDashboard').addEventListener('click', loadSummary);
  document.querySelectorAll('[data-close-dialog]').forEach(button => button.addEventListener('click', () => {
    const dialog = $(button.dataset.closeDialog);
    if (dialog) dialog.close();
  }));
  document.querySelectorAll('[data-export]').forEach(button =>
    button.addEventListener('click', () => exportSection(button.dataset.export)));
  document.querySelectorAll('[data-qualification-view]').forEach(button => button.addEventListener('click', () => {
    qualificationView = button.dataset.qualificationView;
    document.querySelectorAll('[data-qualification-view]').forEach(option => {
      const selected = option === button;
      option.classList.toggle('is-selected', selected);
      option.setAttribute('aria-pressed', String(selected));
    });
    const exportButton = document.querySelector('[data-qualification-export]');
    exportButton.dataset.export = qualificationView === 'grade' ? 'byQualificationAndGrade' : 'byQualification';
    if (charts) renderCharts();
  }));
  document.addEventListener('click', event => {
    if (!event.target.closest('.manager-search')) $('searchResults').hidden = true;
    if (event.target.closest('[data-retry-charts]')) loadCharts();
  });

  await Promise.all([loadSummary(), loadCharts()]);
}
