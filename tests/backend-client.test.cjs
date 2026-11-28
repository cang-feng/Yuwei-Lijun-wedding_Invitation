'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const clientSource = fs.readFileSync(path.resolve(__dirname, '../backend-client.js'), 'utf8');
const publicKey = 'sb_publishable_wedding_test_12345678';
const backendUrl = 'https://weddingproject.supabase.co';
function jwt(payload) {
  return Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url') + '.' +
    Buffer.from(JSON.stringify(payload)).toString('base64url') + '.test-signature';
}
function makeClient({ search = '', key = publicKey, url = backendUrl, response } = {}) {
  const calls = [];
  const window = { WEDDING_BACKEND: { url, publishableKey: key }, location: { search } };
  // Public information and administrator data must not touch browser persistence.
  for (const name of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(window, name, { get() { throw new Error('Unexpected storage access: ' + name); } });
  }
  const context = {
    window, URL, URLSearchParams, AbortController, crypto: webcrypto,
    atob: value => Buffer.from(value, 'base64').toString('binary'),
    setTimeout, clearTimeout,
    fetch: async (url, options) => {
      calls.push({ url, options });
      const reply = typeof response === 'function' ? await response(url, options) : response;
      const status = reply?.status ?? 200;
      return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => JSON.stringify(reply?.body ?? { items: [], has_more: false })
      };
    }
  };
  for (const name of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(context, name, { get() { throw new Error('Unexpected storage access: ' + name); } });
  }
  vm.runInNewContext(clientSource, context, { filename: 'backend-client.js' });
  return { api: window.WeddingBackend, calls };
}

test('editing preview blocks every data and authentication request before fetch', async () => {
  const { api, calls } = makeClient({ search: '?preview=1&other=value' });
  const operations = [
    () => api.submit({ p_phone: '13812345678' }),
    () => api.publicWishes(),
    () => api.login('owner@example.test', 'private-password'),
    () => api.adminList({}, 'private-access-token'),
    () => api.adminDelete('record-id', 'private-access-token'),
    () => api.logout('private-access-token')
  ];
  for (const operation of operations) {
    await assert.rejects(operation, error => error.code === 'preview');
  }
  assert.equal(calls.length, 0);
});

test('secret keys and service-role JWTs cannot start a browser backend connection', async () => {
  for (const key of ['sb_secret_private_key_123', jwt({ role: 'service_role' }), jwt({ role: 'authenticated' }), 'not-a-key']) {
    const { api, calls } = makeClient({ key });
    assert.equal(api.status.configured, false);
    await assert.rejects(() => api.publicWishes(), error => error.code === 'not_configured');
    await assert.rejects(() => api.login('owner@example.test', 'password'), error => error.code === 'not_configured');
    assert.equal(calls.length, 0);
  }
});

test('public endpoint returns an explicit field projection with no complete phone or RSVP fields', async () => {
  const { api, calls } = makeClient({ response: { body: {
    items: [{ id: 'wish-1', name: '来宾', phone: '13812345678', phone_masked: '138****5678',
      message: '<img src=x onerror=alert(1)>', attendance: 'yes', guest_count: 3,
      private_note: 'must not leave API boundary', created_at: '2027-01-01T12:00:00Z' }],
    has_more: false
  } } });
  const page = await api.publicWishes();
  assert.deepEqual(Object.keys(page.items[0]).sort(), ['created_at', 'id', 'message', 'name', 'phone_masked']);
  assert.equal(page.items[0].phone_masked, '138****5678');
  assert.equal(JSON.stringify(page).includes('13812345678'), false);
  assert.equal(JSON.stringify(page).includes('private_note'), false);
  // Rendering must use textContent; the client deliberately keeps text as text.
  assert.equal(page.items[0].message, '<img src=x onerror=alert(1)>');
  assert.equal(calls[0].options.cache, 'no-store');
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(calls[0].options.referrerPolicy, 'no-referrer');
  assert.equal(calls[0].options.headers.apikey, publicKey);
  assert.equal('Authorization' in calls[0].options.headers, false);
});

test('a full phone followed or preceded by mask characters is never accepted as a masked phone', async () => {
  const invalidMasks = ['13812345678', '13812345678**', '**13812345678',
    '13812345678****0000', '138****5678 13812345678', '138****5678<script>', '138*5678'];
  const { api } = makeClient({ response: { body: {
    items: invalidMasks.map((phone_masked, index) => ({ id: String(index), name: '宾客', message: '祝福', phone_masked })),
    has_more: false
  } } });
  const page = await api.publicWishes();
  assert.deepEqual(Array.from(page.items, item => item.phone_masked), invalidMasks.map(() => ''));
  assert.equal(JSON.stringify(page).includes('13812345678'), false);
});

test('administrator operations require an access token before making any request', async () => {
  const { api, calls } = makeClient();
  await assert.rejects(() => api.adminList(), error => error.code === 'expired');
  await assert.rejects(() => api.adminDelete('record-id'), error => error.code === 'expired');
  assert.equal(calls.length, 0);
});

test('expired or revoked admin permissions produce a clear authorization failure without echoing response data', async () => {
  for (const status of [401, 403]) {
    const { api } = makeClient({ response: { status, body: { phone: '13812345678', message: 'internal secret details' } } });
    await assert.rejects(() => api.adminList({}, 'private-access-token'), error => {
      assert.equal(error.code, status === 401 ? 'expired' : 'forbidden');
      assert.equal(error.status, status);
      assert.equal(error.message.includes('13812345678'), false);
      assert.equal(error.message.includes('internal secret'), false);
      return true;
    });
  }
});

test('invalid public page responses fail closed rather than yielding partially checked records', async () => {
  const bodies = [
    { items: [], has_more: true },
    { items: [{ id: '1', name: '来宾', message: null }], has_more: false },
    { items: [{ id: '1', name: '来宾', message: '祝福' }], has_more: 'false' }
  ];
  for (const body of bodies) {
    const { api } = makeClient({ response: { body } });
    await assert.rejects(() => api.publicWishes(), error => error.code === 'invalid_response');
  }
});
