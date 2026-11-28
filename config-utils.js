(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.WeddingConfigUtils = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  const DEFAULTS = Object.freeze({
    schemaVersion: 1,
    groom: '', bride: '', date: '', lunarDate: '', showLunarDate: true, welcomeTime: '', ceremonyTime: '', banquetTime: '',
    city: '', venue: '', hall: '', address: '', mapUrl: '', contactName: '', contactPhone: '',
    siteTitle: '囍逢良辰 · 婚礼请帖', headlineLine1: '良辰已许', headlineLine2: '邀你同喜',
    subtitle: '把爱写进岁月，\n把你写进我们的婚礼。',
    invitationSalutation: '亲爱的家人、朋友：',
    invitationText: '良辰有约，喜事相邀。\n\n我们即将携手步入人生的新阶段，诚挚邀请你出席我们的婚礼。\n\n愿与你共聚一堂，分享这份喜悦，把珍贵的相聚，留在这一天。\n\n期待你的到来，见证我们的幸福。',
    closingTitle: '喜悦有你，更添圆满。',
    closingText: '我们想把这一天的温柔与热闹，都与你分享。',
    themeColor: '#8c2535', showDraftBadge: true, musicEnabled: true,
    coverImage: '', photoUrls: Object.freeze([]), musicUrl: ''
  });
  const LIMITS = {groom:30,bride:30,city:60,venue:120,hall:60,address:240,contactName:30,contactPhone:32,siteTitle:72,headlineLine1:8,headlineLine2:8,subtitle:180,invitationSalutation:60,invitationText:2000,closingTitle:40,closingText:240,mapUrl:2000,coverImage:1500,musicUrl:1500,date:10,lunarDate:40,welcomeTime:5,ceremonyTime:5,banquetTime:5};
  const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  function isValidDate(value) {
    if (typeof value !== 'string') return false;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }
  function isSafeUrl(value, externalOnly = false) {
    if (typeof value !== 'string') return false;
    const url = value.trim();
    if (!url) return true;
    if (/[\u0000-\u0020\u007f<>"'\\]/.test(url)) return false;
    if (/^https:\/\//i.test(url)) {
      try { const parsed = new URL(url); return !!parsed.hostname && !parsed.username && !parsed.password; } catch { return false; }
    }
    if (externalOnly || /^[a-z][a-z\d+.-]*:/i.test(url) || url.startsWith('//') || url.startsWith('/')) return false;
    let decoded;
    try { decoded = decodeURIComponent(url.split(/[?#]/)[0]); } catch { return false; }
    return !decoded.split('/').includes('..') && !/[\\\u0000-\u001f]/.test(decoded);
  }
  function normalize(raw) {
    const source = isRecord(raw) ? raw : {};
    const result = {schemaVersion:1};
    for (const key of Object.keys(LIMITS)) {
      const value = typeof source[key] === 'string' ? source[key].trim() : DEFAULTS[key];
      result[key] = String(value || '').slice(0, LIMITS[key]);
    }
    result.themeColor = typeof source.themeColor === 'string' && /^#[\da-f]{6}$/i.test(source.themeColor) ? source.themeColor.toLowerCase() : DEFAULTS.themeColor;
    result.showDraftBadge = typeof source.showDraftBadge === 'boolean' ? source.showDraftBadge : DEFAULTS.showDraftBadge;
    result.showLunarDate = typeof source.showLunarDate === 'boolean' ? source.showLunarDate : DEFAULTS.showLunarDate;
    result.musicEnabled = typeof source.musicEnabled === 'boolean' ? source.musicEnabled : DEFAULTS.musicEnabled;
    result.photoUrls = Array.isArray(source.photoUrls) ? source.photoUrls.filter(v => typeof v === 'string').map(v => v.trim()).filter(v => v && isSafeUrl(v)).slice(0,6) : [];
    for (const key of ['mapUrl','coverImage','musicUrl']) if (!isSafeUrl(result[key],key === 'mapUrl')) result[key] = '';
    return result;
  }
  function validate(raw) {
    if (!isRecord(raw)) return ['配置必须是一个对象。'];
    const errors = [];
    if (raw.schemaVersion !== undefined && raw.schemaVersion !== 1) errors.push('不支持此配置版本，请使用当前编辑器导出的文件。');
    for (const [key,max] of Object.entries(LIMITS)) {
      if (raw[key] !== undefined && typeof raw[key] !== 'string') errors.push(`${key} 必须填写为文字。`);
      else if (typeof raw[key] === 'string' && raw[key].length > max) errors.push(`${key} 超过 ${max} 个字符，请缩短后再导出。`);
    }
    if (typeof raw.date === 'string' && raw.date && !isValidDate(raw.date)) errors.push('请填写真实存在的婚礼日期（年-月-日）。');
    for (const [key,label] of [['welcomeTime','迎宾'],['ceremonyTime','仪式'],['banquetTime','开席']]) if (typeof raw[key] === 'string' && raw[key] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(raw[key])) errors.push(`${label}时间格式应为 HH:mm，例如 11:30。`);
    if (raw.mapUrl && !isSafeUrl(raw.mapUrl,true)) errors.push('地图导航请使用完整的 https:// 分享链接。');
    for (const [key,label] of [['coverImage','封面照片'],['musicUrl','音乐']]) if (raw[key] && !isSafeUrl(raw[key])) errors.push(`${label}请使用 HTTPS 链接或 assets/ 下的相对路径，文件名不要有空格。`);
    if (raw.photoUrls !== undefined && (!Array.isArray(raw.photoUrls) || raw.photoUrls.length > 6 || raw.photoUrls.some(v => typeof v !== 'string' || !isSafeUrl(v)))) errors.push('相册最多添加 6 张照片，每行填写一个 HTTPS 地址或相对路径。');
    if (raw.themeColor !== undefined && (typeof raw.themeColor !== 'string' || !/^#[\da-f]{6}$/i.test(raw.themeColor))) errors.push('主题色应为六位十六进制颜色，例如 #8c2535。');
    if (typeof raw.contactPhone === 'string' && raw.contactPhone && !/^[+\d ()-]{6,32}$/.test(raw.contactPhone)) errors.push('联系电话请只填写数字、加号、空格、括号或短横线。');
    for (const key of ['showDraftBadge','musicEnabled','showLunarDate']) if (raw[key] !== undefined && typeof raw[key] !== 'boolean') errors.push(`${key} 必须为 true 或 false。`);
    const ready = normalize(raw);
    if (raw.showDraftBadge === false && (!ready.groom || !ready.bride || !isValidDate(ready.date) || !ready.venue)) errors.push('关闭初稿提示前，请补齐新人姓名、婚礼日期与酒店名称。');
    return errors;
  }
  function serialize(raw) {
    const errors = validate(raw);
    if (errors.length) throw new Error(errors.join('\n'));
    return 'window.WEDDING_CONFIG = ' + JSON.stringify(normalize(raw),null,2).replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029') + ';\n';
  }
  function parseConfigFile(text) {
    if (typeof text !== 'string' || text.length > 80000) throw new Error('配置文件格式或大小不正确。');
    const match = text.replace(/^\uFEFF/,'').trim().match(/^window\.WEDDING_CONFIG\s*=\s*(\{[\s\S]*\})\s*;?$/);
    if (!match) throw new Error('请导入由本编辑器导出的 config.js 文件。');
    let raw;
    try { raw = JSON.parse(match[1]); } catch { throw new Error('配置不是有效的 JSON，请检查引号与逗号。'); }
    const errors = validate(raw);
    if (errors.length) throw new Error(errors.join('\n'));
    return normalize(raw);
  }
  return {DEFAULTS,normalize,validate,serialize,parseConfigFile,isSafeUrl,isValidDate};
});
