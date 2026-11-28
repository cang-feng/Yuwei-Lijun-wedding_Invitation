'use strict';

(() => {
  const root = document.getElementById('guestbook');
  if (!root) return;
  const api = window.WeddingBackend;
  const preview = new URLSearchParams(window.location.search).get('preview') === '1';
  const available = Boolean(api && api.status.configured && !preview && !api.status.preview);
  root.classList.add('gb-section');
  root.innerHTML = `
    <div class="gb-shell">
      <div class="gb-heading"><div><p class="gb-eyebrow">YOUR WORDS, OUR JOY</p><h2>把祝福留在这里，<br>把相聚记在心里。</h2></div><p>一句祝福，一次赴约，<br>都是这场婚礼珍贵的一部分。</p></div>
      <div class="gb-service-note" id="gb-service-note" role="status"></div>
      <div class="gb-columns">
        <div class="gb-form-card">
          <div class="gb-tabs" role="tablist" aria-label="祝福或出席登记"><button type="button" role="tab" id="gb-tab-wish" aria-controls="gb-form-panel" aria-selected="true" data-kind="wish">留一句祝福</button><button type="button" role="tab" id="gb-tab-rsvp" aria-controls="gb-form-panel" aria-selected="false" tabindex="-1" data-kind="rsvp">登记出席</button></div>
          <div id="gb-form-panel" role="tabpanel" aria-labelledby="gb-tab-wish">
            <form id="gb-form" novalidate>
              <fieldset id="gb-fields"><legend class="gb-sr-only">给新人的祝福与出席信息</legend>
                <div class="gb-form-grid"><label class="gb-field">你的称呼<span class="gb-required">必填</span><input name="name" type="text" maxlength="40" autocomplete="name" placeholder="方便新人认出你"></label>
                  <label class="gb-field" id="gb-phone-wrap" hidden>联系电话<span class="gb-required">必填，完整号码仅新人可见</span><input name="phone" type="tel" maxlength="32" inputmode="tel" autocomplete="tel" placeholder="用于婚礼联络"></label></div>
                <div id="gb-rsvp-fields" hidden><fieldset class="gb-attendance"><legend>是否出席</legend><div><label><input type="radio" name="attendance" value="yes" checked><span>欣然赴约</span></label><label><input type="radio" name="attendance" value="maybe"><span>稍后确认</span></label><label><input type="radio" name="attendance" value="no"><span>遥寄祝福</span></label></div></fieldset><label class="gb-field gb-count-field" id="gb-count-wrap">出席人数<span class="gb-field-help">包括你自己，1–20 人。</span><input name="guest_count" type="number" min="1" max="20" step="1" value="1" inputmode="numeric"></label></div>
                <label class="gb-field gb-message-field"><span id="gb-message-label">想说的祝福</span><textarea name="message" rows="4" maxlength="500" placeholder="愿你们的每一天，都有相伴的温柔。"></textarea><span class="gb-char-count" id="gb-char-count">0 / 500</span></label>
                <label class="gb-check"><input name="publish_message" type="checkbox"><span id="gb-publish-label">我同意将我的称呼与这条祝福展示在公开祝福墙。</span></label>
                <label class="gb-check"><input name="consent" type="checkbox"><span id="gb-consent-label">我同意将以上称呼与祝福发送给新人。</span></label>
                <p class="gb-privacy" id="gb-privacy">不勾选公开展示时，祝福仅新人可见。留言请勿包含手机号、住址等个人信息。</p>
                <div class="gb-honeypot" aria-hidden="true"><label>Website<input name="website" type="text" tabindex="-1" autocomplete="off"></label></div>
                <div class="gb-form-status" id="gb-form-status" role="status" aria-live="polite" hidden></div>
                <button class="gb-button gb-button-red" id="gb-submit" type="submit">发送祝福</button>
              </fieldset>
            </form>
          </div>
        </div>
        <div class="gb-wall"><div class="gb-wall-heading"><div><p class="gb-eyebrow">WITH LOVE</p><h3>亲友的祝福</h3></div><button class="gb-text-button" id="gb-refresh" type="button">刷新</button></div><p class="gb-wall-caption">这里只展示留言者同意公开的祝福。</p><div class="gb-wishes" id="gb-wishes" aria-live="polite"></div><p class="gb-wall-status" id="gb-wall-status" role="status"></p><button class="gb-button gb-button-outline" id="gb-load-more" type="button" hidden>再看一些祝福</button></div>
      </div>
    </div>`;
  const $ = selector => root.querySelector(selector);
  const form = $('#gb-form');
  const fields = $('#gb-fields');
  const submitButton = $('#gb-submit');
  const tabs = [...root.querySelectorAll('[data-kind]')];
  let kind = 'wish';
  let busy = false;
  let attempt = null;
  let wishesLoading = false;
  let wishesOffset = 0;
  let hasMore = false;
  let wallGeneration = 0;
  const seenWishes = new Set();
  const idleSubmitLabel = () => kind === 'rsvp' ? '提交出席信息' : '发送祝福';

  function formStatus(message, state = 'info') {
    const element = $('#gb-form-status');
    element.textContent = message; element.dataset.state = state; element.hidden = !message;
  }
  function updateAttendance() {
    const yes = form.elements.attendance.value === 'yes';
    $('#gb-count-wrap').hidden = !yes;
    form.elements.guest_count.disabled = !yes || !available || busy;
  }
  function setKind(value, focus = false) {
    if (busy) return;
    kind = value;
    attempt = null;
    tabs.forEach(button => { const active = button.dataset.kind === kind; button.setAttribute('aria-selected', String(active)); button.tabIndex = active ? 0 : -1; if (active && focus) button.focus(); });
    $('#gb-form-panel').setAttribute('aria-labelledby', `gb-tab-${kind}`);
    $('#gb-phone-wrap').hidden = kind !== 'rsvp';
    $('#gb-rsvp-fields').hidden = kind !== 'rsvp';
    $('#gb-message-label').textContent = kind === 'wish' ? '想说的祝福' : '想说的祝福（可选）';
    $('#gb-publish-label').textContent = kind === 'wish' ? '我同意将我的称呼与这条祝福展示在公开祝福墙。' : '我同意将我的称呼、祝福和脱敏手机号展示在公开祝福墙。';
    $('#gb-consent-label').textContent = kind === 'wish' ? '我同意将以上称呼与祝福发送给新人。' : '我同意将以上信息提交给新人，用于婚礼联络与席位安排。';
    $('#gb-privacy').textContent = kind === 'wish' ? '不勾选公开展示时，祝福仅新人可见。留言请勿包含手机号、住址等个人信息。' : '完整手机号、是否出席和出席人数仅新人可见。公开祝福中请勿填写手机号、住址等个人信息。';
    form.elements.publish_message.checked = false;
    form.elements.consent.checked = false;
    submitButton.textContent = available ? idleSubmitLabel() : preview ? '预览中不可提交' : '登记尚未开放';
    formStatus(''); updateAttendance();
  }
  tabs.forEach(button => {
    button.addEventListener('click', () => setKind(button.dataset.kind));
    button.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      setKind(event.key === 'Home' ? 'wish' : event.key === 'End' ? 'rsvp' : kind === 'wish' ? 'rsvp' : 'wish', true);
    });
  });
  form.addEventListener('input', () => { if (!busy) attempt = null; $('#gb-char-count').textContent = `${form.elements.message.value.length} / 500`; });
  form.addEventListener('change', () => { if (!busy) attempt = null; updateAttendance(); });

  function payloadFromForm() {
    const name = form.elements.name.value.trim();
    const enteredPhone = kind === 'rsvp' ? form.elements.phone.value.trim() : '';
    const phone = enteredPhone.replace(/[ ()-]/g, '');
    const attendance = kind === 'rsvp' ? form.elements.attendance.value : '';
    const count = attendance === 'yes' ? Number(form.elements.guest_count.value) : 0;
    const message = form.elements.message.value.trim();
    const publish = form.elements.publish_message.checked;
    if (!name) throw new Error('请填写你的称呼，方便新人认出你。');
    if (name.length > 40) throw new Error('称呼请控制在 40 个字以内。');
    if (kind === 'rsvp' && (!/^[+\d ()-]+$/.test(enteredPhone) || !/^\+?\d{6,15}$/.test(phone))) throw new Error('请填写有效的联系电话，应为 6–15 位数字，可带国际区号加号。');
    if (kind === 'rsvp' && !['yes', 'no', 'maybe'].includes(attendance)) throw new Error('请选择是否出席。');
    if (attendance === 'yes' && (!Number.isInteger(count) || count < 1 || count > 20)) throw new Error('出席人数请填写 1–20 之间的整数，包括你自己。');
    if (kind === 'wish' && !message) throw new Error('写下一句祝福后再发送吧。');
    if (message.length > 500) throw new Error('祝福请控制在 500 个字以内。');
    if (publish && !message) throw new Error('公开展示前，请先填写一条祝福。');
    if (!form.elements.consent.checked) throw new Error('请勾选同意将以上信息发送给新人。');
    return { p_kind: kind, p_name: name, p_phone: phone, p_attendance: attendance, p_guest_count: count, p_message: message, p_publish_message: publish, p_consent: true, p_website: form.elements.website.value };
  }
  function setBusy(value) {
    busy = value; fields.disabled = value || !available;
    tabs.forEach(button => { button.disabled = value; });
    submitButton.disabled = value || !available;
    submitButton.textContent = value ? '正在送达…' : available ? idleSubmitLabel() : preview ? '预览中不可提交' : '登记尚未开放';
    updateAttendance();
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!available || busy) return;
    let payload;
    try {
      const data = payloadFromForm();
      const fingerprint = JSON.stringify(data);
      if (!attempt || attempt.fingerprint !== fingerprint) attempt = { fingerprint, payload: { ...data, p_request_id: api.requestId() } };
      payload = { ...attempt.payload };
    } catch (error) { formStatus(error.message, 'error'); return; }
    setBusy(true); formStatus('正在提交，请稍候。');
    try {
      const result = await api.submit(payload);
      if (!result || result.accepted !== true) throw new Error('尚未收到可确认的结果。');
      attempt = null;
      form.reset(); $('#gb-char-count').textContent = '0 / 500';
      formStatus(payload.p_kind === 'rsvp' ? '出席信息已送达新人，谢谢你的回复。' : payload.p_publish_message ? '祝福已送达，谢谢你与我们分享这份喜悦。' : '祝福已私下送达新人，谢谢你的心意。', 'success');
      if (payload.p_publish_message && payload.p_message) loadWishes(true);
    } catch (error) {
      const message = error.code === 'rate_limited' ? error.message : error.code === 'rejected' ? '填写内容未被接受，请检查称呼、手机号、出席人数和祝福内容后重新提交。' : '暂时未能确认提交成功。请保留当前内容，检查网络后再点一次提交；相同内容会沿用本次请求，避免重复登记。';
      formStatus(message, 'error');
    } finally { setBusy(false); }
  });

  function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric' });
  }
  function appendWish(item) {
    if (seenWishes.has(item.id)) return;
    seenWishes.add(item.id);
    const card = document.createElement('article'); card.className = 'gb-wish';
    const top = document.createElement('div'); top.className = 'gb-wish-top';
    const name = document.createElement('strong'); name.textContent = item.name;
    const meta = document.createElement('span'); meta.textContent = [item.phone_masked, formatDate(item.created_at)].filter(Boolean).join(' · ');
    const message = document.createElement('p'); message.textContent = item.message;
    top.append(name, meta); card.append(top, message); $('#gb-wishes').appendChild(card);
  }
  async function loadWishes(reset = false) {
    if (!available) return;
    if (wishesLoading && !reset) return;
    const generation = reset ? ++wallGeneration : wallGeneration;
    if (reset) { wishesOffset = 0; seenWishes.clear(); $('#gb-wishes').replaceChildren(); hasMore = false; }
    wishesLoading = true; $('#gb-refresh').disabled = true; $('#gb-load-more').disabled = true;
    $('#gb-wall-status').textContent = '正在读取亲友的祝福…';
    const offset = wishesOffset;
    try {
      const page = await api.publicWishes({ limit: 12, offset });
      if (generation !== wallGeneration) return;
      page.items.forEach(appendWish); wishesOffset = offset + page.items.length; hasMore = page.has_more;
      $('#gb-wall-status').textContent = seenWishes.size ? hasMore ? '' : '每一份心意，我们都珍藏。' : '还没有公开的祝福。第一句，留给你来写。';
    } catch {
      if (generation !== wallGeneration) return;
      $('#gb-wall-status').textContent = '暂时无法读取祝福，请稍后点击“刷新”重试。';
    } finally {
      if (generation === wallGeneration) { wishesLoading = false; $('#gb-refresh').disabled = false; $('#gb-load-more').disabled = false; $('#gb-load-more').hidden = !hasMore; }
    }
  }
  $('#gb-refresh').addEventListener('click', () => loadWishes(true));
  $('#gb-load-more').addEventListener('click', () => loadWishes());
  const note = $('#gb-service-note');
  if (preview) { note.textContent = '编辑预览：这里可以查看祝福与出席表单，不会读取或提交任何宾客信息。'; $('#gb-wall-status').textContent = '正式页面开放后，这里将显示经本人同意公开的真实祝福。'; }
  else if (!available) { note.textContent = '新人尚未开放在线祝福与出席登记。欢迎先保存请帖，稍后再来。'; $('#gb-wall-status').textContent = '祝福墙将在开放登记后显示亲友留言。'; }
  else { note.textContent = '请告诉我们你的心意。出席登记中的完整手机号和人数只供新人查看。'; loadWishes(); }
  $('#gb-refresh').hidden = !available;
  setBusy(false);
})();
