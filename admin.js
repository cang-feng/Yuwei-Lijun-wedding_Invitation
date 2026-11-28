'use strict';

(() => {
  const $ = selector => document.querySelector(selector);
  const api = window.WeddingBackend;
  const loginForm = $('#admin-login-form');
  const available = Boolean(api && api.status.configured && !api.status.preview);
  const pageSize = 20;
  let accessToken = '';
  let expiresAt = 0;
  let expiryTimer;
  let sessionGeneration = 0;
  let loadGeneration = 0;
  let records = [];
  let statistics = null;
  let currentPage = 1;
  let loading = false;
  let loginBusy = false;
  let selectedForDeletion = null;
  let deletionBusy = false;
  let toastTimer;
  const attendanceLabels = { yes: '欣然赴约', no: '无法到场', maybe: '稍后确认' };

  function toast(message) {
    clearTimeout(toastTimer); $('#admin-toast').textContent = message; $('#admin-toast').classList.add('visible');
    toastTimer = setTimeout(() => $('#admin-toast').classList.remove('visible'), 4800);
  }
  function loadStatus(message) { $('#admin-load-status').textContent = message; $('#admin-load-status').hidden = !message; }
  function setLoading(value) {
    loading = value;
    ['admin-search', 'admin-filter', 'admin-refresh', 'admin-export'].forEach(id => { $(`#${id}`).disabled = value || !accessToken; });
    $('#admin-prev').disabled = value; $('#admin-next').disabled = value;
  }
  function clearRecords() {
    records = []; statistics = null; currentPage = 1; selectedForDeletion = null;
    $('#admin-table-body').replaceChildren(); $('#admin-search').value = ''; $('#admin-filter').value = 'all';
    ['responses', 'attending', 'people', 'wishes'].forEach(name => { $(`#stat-${name}`).textContent = '—'; });
    $('#admin-updated-at').textContent = ''; $('#admin-list-count').textContent = ''; $('#admin-page-state').textContent = '第 1 页';
    $('#admin-delete-summary').textContent = ''; $('#admin-delete-status').textContent = '';
    if ($('#admin-delete-dialog').open) $('#admin-delete-dialog').close();
    $('#admin-empty').hidden = true;
  }
  function clearSession(message = '') {
    sessionGeneration += 1; loadGeneration += 1; accessToken = ''; expiresAt = 0;
    clearTimeout(expiryTimer); clearRecords(); setLoading(false);
    $('#admin-dashboard').hidden = true; $('#admin-login-card').hidden = false; $('#admin-logout').hidden = true;
    loginForm.reset(); loginForm.querySelectorAll('input').forEach(input => { input.disabled = !available; });
    loginBusy = false; deletionBusy = false; $('#admin-login-button').disabled = !available; $('#admin-login-button').textContent = '登录管理页';
    $('#admin-login-status').textContent = message; loadStatus('');
  }
  function requireSession() {
    if (!accessToken || Date.now() >= expiresAt) { clearSession('登录已过期，请重新登录。'); return false; }
    return true;
  }
  function isAuthError(error) { return error && ['expired', 'forbidden'].includes(error.code); }
  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  function filteredRecords() {
    const query = $('#admin-search').value.trim().toLocaleLowerCase();
    const filter = $('#admin-filter').value;
    return records.filter(item => {
      const filterPass = filter === 'all' || filter === 'rsvp' && item.kind === 'rsvp' || filter === 'wish' && item.kind === 'wish' || filter === 'public' && item.publish_message && Boolean(item.message) || ['yes', 'no', 'maybe'].includes(filter) && item.kind === 'rsvp' && item.attendance === filter;
      return filterPass && (!query || [item.name, item.phone, item.message].some(value => value.toLocaleLowerCase().includes(query)));
    });
  }
  function textElement(tag, className, text) { const el = document.createElement(tag); el.className = className; el.textContent = text; return el; }
  function renderRecords() {
    const filtered = filteredRecords();
    const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
    currentPage = Math.min(currentPage, pageCount);
    $('#admin-table-body').replaceChildren();
    filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize).forEach(item => {
      const row = document.createElement('tr');
      const person = document.createElement('td');
      person.append(textElement('div', 'admin-record-name', item.name || '未填写称呼'), textElement('span', 'admin-record-phone', item.phone || '未留电话'), textElement('span', 'admin-record-kind', item.kind === 'rsvp' ? '出席登记' : '单独祝福'));
      const attendance = document.createElement('td');
      const state = textElement('span', 'admin-attendance-label', item.kind === 'rsvp' ? attendanceLabels[item.attendance] || '未填写' : '一份祝福'); state.dataset.attendance = item.attendance; attendance.appendChild(state);
      if (item.kind === 'rsvp' && item.attendance === 'yes') attendance.appendChild(textElement('span', 'admin-record-count', `${item.guest_count} 人到场`));
      const message = document.createElement('td'); message.appendChild(textElement('p', 'admin-record-message', item.message || '未附留言'));
      message.appendChild(textElement('span', item.publish_message && item.message ? 'admin-public-label' : 'admin-record-note', item.publish_message && item.message ? '本人同意公开' : '仅新人可见'));
      const time = document.createElement('td'); time.appendChild(textElement('span', 'admin-record-date', formatDate(item.created_at)));
      const action = document.createElement('td');
      const remove = textElement('button', 'admin-delete-button', '删除'); remove.type = 'button'; remove.setAttribute('aria-label', `删除${item.name || '此宾客'}的记录`); remove.disabled = loading;
      remove.addEventListener('click', () => openDelete(item)); action.appendChild(remove);
      row.append(person, attendance, message, time, action); $('#admin-table-body').appendChild(row);
    });
    $('#admin-list-count').textContent = `共 ${records.length} 条记录 · 当前筛选 ${filtered.length} 条`;
    $('#admin-page-state').textContent = `第 ${currentPage} / ${pageCount} 页`;
    $('#admin-prev').disabled = loading || currentPage <= 1;
    $('#admin-next').disabled = loading || currentPage >= pageCount;
    $('#admin-export').disabled = loading || !records.length || !accessToken;
    $('#admin-empty').hidden = filtered.length > 0 || loading;
    $('#admin-empty h3').textContent = records.length ? '没有找到匹配记录' : '还没有记录';
    $('#admin-empty p').textContent = records.length ? '试试其他称呼、手机号或筛选条件。' : '亲友提交后，回复和祝福会出现在这里。';
  }

  async function loadAllRecords({ firstLogin = false } = {}) {
    if (!requireSession()) return false;
    const token = accessToken; const session = sessionGeneration; const generation = ++loadGeneration;
    setLoading(true); records = []; statistics = null; $('#admin-table-body').replaceChildren(); $('#admin-empty').hidden = true;
    const collected = new Map(); let offset = 0; let latestStats = null;
    loadStatus('正在安全读取全部记录…');
    try {
      while (true) {
        const page = await api.adminList({ limit: 100, offset }, token);
        if (session !== sessionGeneration || generation !== loadGeneration || token !== accessToken) return false;
        const previousSize = collected.size;
        page.items.forEach(item => collected.set(item.id, item));
        latestStats = page.stats; offset += page.items.length;
        if (firstLogin) $('#admin-login-status').textContent = `权限已核验，已读取 ${collected.size} 条记录…`;
        loadStatus(`已读取 ${collected.size} 条记录${page.has_more ? '，正在继续载入…' : '。'}`);
        if (!page.has_more) break;
        if (collected.size === previousSize) throw new Error('分页未能继续。');
      }
      records = [...collected.values()]; statistics = latestStats; currentPage = 1;
      ['responses', 'attending', 'people', 'wishes'].forEach(name => { $(`#stat-${name}`).textContent = String(statistics[name]); });
      $('#admin-updated-at').textContent = `最近读取：${formatDate(new Date().toISOString())}`;
      $('#admin-dashboard').hidden = false; $('#admin-login-card').hidden = true; $('#admin-logout').hidden = false;
      loadStatus(''); return true;
    } catch (error) {
      if (session !== sessionGeneration || generation !== loadGeneration) return false;
      if (isAuthError(error) || firstLogin) clearSession('未能进入管理页。请确认邮箱、密码与管理员授权后重新登录。');
      else { clearRecords(); loadStatus('暂时未能读取完整记录，请检查网络后点击“刷新”。导出功能会在完整读取后恢复。'); }
      return false;
    } finally {
      if (session === sessionGeneration && generation === loadGeneration) { setLoading(false); renderRecords(); }
    }
  }

  loginForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!available || loginBusy) return;
    let email = loginForm.elements.email.value.trim();
    let password = loginForm.elements.password.value;
    if (!email || !password) { $('#admin-login-status').textContent = '请填写邮箱与密码。'; return; }
    loginBusy = true; $('#admin-login-button').disabled = true; $('#admin-login-button').textContent = '正在登录…';
    $('#admin-login-status').textContent = '正在验证登录信息…';
    const generation = ++sessionGeneration;
    const pendingLogin = api.login(email, password);
    loginForm.reset(); email = ''; password = '';
    loginForm.querySelectorAll('input').forEach(input => { input.disabled = true; });
    try {
      const session = await pendingLogin;
      if (generation !== sessionGeneration) return;
      accessToken = session.accessToken; expiresAt = session.expiresAt;
      clearTimeout(expiryTimer); expiryTimer = setTimeout(() => { if (generation === sessionGeneration) clearSession('登录已过期，请重新登录。'); }, Math.max(1, expiresAt - Date.now()));
      $('#admin-login-status').textContent = '正在核验管理员权限…';
      await loadAllRecords({ firstLogin: true });
    } catch {
      if (generation === sessionGeneration) clearSession('未能登录，请检查邮箱和密码后重试。');
    } finally {
      if (generation === sessionGeneration) { loginBusy = false; $('#admin-login-button').disabled = !available; $('#admin-login-button').textContent = '登录管理页'; loginForm.querySelectorAll('input').forEach(input => { input.disabled = !available; }); }
    }
  });
  $('#admin-logout').addEventListener('click', async () => {
    const token = accessToken; clearSession('已清除本页登录状态。');
    try { await api.logout(token); } catch { /* The current page is cleared even when the logout request cannot reach the server. */ }
  });
  $('#admin-refresh').addEventListener('click', () => { if (!loading) loadAllRecords(); });
  $('#admin-search').addEventListener('input', () => { currentPage = 1; renderRecords(); });
  $('#admin-filter').addEventListener('change', () => { currentPage = 1; renderRecords(); });
  $('#admin-prev').addEventListener('click', () => { if (!loading && currentPage > 1) { currentPage -= 1; renderRecords(); } });
  $('#admin-next').addEventListener('click', () => { if (!loading && currentPage * pageSize < filteredRecords().length) { currentPage += 1; renderRecords(); } });

  function csvCell(value) {
    let text = String(value == null ? '' : value).replace(/\u0000/g, '');
    // Prevent spreadsheet formula execution, including prefixes hidden after whitespace.
    if (/^[\s\uFEFF]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }
  $('#admin-export').addEventListener('click', () => {
    if (!requireSession() || loading || !records.length) return;
    const rows = [['记录ID', '类型', '称呼', '完整电话', '是否出席', '出席人数', '祝福内容', '同意公开', '提交时间（北京时间）']];
    records.forEach(item => rows.push([item.id, item.kind === 'rsvp' ? '出席登记' : '单独祝福', item.name, item.phone, attendanceLabels[item.attendance] || '', item.guest_count, item.message, item.publish_message ? '是' : '否', formatDate(item.created_at)]));
    const csv = '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `wedding-guests-${new Date().toISOString().slice(0, 10)}.csv`; document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000); toast(`已导出全部 ${records.length} 条记录。`);
  });
  function openDelete(item) {
    if (!requireSession() || loading || deletionBusy) return;
    selectedForDeletion = item;
    $('#admin-delete-summary').textContent = `你正在删除「${item.name || '未填写称呼'}」的${item.kind === 'rsvp' ? '出席登记' : '祝福'}。`;
    $('#admin-delete-status').textContent = '';
    $('#admin-delete-cancel').disabled = false; $('#admin-delete-confirm').disabled = false; $('#admin-delete-confirm').textContent = '确认删除';
    $('#admin-delete-dialog').showModal(); $('#admin-delete-cancel').focus();
  }
  $('#admin-delete-cancel').addEventListener('click', () => { if (!deletionBusy) $('#admin-delete-dialog').close(); });
  $('#admin-delete-dialog').addEventListener('cancel', event => { if (deletionBusy) event.preventDefault(); });
  $('#admin-delete-dialog').addEventListener('close', () => { selectedForDeletion = null; $('#admin-delete-summary').textContent = ''; $('#admin-delete-status').textContent = ''; });
  $('#admin-delete-confirm').addEventListener('click', async () => {
    if (!requireSession() || !selectedForDeletion || deletionBusy) return;
    const item = selectedForDeletion; const generation = sessionGeneration; const token = accessToken;
    deletionBusy = true; $('#admin-delete-cancel').disabled = true; $('#admin-delete-confirm').disabled = true; $('#admin-delete-confirm').textContent = '正在删除…';
    $('#admin-delete-status').textContent = '正在向登记服务确认删除。';
    try {
      await api.adminDelete(item.id, token);
      if (generation !== sessionGeneration) return;
      $('#admin-delete-dialog').close(); toast('记录已删除。');
      await loadAllRecords();
    } catch (error) {
      if (generation !== sessionGeneration) return;
      if (isAuthError(error)) clearSession('登录已过期或账号无管理权限，请重新登录。');
      else $('#admin-delete-status').textContent = '暂时未能确认删除结果，请稍后重试或刷新列表。';
    } finally {
      if (generation === sessionGeneration) { deletionBusy = false; $('#admin-delete-cancel').disabled = false; $('#admin-delete-confirm').disabled = false; $('#admin-delete-confirm').textContent = '确认删除'; }
    }
  });
  window.addEventListener('pagehide', () => clearSession());
  document.addEventListener('visibilitychange', () => { if (!document.hidden && accessToken && Date.now() >= expiresAt) clearSession('登录已过期，请重新登录。'); });

  if (!available) {
    const message = api && api.status.preview ? '编辑预览不连接登记服务，也不能登录管理页。' : '在线登记服务尚未配置。完成 Supabase 连接与管理员授权后，才能在这里查看真实记录。';
    $('#admin-service-state').textContent = message; $('#admin-service-state').hidden = false;
    loginForm.querySelectorAll('input,button').forEach(element => { element.disabled = true; });
  } else { $('#admin-login-button').disabled = false; }
})();
