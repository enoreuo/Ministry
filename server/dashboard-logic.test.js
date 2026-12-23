const test = require('node:test');
const assert = require('node:assert/strict');
const { highestDegree, csvEscape, toCsv } = require('./dashboard-logic');

test('highestDegree picks the highest recognized qualification', () => {
  assert.equal(highestDegree([
    { degree: 'بكالوريوس' }, { degree: 'ماجستير' }, { degree: 'دكتوراه' }
  ]), 'دكتوراه');
  assert.equal(highestDegree([]), null);
});

test('csvEscape quotes CSV delimiters and prefixes formula cells', () => {
  assert.equal(csvEscape('اسم, آخر'), '"اسم, آخر"');
  assert.equal(csvEscape('قال "نعم"'), '"قال ""نعم"""');
  assert.equal(csvEscape('سطر\nجديد'), '"سطر\nجديد"');
  for (const prefix of ['=', '+', '-', '@', '\t']) {
    assert.equal(csvEscape(`${prefix}1+1`), `'${prefix}1+1`);
  }
  assert.equal(csvEscape('\r1+1'), "\"'\r1+1\"");
});

test('toCsv starts with a UTF-8 BOM and uses CRLF line endings', () => {
  const csv = toCsv(['الاسم', 'الدرجة'], [['أحمد', 'الأولى']]);
  assert.equal(csv.charCodeAt(0), 0xFEFF);
  assert.equal(csv, '\uFEFFالاسم,الدرجة\r\nأحمد,الأولى');
});
