'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const lunarPath = path.resolve(__dirname, '../lunar.js');
const lunar = require(lunarPath);
const source = fs.readFileSync(lunarPath, 'utf8');

// Independent expected dates checked against the Hong Kong Observatory's
// Gregorian–Lunar Calendar Conversion Tables, not against the local ICU result.
// https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2025c.txt
// https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2026c.txt
// https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2027c.txt
// https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2028c.txt
// https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2029c.txt
// https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2030c.txt
const officialCases = [
  ['2025-01-01', '甲辰年腊月初二'],
  ['2025-01-28', '甲辰年腊月廿九'],
  ['2025-01-29', '乙巳年正月初一'],
  ['2025-07-24', '乙巳年六月三十'],
  ['2025-07-25', '乙巳年闰六月初一'],
  ['2025-08-22', '乙巳年闰六月廿九'],
  ['2025-08-23', '乙巳年七月初一'],
  ['2026-02-16', '乙巳年腊月廿九'],
  ['2026-02-17', '丙午年正月初一'],
  ['2027-01-30', '丙午年腊月廿三'],
  ['2027-02-05', '丙午年腊月廿九'],
  ['2027-02-06', '丁未年正月初一'],
  ['2027-03-07', '丁未年正月三十'],
  ['2027-03-08', '丁未年二月初一'],
  ['2028-01-25', '丁未年腊月廿九'],
  ['2028-01-26', '戊申年正月初一'],
  ['2028-02-29', '戊申年二月初五'],
  ['2028-06-22', '戊申年五月三十'],
  ['2028-06-23', '戊申年闰五月初一'],
  ['2028-07-21', '戊申年闰五月廿九'],
  ['2028-07-22', '戊申年六月初一'],
  ['2029-02-12', '戊申年腊月廿九'],
  ['2029-02-13', '己酉年正月初一'],
  ['2030-02-02', '己酉年腊月三十'],
  ['2030-02-03', '庚戌年正月初一'],
  ['2030-12-31', '庚戌年腊月初七']
];

test('official dates: lunar year changes at Lunar New Year; leap months remain distinct', () => {
  for (const [date, expected] of officialCases) {
    assert.equal(lunar.getLunarDate(date), expected, date);
  }
});

test('2027-02-06 follows HKO even on ICU versions that return the previous lunar year', () => {
  assert.equal(lunar.getLunarDate('2027-02-06'), '丁未年正月初一');
  assert.equal(lunar.getLunarDate('2027-02-07'), '丁未年正月初二');
  assert.equal(lunar.getLunarDate('2027-03-07'), '丁未年正月三十');
});

test('the public detail result reports verified lunar year, day, leap flag and China timezone', () => {
  const details = lunar.getLunarDateDetails('2025-07-25');
  assert.equal(details.lunarYear, 2025);
  assert.equal(details.yearName, '乙巳');
  assert.equal(details.month, 6);
  assert.equal(details.monthName, '闰六月');
  assert.equal(details.day, 1);
  assert.equal(details.dayName, '初一');
  assert.equal(details.isLeapMonth, true);
  assert.equal(details.timeZone, 'Asia/Shanghai');
  assert.equal(details.source, 'Hong Kong Observatory');
  assert.equal(lunar.getLunarDateDetails('2025-08-23').isLeapMonth, false);
});

test('invalid dates never roll into the following month or produce fabricated lunar dates', () => {
  const invalid = [
    undefined, null, false, 20270130, {}, [], new Date('2027-01-30T00:00:00Z'),
    '', ' ', '2027-1-30', '2027-01-3', '27-01-30', '2027/01/30',
    '2027-01-30 ', ' 2027-01-30', '2027-01-30T00:00:00Z',
    '2027-00-10', '2027-13-10', '2027-01-00', '2027-01-32',
    '2027-02-29', '2028-02-30', '2027-04-31', 'not-a-date'
  ];
  for (const value of invalid) {
    assert.equal(lunar.getLunarDate(value), '', String(value));
    assert.equal(lunar.getLunarDateDetails(value), null, String(value));
  }
});

test('only the verified 2025–2030 interval is automatically converted', () => {
  assert.deepEqual(lunar.supportedRange, {
    min: '2025-01-01', max: '2030-12-31', timeZone: 'Asia/Shanghai'
  });
  for (const date of ['1901-01-01', '2024-12-31', '2031-01-01', '2100-12-31']) {
    assert.equal(lunar.getLunarDate(date), '', date);
  }
  assert.equal(lunar.getLunarDate('2025-01-01'), '甲辰年腊月初二');
  assert.equal(lunar.getLunarDate('2030-12-31'), '庚戌年腊月初七');
});

test('manual override takes priority; explicit hiding takes priority over both sources', () => {
  assert.equal(lunar.resolveLunarDate({ date: '2027-01-30' }), '丙午年腊月廿三');
  assert.equal(lunar.resolveLunarDate({ date: '2027-01-30', lunarDate: '  ' }), '丙午年腊月廿三');
  assert.equal(lunar.resolveLunarDate({ date: '2027-01-30', lunarDate: '  手工核实日期  ' }), '手工核实日期');
  assert.equal(lunar.resolveLunarDate({ date: '2031-01-01', lunarDate: '手工农历' }), '手工农历');
  assert.equal(lunar.resolveLunarDate({ date: 'invalid', lunarDate: '手工农历' }), '手工农历');
  assert.equal(lunar.resolveLunarDate({ date: '2027-01-30', showLunarDate: false }), '');
  assert.equal(lunar.resolveLunarDate({ date: '2027-01-30', lunarDate: '手工农历', showLunarDate: false }), '');
  assert.equal(lunar.resolveLunarDate({ date: '2027-01-30', lunarDate: 123 }), '丙午年腊月廿三');
  assert.equal(lunar.resolveLunarDate({ date: '2027-01-30', showLunarDate: true }), '丙午年腊月廿三');
  assert.equal(lunar.resolveLunarDate(null), '');
  assert.equal(lunar.resolveLunarDate(), '');
  assert.equal(lunar.resolveLunarDate('2027-01-30'), '');
});

test('the browser UMD export works with no Intl or with an unsupported Intl calendar', () => {
  const contexts = [
    { window: {}, Intl: undefined },
    { window: {}, Intl: { DateTimeFormat() { throw new Error('Unsupported calendar'); } } }
  ];
  for (const context of contexts) {
    vm.runInNewContext(source, context, { filename: 'lunar.js' });
    assert.equal(context.window.WeddingLunar.getLunarDate('2027-01-30'), '丙午年腊月廿三');
    assert.equal(context.window.WeddingLunar.getLunarDate('2027-02-06'), '丁未年正月初一');
    assert.equal(context.window.WeddingLunar.getLunarDate('2031-01-01'), '');
    assert.equal(context.window.WeddingLunar.resolveLunarDate({ lunarDate: ' 手填 ' }), '手填');
  }
});

test('date-only conversion is identical in UTC, China and opposite-side device timezones', () => {
  const dates = ['2027-01-30', '2027-02-06', '2028-02-29', '2028-06-23', '2030-12-31'];
  const expected = JSON.stringify(dates.map(date => lunar.getLunarDate(date)));
  const script = 'const lunar=require(' + JSON.stringify(lunarPath) + ');' +
    'process.stdout.write(JSON.stringify(' + JSON.stringify(dates) + '.map(d=>lunar.getLunarDate(d))))';
  for (const timeZone of ['UTC', 'Asia/Shanghai', 'America/Los_Angeles', 'Pacific/Honolulu', 'Pacific/Kiritimati']) {
    const output = execFileSync(process.execPath, ['-e', script], {
      env: { ...process.env, TZ: timeZone }, encoding: 'utf8'
    });
    assert.equal(output, expected, timeZone);
  }
});
