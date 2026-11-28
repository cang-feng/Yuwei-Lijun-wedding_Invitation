'use strict';

(() => {
  const raw = window.WEDDING_BACKEND || {};
  const preview = new URLSearchParams(window.location.search).get('preview') === '1';
  const key = typeof raw.publishableKey === 'string' ? raw.publishableKey.trim() : '';
  let projectUrl = '';
  let legacyAnon = false;
  let configurationIssue = '';

  class BackendError extends Error {
    constructor(code, message, status = 0) { super(message); this.name = 'WeddingBackendError'; this.code = code; this.status = status; }
  }
  function jwtPayload(token) {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      let encoded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      encoded += '='.repeat((4 - encoded.length % 4) % 4);
      return JSON.parse(atob(encoded));
    } catch { return null; }
  }
  try {
    const url = new URL(typeof raw.url === 'string' ? raw.url.trim() : '');
    if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/i.test(url.hostname) || url.port || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) throw new Error('invalid');
    projectUrl = url.origin;
  } catch { configurationIssue = '连接地址尚未配置正确。'; }
  if (key.startsWith('sb_secret_')) configurationIssue = '此配置使用了不可公开的密钥，已停止连接。';
  else if (/^sb_publishable_[A-Za-z0-9_-]{8,}$/.test(key)) { /* public browser key */ }
  else {
    const payload = jwtPayload(key);
    if (payload && payload.role === 'anon') legacyAnon = true;
    else configurationIssue = payload && payload.role === 'service_role' ? '此配置使用了不可公开的密钥，已停止连接。' : '公开连接密钥尚未配置正确。';
  }
  const configured = Boolean(projectUrl && key && !configurationIssue);

  function ensureAvailable() {
    if (preview) throw new BackendError('preview', '编辑预览不会读取或提交宾客信息。');
    if (!configured) throw new BackendError('not_configured', '新人尚未开放在线登记，请稍后再来。');
  }
  async function request(path, body, accessToken = '', mode = 'public') {
    ensureAvailable();
    const headers = { apikey: key, 'Content-Type': 'application/json' };
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    else if (legacyAnon) headers.Authorization = `Bearer ${key}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(`${projectUrl}${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal });
      if (!response.ok) {
        if (mode === 'login') throw new BackendError('auth_failed', '未能登录，请检查邮箱和密码后重试。', response.status);
        if (mode === 'admin' && (response.status === 401 || response.status === 403)) throw new BackendError(response.status === 401 ? 'expired' : 'forbidden', '登录已过期或此账号没有管理权限，请重新登录。', response.status);
        if (response.status === 429) throw new BackendError('rate_limited', '操作较频繁，请稍后再试。', response.status);
        if (response.status >= 400 && response.status < 500) throw new BackendError('rejected', '本次请求未被接受，请检查填写内容后重试。', response.status);
        throw new BackendError('server', '服务暂时不可用，请稍后重试。', response.status);
      }
      if (response.status === 204) return null;
      const text = await response.text();
      if (!text) return null;
      try { return JSON.parse(text); } catch { throw new BackendError('invalid_response', '尚未收到可确认的结果，请稍后重试。'); }
    } catch (error) {
      if (error instanceof BackendError) throw error;
      throw new BackendError(error.name === 'AbortError' ? 'timeout' : 'network', '暂时无法连接，请检查网络后重试。');
    } finally { clearTimeout(timeout); }
  }
  function invalid() { return new BackendError('invalid_response', '尚未收到可确认的结果，请稍后重试。'); }
  function requestId() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    if (typeof crypto.getRandomValues !== 'function') throw new BackendError('unsupported', '当前浏览器不支持安全提交，请换一个浏览器打开。');
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  async function submit(payload) {
    const data = await request('/rest/v1/rpc/wedding_submit', payload);
    if (!data || data.accepted !== true || typeof data.id !== 'string' || !data.id) throw invalid();
    return { id: data.id, accepted: true };
  }
  async function publicWishes({ limit = 12, offset = 0 } = {}) {
    const data = await request('/rest/v1/rpc/wedding_public_wishes', { p_limit: limit, p_offset: offset });
    if (!data || !Array.isArray(data.items) || typeof data.has_more !== 'boolean' || (data.has_more && !data.items.length)) throw invalid();
    const items = data.items.map(item => {
      if (!item || typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.message !== 'string') throw invalid();
      // Never forward a full phone field to the public interface, even if a server response includes one.
      const masked = typeof item.phone_masked === 'string' && item.phone_masked.length <= 16 && /^\+?\d{1,3}\*{3,}\d{2,4}$/.test(item.phone_masked) ? item.phone_masked : '';
      return { id: item.id, name: item.name, phone_masked: masked, message: item.message, created_at: typeof item.created_at === 'string' ? item.created_at : '' };
    });
    return { items, has_more: data.has_more };
  }
  async function login(email, password) {
    const data = await request('/auth/v1/token?grant_type=password', { email, password }, '', 'login');
    if (!data || typeof data.access_token !== 'string' || !data.access_token) throw new BackendError('auth_failed', '未能登录，请检查邮箱和密码后重试。');
    return { accessToken: data.access_token, expiresAt: Date.now() + Math.max(1, Number(data.expires_in) || 3600) * 1000 };
  }
  async function adminList({ limit = 100, offset = 0 } = {}, accessToken) {
    if (!accessToken) throw new BackendError('expired', '请先登录管理页。');
    const data = await request('/rest/v1/rpc/wedding_admin_list', { p_limit: limit, p_offset: offset }, accessToken, 'admin');
    if (!data || !Array.isArray(data.items) || typeof data.has_more !== 'boolean' || !data.stats || (data.has_more && !data.items.length)) throw invalid();
    const statNames = ['responses', 'attending', 'people', 'wishes'];
    if (statNames.some(name => typeof data.stats[name] !== 'number' || !Number.isFinite(data.stats[name]) || data.stats[name] < 0)) throw invalid();
    const items = data.items.map(item => {
      if (!item || typeof item.id !== 'string' || !['wish', 'rsvp'].includes(item.kind)) throw invalid();
      return { id: item.id, kind: item.kind, name: String(item.name || ''), phone: String(item.phone || ''), attendance: String(item.attendance || ''), guest_count: Math.max(0, Number(item.guest_count) || 0), message: String(item.message || ''), publish_message: item.publish_message === true, created_at: String(item.created_at || '') };
    });
    return { items, has_more: data.has_more, stats: Object.fromEntries(statNames.map(name => [name, data.stats[name]])) };
  }
  async function adminDelete(id, accessToken) {
    if (!accessToken) throw new BackendError('expired', '请先登录管理页。');
    const data = await request('/rest/v1/rpc/wedding_admin_delete', { p_id: id }, accessToken, 'admin');
    if (!data || data.deleted !== true) throw invalid();
    return { deleted: true };
  }
  async function logout(accessToken) {
    if (accessToken) await request('/auth/v1/logout', undefined, accessToken, 'admin');
  }
  window.WeddingBackend = Object.freeze({ status: Object.freeze({ configured, preview, configurationIssue }), requestId, submit, publicWishes, login, adminList, adminDelete, logout, BackendError });
})();
