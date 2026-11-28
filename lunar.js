/* WeddingLunar — deterministic Chinese lunar dates for 2025–2030.
 *
 * Date facts: Hong Kong Observatory, Gregorian–Lunar Calendar Conversion Tables.
 * https://www.hko.gov.hk/tc/gts/time/conversion.htm
 * Yearly sources (2024 and 2031 provide the two boundary month starts):
 * https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2024c.txt
 * https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2025c.txt
 * https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2026c.txt
 * https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2027c.txt
 * https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2028c.txt
 * https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2029c.txt
 * https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2030c.txt
 * https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2031c.txt
 * Checked 2026-11-28. Dates are China civil dates (Asia/Shanghai).
 *
 * The month-start table is deliberately used instead of Intl's Chinese calendar:
 * some ICU versions put Lunar New Year 2027 one day late. No CDN, network request,
 * system timezone, or Intl implementation is needed. Outside the verified date
 * range the API returns an empty string so the invitation can use a manual value.
 *
 * This is an independent presentation of calendar facts, not an HKO service.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WeddingLunar = factory();
  }
}(typeof window !== 'undefined' ? window :
  (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var DAY_MS = 86400000;
  var SUPPORTED_RANGE = Object.freeze({
    min: '2025-01-01',
    max: '2030-12-31',
    timeZone: 'Asia/Shanghai'
  });
  var STEMS = '甲乙丙丁戊己庚辛壬癸';
  var BRANCHES = '子丑寅卯辰巳午未申酉戌亥';
  var MONTH_NAMES = [
    '', '正月', '二月', '三月', '四月', '五月', '六月',
    '七月', '八月', '九月', '十月', '十一月', '腊月'
  ];
  var DAY_NAMES = [
    '', '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八',
    '初九', '初十', '十一', '十二', '十三', '十四', '十五', '十六',
    '十七', '十八', '十九', '二十', '廿一', '廿二', '廿三', '廿四',
    '廿五', '廿六', '廿七', '廿八', '廿九', '三十'
  ];

  // [Gregorian date of lunar month's first day, lunar year, lunar month].
  // Negative months denote leap months. The final row is an exclusive sentinel.
  var MONTH_STARTS = [
    ['2024-12-31', 2024, 12],
    ['2025-01-29', 2025, 1],
    ['2025-02-28', 2025, 2],
    ['2025-03-29', 2025, 3],
    ['2025-04-28', 2025, 4],
    ['2025-05-27', 2025, 5],
    ['2025-06-25', 2025, 6],
    ['2025-07-25', 2025, -6],
    ['2025-08-23', 2025, 7],
    ['2025-09-22', 2025, 8],
    ['2025-10-21', 2025, 9],
    ['2025-11-20', 2025, 10],
    ['2025-12-20', 2025, 11],
    ['2026-01-19', 2025, 12],
    ['2026-02-17', 2026, 1],
    ['2026-03-19', 2026, 2],
    ['2026-04-17', 2026, 3],
    ['2026-05-17', 2026, 4],
    ['2026-06-15', 2026, 5],
    ['2026-07-14', 2026, 6],
    ['2026-08-13', 2026, 7],
    ['2026-09-11', 2026, 8],
    ['2026-10-10', 2026, 9],
    ['2026-11-09', 2026, 10],
    ['2026-12-09', 2026, 11],
    ['2027-01-08', 2026, 12],
    ['2027-02-06', 2027, 1],
    ['2027-03-08', 2027, 2],
    ['2027-04-07', 2027, 3],
    ['2027-05-06', 2027, 4],
    ['2027-06-05', 2027, 5],
    ['2027-07-04', 2027, 6],
    ['2027-08-02', 2027, 7],
    ['2027-09-01', 2027, 8],
    ['2027-09-30', 2027, 9],
    ['2027-10-29', 2027, 10],
    ['2027-11-28', 2027, 11],
    ['2027-12-28', 2027, 12],
    ['2028-01-26', 2028, 1],
    ['2028-02-25', 2028, 2],
    ['2028-03-26', 2028, 3],
    ['2028-04-25', 2028, 4],
    ['2028-05-24', 2028, 5],
    ['2028-06-23', 2028, -5],
    ['2028-07-22', 2028, 6],
    ['2028-08-20', 2028, 7],
    ['2028-09-19', 2028, 8],
    ['2028-10-18', 2028, 9],
    ['2028-11-16', 2028, 10],
    ['2028-12-16', 2028, 11],
    ['2029-01-15', 2028, 12],
    ['2029-02-13', 2029, 1],
    ['2029-03-15', 2029, 2],
    ['2029-04-14', 2029, 3],
    ['2029-05-13', 2029, 4],
    ['2029-06-12', 2029, 5],
    ['2029-07-11', 2029, 6],
    ['2029-08-10', 2029, 7],
    ['2029-09-08', 2029, 8],
    ['2029-10-08', 2029, 9],
    ['2029-11-06', 2029, 10],
    ['2029-12-05', 2029, 11],
    ['2030-01-04', 2029, 12],
    ['2030-02-03', 2030, 1],
    ['2030-03-04', 2030, 2],
    ['2030-04-03', 2030, 3],
    ['2030-05-02', 2030, 4],
    ['2030-06-01', 2030, 5],
    ['2030-07-01', 2030, 6],
    ['2030-07-30', 2030, 7],
    ['2030-08-29', 2030, 8],
    ['2030-09-27', 2030, 9],
    ['2030-10-27', 2030, 10],
    ['2030-11-25', 2030, 11],
    ['2030-12-25', 2030, 12],
    ['2031-01-23', 2031, 1]
  ];

  function parseDateOnly(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    var year = Number(value.slice(0, 4));
    var month = Number(value.slice(5, 7));
    var day = Number(value.slice(8, 10));
    // The public API is intentionally bounded by the verified official data.
    if (value < SUPPORTED_RANGE.min || value > SUPPORTED_RANGE.max) return null;
    var instant = new Date(Date.UTC(year, month - 1, day));
    if (instant.getUTCFullYear() !== year || instant.getUTCMonth() !== month - 1 ||
        instant.getUTCDate() !== day) return null;
    // UTC is used only for an integer civil-date ordinal, not for local formatting.
    return instant.getTime() / DAY_MS;
  }

  function monthStartOrdinal(row) {
    return Date.UTC(Number(row[0].slice(0, 4)), Number(row[0].slice(5, 7)) - 1,
      Number(row[0].slice(8, 10))) / DAY_MS;
  }

  var START_ORDINALS = MONTH_STARTS.map(monthStartOrdinal);

  function getLunarDateDetails(dateString) {
    var ordinal = parseDateOnly(dateString);
    if (ordinal === null) return null;
    // Each interval has its own verified lunar year/month, including leap months.
    var index = -1;
    for (var i = 0; i < START_ORDINALS.length - 1; i += 1) {
      if (ordinal >= START_ORDINALS[i] && ordinal < START_ORDINALS[i + 1]) {
        index = i;
        break;
      }
    }
    if (index < 0) return null;
    var row = MONTH_STARTS[index];
    var day = ordinal - START_ORDINALS[index] + 1;
    var month = Math.abs(row[2]);
    if (!Number.isInteger(day) || day < 1 || day > 30) return null;
    var yearName = STEMS.charAt((row[1] - 4) % 10) + BRANCHES.charAt((row[1] - 4) % 12);
    var monthName = (row[2] < 0 ? '闰' : '') + MONTH_NAMES[month];
    var dayName = DAY_NAMES[day];
    return {
      text: yearName + '年' + monthName + dayName,
      lunarYear: row[1],
      yearName: yearName,
      month: month,
      monthName: monthName,
      day: day,
      dayName: dayName,
      isLeapMonth: row[2] < 0,
      timeZone: SUPPORTED_RANGE.timeZone,
      source: 'Hong Kong Observatory',
      sourceUrl: 'https://www.hko.gov.hk/tc/gts/time/conversion.htm'
    };
  }

  function getLunarDate(dateString) {
    var details = getLunarDateDetails(dateString);
    return details ? details.text : '';
  }

  function resolveLunarDate(config) {
    if (!config || typeof config !== 'object' || config.showLunarDate === false) return '';
    if (typeof config.lunarDate === 'string' && config.lunarDate.trim()) {
      return config.lunarDate.trim();
    }
    return getLunarDate(config.date);
  }

  return Object.freeze({
    getLunarDate: getLunarDate,
    resolveLunarDate: resolveLunarDate,
    getLunarDateDetails: getLunarDateDetails,
    supportedRange: SUPPORTED_RANGE
  });
}));

