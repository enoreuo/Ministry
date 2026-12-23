const DEGREE_RANK = Object.freeze({
  'بكالوريوس': 1,
  'دبلوم عالي': 2,
  'ماجستير': 3,
  'دكتوراه': 4
});

function highestDegree(degrees) {
  if (!Array.isArray(degrees)) return null;
  let highest = null;
  for (const value of degrees) {
    const degree = typeof value === 'string' ? value : value && value.degree;
    if (DEGREE_RANK[degree] && (!highest || DEGREE_RANK[degree] > DEGREE_RANK[highest])) {
      highest = degree;
    }
  }
  return highest;
}

function csvEscape(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(columns, rows) {
  const lines = [columns.map(csvEscape).join(',')];
  for (const row of rows) {
    const values = Array.isArray(row) ? row : columns.map(column => row[column]);
    lines.push(values.map(csvEscape).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

module.exports = { highestDegree, csvEscape, toCsv };
