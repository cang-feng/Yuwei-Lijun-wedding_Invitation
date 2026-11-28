'use strict';

(() => {
  const $ = selector => document.querySelector(selector);
  const form = $('#editor-form');
  const frame = $('#preview-frame');
  const utils = window.WeddingConfigUtils;
  const storageKey = `wedding-config-draft:v1:${window.location.pathname.replace(/edit\.html$/i, '')}`;
  const clone = value => JSON.parse(JSON.stringify(value));
  const fingerprint = value => JSON.stringify(Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])));
  const isFile = window.location.protocol === 'file:';
  const previewOrigin = isFile ? '*' : window.location.origin;
  const inputs = [...form.querySelectorAll('[data-config]')];
  let publishedConfig;
  let lastValidConfig;
  let previewReady = false;
  let previewTimer;
  let toastTimer;
  let draftAvailable = false;
  let restoreResolver = null;
  let lastExported = '';

  function toast(message) {
    clearTimeout(toastTimer);
    const element = $('#editor-toast');
    element.textContent = message;
    element.classList.add('visible');
    toastTimer = setTimeout(() => element.classList.remove('visible'), 5200);
  }

  function showErrors(errors) {
    const list = $('#validation-list');
    const labels = { groom: '新郎姓名', bride: '新娘姓名', city: '婚礼城市', venue: '酒店或场地名称', hall: '宴会厅', address: '详细地址', contactName: '联系人称呼', contactPhone: '联系电话', siteTitle: '浏览器标题', headlineLine1: '封面标题第一行', headlineLine2: '封面标题第二行', subtitle: '封面短句', invitationSalutation: '邀请函称呼', invitationText: '邀请函正文', closingTitle: '结尾标题', closingText: '结尾短句', mapUrl: '地图导航链接', coverImage: '封面照片', musicUrl: '自选音乐', showDraftBadge: '初稿提示开关', musicEnabled: '音乐开关', lunarDate: '农历日期', showLunarDate: '农历显示开关' };
    list.replaceChildren();
    errors.forEach(message => {
      const item = document.createElement('li');
      item.textContent = String(message).replace(/\b(groom|bride|city|venue|hall|address|contactName|contactPhone|siteTitle|headlineLine1|headlineLine2|subtitle|invitationSalutation|invitationText|closingTitle|closingText|mapUrl|coverImage|musicUrl|showDraftBadge|musicEnabled|lunarDate|showLunarDate)\b/g, key => labels[key]);
      list.appendChild(item);
    });
    $('#validation-panel').hidden = errors.length === 0;
  }

  function rawFormConfig() {
    const config = { schemaVersion: 1 };
    inputs.forEach(input => {
      const key = input.dataset.config;
      if (input.type === 'checkbox') config[key] = input.checked;
      else if (key === 'photoUrls') config[key] = input.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      else if (key === 'themeColor') config[key] = $('#theme-hex').value.trim();
      else config[key] = input.value;
    });
    return config;
  }

  function updatePhotoCount() {
    const count = form.elements.photoUrls.value.split(/\r?\n/).filter(line => line.trim()).length;
    const label = $('#photo-count');
    label.textContent = `${count} / 6 张`;
    label.classList.toggle('over-limit', count > 6);
  }

  function updateLunarPreview() {
    const date = form.elements.date.value;
    const custom = form.elements.lunarDate.value.trim().replace(/^农历\s*/, '');
    const automatic = window.WeddingLunar ? window.WeddingLunar.getLunarDate(date) : '';
    const display = custom || automatic;
    $('#lunar-auto').textContent = display ? `农历 ${display}` : date ? '请手动填写农历日期' : '选择公历日期后显示';
    $('#lunar-status').textContent = !form.elements.showLunarDate.checked ? '当前关闭农历显示。' : custom ? '当前使用你手动填写的农历文字。' : automatic ? '农历已自动换算，将同步到封面、日期卡片和邀请函。' : date ? '自动换算支持 2025—2030 年；其他日期请展开下方手动填写。' : '公历和农历会一起显示。';
  }

  function markChanges() {
    updatePhotoCount();
    updateLunarPreview();
    const current = fingerprint(rawFormConfig());
    const initial = fingerprint(publishedConfig);
    $('#change-state').textContent = current === initial ? (isFile ? '随包配置 · 尚未修改' : '已发布配置 · 尚未修改') : current === lastExported ? '配置已导出 · 待上传' : '正在编辑 · 尚未上传';
  }

  function applyToForm(config) {
    const normalized = utils.normalize(config);
    inputs.forEach(input => {
      const value = normalized[input.dataset.config];
      if (input.type === 'checkbox') input.checked = Boolean(value);
      else if (input.dataset.config === 'photoUrls') input.value = (value || []).join('\n');
      else input.value = value == null ? '' : String(value);
    });
    $('#theme-hex').value = normalized.themeColor;
    showErrors([]);
    markChanges();
    updatePreview();
  }

  function validatedForm() {
    const raw = rawFormConfig();
    let errors;
    try { errors = utils.validate(raw); }
    catch (error) { errors = [error.message || '配置检查失败，请检查填写内容。']; }
    showErrors(errors);
    if (errors.length) return null;
    return utils.normalize(raw);
  }

  function sendPreview() {
    if (!previewReady || !lastValidConfig || !frame.contentWindow) return;
    frame.contentWindow.postMessage({ type: 'wedding-preview', config: clone(lastValidConfig) }, previewOrigin);
  }

  function requestPreviewHandshake() {
    if (frame.contentWindow) frame.contentWindow.postMessage({ type: 'wedding-preview-request' }, previewOrigin);
  }

  function updatePreview() {
    clearTimeout(previewTimer);
    markChanges();
    const config = validatedForm();
    if (!config) {
      $('#preview-state').textContent = '有信息需要检查，预览保留最近一次有效内容。';
      return;
    }
    lastValidConfig = config;
    sendPreview();
    $('#preview-state').textContent = previewReady ? '预览已更新 · 修改尚未上传到线上' : '正在载入手机预览…';
  }

  function queuePreview() {
    markChanges();
    clearTimeout(previewTimer);
    previewTimer = setTimeout(updatePreview, 200);
  }

  function readDraft() {
    try {
      const text = localStorage.getItem(storageKey);
      if (!text) return null;
      const record = JSON.parse(text);
      if (!record || typeof record !== 'object' || !record.config) throw new Error('草稿内容不完整。');
      const errors = utils.validate(record.config);
      if (errors.length) throw new Error('本机草稿中有不符合格式的内容。');
      return { config: utils.normalize(record.config), savedAt: record.savedAt };
    } catch (error) {
      $('#draft-state').textContent = '暂时无法读取本机草稿；你仍可下载配置文件保存修改。';
      return null;
    }
  }

  function draftDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN', { hour12: false });
  }

  function refreshDraftState() {
    let rawExists = false;
    try { rawExists = Boolean(localStorage.getItem(storageKey)); }
    catch {
      draftAvailable = false;
      $('#restore-draft').disabled = true;
      $('#draft-state').textContent = '当前浏览器不允许保存本机草稿，请用“下载 config.js”保留修改。';
      return;
    }
    const draft = rawExists ? readDraft() : null;
    draftAvailable = Boolean(draft);
    $('#restore-draft').disabled = !draftAvailable;
    if (draft) $('#draft-state').textContent = `本机草稿：${draftDate(draft.savedAt) || '已有保存内容'}。点击“恢复本机草稿”后才会填入表单。`;
    else if (!rawExists) $('#draft-state').textContent = '此浏览器还没有草稿。点击保存后，下次可从这里恢复。';
  }

  function confirmReplacement(message, confirmText = '确认恢复') {
    const dialog = $('#replace-dialog');
    $('#replace-message').textContent = message;
    dialog.querySelector('[value="replace"]').textContent = confirmText;
    return new Promise(resolve => {
      if (restoreResolver) restoreResolver(false);
      restoreResolver = resolve;
      dialog.returnValue = '';
      dialog.showModal();
    });
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch {
      const area = document.createElement('textarea');
      area.value = text; area.readOnly = true;
      area.style.cssText = 'position:fixed;left:-10000px;top:0';
      document.body.appendChild(area); area.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { /* download remains available */ }
      area.remove(); return ok;
    }
  }

  function setView(mode) {
    const previewMode = mode === 'preview';
    document.body.classList.toggle('is-preview-mode', previewMode);
    $('#show-editor').setAttribute('aria-pressed', String(!previewMode));
    $('#show-preview').setAttribute('aria-pressed', String(previewMode));
    if (previewMode) sendPreview();
  }

  function focusErrors() {
    setView('editor');
    const panel = $('#validation-panel');
    panel.setAttribute('tabindex', '-1');
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  if (!utils || typeof utils.normalize !== 'function' || typeof utils.validate !== 'function' || typeof utils.serialize !== 'function' || typeof utils.parseConfigFile !== 'function') {
    showErrors(['配置工具未能载入。请确认 config.js、config-utils.js、editor.js 和 edit.html 位于同一文件夹，再重新打开。']);
    $('#preview-state').textContent = '配置文件不完整，暂时无法编辑。';
    $('#draft-state').textContent = '请补齐同目录文件后重试。';
    document.querySelectorAll('input,textarea,button').forEach(element => { element.disabled = true; });
    return;
  }

  publishedConfig = utils.normalize(window.WEDDING_CONFIG || utils.DEFAULTS);
  lastValidConfig = clone(publishedConfig);
  if (isFile) $('#restore-published').textContent = '恢复随包配置';
  applyToForm(publishedConfig);
  const initialErrors = utils.validate(window.WEDDING_CONFIG || utils.DEFAULTS);
  if (initialErrors.length) showErrors(initialErrors);
  refreshDraftState();

  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('input', queuePreview);
  form.addEventListener('change', queuePreview);
  $('#theme-color').addEventListener('input', () => { $('#theme-hex').value = $('#theme-color').value; queuePreview(); });
  $('#theme-hex').addEventListener('input', () => {
    if (/^#[0-9a-f]{6}$/i.test($('#theme-hex').value.trim())) $('#theme-color').value = $('#theme-hex').value.trim();
    queuePreview();
  });
  $('#reset-color').addEventListener('click', () => {
    $('#theme-color').value = '#8c2535'; $('#theme-hex').value = '#8c2535'; updatePreview();
  });
  $('#show-editor').addEventListener('click', () => setView('editor'));
  $('#show-preview').addEventListener('click', () => setView('preview'));
  document.querySelectorAll('a[href="#publish-help"]').forEach(link => link.addEventListener('click', () => setView('editor')));
  $('#reload-preview').addEventListener('click', () => {
    previewReady = false;
    $('#preview-state').textContent = '正在重新载入预览…';
    frame.src = `index.html?preview=1&refresh=${Date.now()}`;
  });
  window.addEventListener('message', event => {
    if (event.source !== frame.contentWindow || (!isFile && event.origin !== window.location.origin)) return;
    if (event.data && event.data.type === 'wedding-preview-ready') {
      previewReady = true;
      sendPreview();
      $('#preview-state').textContent = $('#validation-panel').hidden ? '预览已更新 · 修改尚未上传到线上' : '有信息需要检查，预览保留最近一次有效内容。';
    }
  });
  frame.addEventListener('load', () => {
    // Ask again if a cached/local child announced readiness before this script ran.
    requestPreviewHandshake();
    if (previewReady) sendPreview();
  });
  $('#replace-dialog').addEventListener('close', () => {
    const resolve = restoreResolver; restoreResolver = null;
    if (resolve) resolve($('#replace-dialog').returnValue === 'replace');
  });

  $('#save-draft').addEventListener('click', () => {
    const config = validatedForm();
    if (!config) { focusErrors(); return; }
    try {
      localStorage.setItem(storageKey, JSON.stringify({ config, savedAt: new Date().toISOString() }));
      refreshDraftState(); toast('已保存到本机此浏览器；线上请帖尚未更新。');
    } catch { toast('浏览器未能保存本机草稿，请下载 config.js 保留修改。'); }
  });
  $('#restore-draft').addEventListener('click', async () => {
    const draft = readDraft();
    if (!draft) { refreshDraftState(); toast('没有可恢复的本机草稿。'); return; }
    if (!await confirmReplacement('恢复本机草稿会替换表单中的当前内容。没有导出的修改将被覆盖，线上请帖不会改变。')) return;
    applyToForm(draft.config); toast('本机草稿已恢复，可以继续编辑。');
  });
  $('#restore-published').addEventListener('click', async () => {
    const sourceName = isFile ? '随包 config.js' : '本次打开页面时的已发布配置';
    if (!await confirmReplacement(`恢复${sourceName}会替换当前表单内容。本机草稿和线上网页都不会被修改。`)) return;
    applyToForm(publishedConfig); toast(isFile ? '已恢复随包配置。' : '已恢复打开页面时的已发布配置。');
  });
  $('#import-config').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', async event => {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) { showErrors(['配置文件过大。请导入不含照片或音频二进制内容的 config.js（小于 1 MB）。']); focusErrors(); return; }
    try {
      const text = await file.text();
      const imported = utils.parseConfigFile(text);
      const errors = utils.validate(imported);
      if (errors.length) { showErrors(errors); focusErrors(); return; }
      if (!await confirmReplacement('导入配置会替换当前表单内容。导入过程不会运行文件中的 JavaScript，也不会上传到线上。', '确认导入')) return;
      applyToForm(imported); toast('配置已导入，请检查预览。');
    } catch (error) { showErrors([`未能导入：${error.message || '请使用本编辑器导出的 config.js。'}`]); focusErrors(); }
  });
  $('#copy-config').addEventListener('click', async () => {
    const config = validatedForm();
    if (!config) { focusErrors(); return; }
    const ok = await copyText(utils.serialize(config));
    toast(ok ? '配置代码已复制；粘贴到仓库的 config.js 并提交后生效。' : '无法自动复制，请使用“下载 config.js”。');
  });
  $('#export-config').addEventListener('click', () => {
    const config = validatedForm();
    if (!config) { focusErrors(); return; }
    const blob = new Blob([utils.serialize(config)], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'config.js'; document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    lastExported = fingerprint(rawFormConfig()); markChanges();
    toast('配置已导出。上传到 GitHub 替换 config.js 后，线上请帖才会更新。');
  });
  requestPreviewHandshake();
})();
