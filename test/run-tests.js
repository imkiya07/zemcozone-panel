'use strict';
/**
 * Offline test suite for the ZemcoZone Panel foundation.
 * Run: npm test   (or: node test/run-tests.js)
 * Covers: vault encrypt/decrypt round-trip + tamper detection, auth
 * helpers (password hashing, session token hashing, role ranks), and
 * the WordPress / Shopify connector request builders + test flows
 * against mock fetch implementations. No network is used.
 */
process.env.VAULT_KEY = process.env.VAULT_KEY || 'test-vault-key-for-local-tests-only';

const assert = require('node:assert');
const vault = require('../src/vault');
const auth = require('../src/auth');
const wordpress = require('../connectors/wordpress');
const shopify = require('../connectors/shopify');
const { MODULES, getModule } = require('../src/modules');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL  ${name}\n      ${err.message}`);
  }
}

function mockFetch(handler) {
  const calls = [];
  const fn = async (url, options) => {
    calls.push({ url, options });
    const r = handler(url, options);
    return {
      status: r.status,
      ok: r.status >= 200 && r.status < 300,
      text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)),
    };
  };
  fn.calls = calls;
  return fn;
}

(async () => {
  console.log('— vault —');
  await test('encrypt/decrypt round-trip preserves the object', () => {
    const creds = { baseUrl: 'https://example.com', username: 'admin', appPassword: 'abcd efgh' };
    const stored = vault.encryptObject(creds);
    assert.strictEqual(typeof stored, 'string');
    assert.ok(!stored.includes('abcd'), 'stored payload must not contain the plaintext secret');
    assert.deepStrictEqual(vault.decryptObject(stored), creds);
  });
  await test('tampered payload fails decryption (GCM auth tag)', () => {
    const stored = JSON.parse(vault.encryptObject({ secret: 'x' }));
    stored.data = Buffer.from('tampered-data').toString('base64');
    assert.throws(() => vault.decryptObject(JSON.stringify(stored)));
  });
  await test('wrong VAULT_KEY cannot decrypt', () => {
    const stored = vault.encryptObject({ secret: 'x' });
    const saved = process.env.VAULT_KEY;
    process.env.VAULT_KEY = 'a-different-key';
    try {
      assert.throws(() => vault.decryptObject(stored));
    } finally {
      process.env.VAULT_KEY = saved;
    }
    assert.deepStrictEqual(vault.decryptObject(stored), { secret: 'x' });
  });
  await test('hintFor exposes only non-secret identifiers', () => {
    assert.strictEqual(vault.hintFor('wordpress', { baseUrl: 'https://a.com', appPassword: 'zz' }), 'https://a.com');
    assert.strictEqual(vault.hintFor('shopify', { storeDomain: 's.myshopify.com', accessToken: 'shpat_x' }), 's.myshopify.com');
  });

  console.log('— auth helpers —');
  await test('password hash verifies and rejects wrong passwords', () => {
    const h = auth.hashPassword('correct horse battery');
    assert.ok(auth.verifyPassword('correct horse battery', h));
    assert.ok(!auth.verifyPassword('wrong', h));
    assert.ok(!auth.verifyPassword('anything', 'not-a-hash'));
  });
  await test('session tokens are random and only their hash is stable', () => {
    const t1 = auth.createSessionToken();
    const t2 = auth.createSessionToken();
    assert.notStrictEqual(t1, t2);
    assert.strictEqual(auth.hashToken(t1), auth.hashToken(t1));
    assert.notStrictEqual(auth.hashToken(t1), t1);
    assert.strictEqual(auth.hashToken(t1).length, 64);
  });
  await test('role ranks order Owner > Admin > Staff', () => {
    assert.ok(auth.roleRank('Owner') > auth.roleRank('Admin'));
    assert.ok(auth.roleRank('Admin') > auth.roleRank('Staff'));
  });
  await test('session expiry is in the future', () => {
    assert.ok(auth.sessionExpiryDate().getTime() > Date.now());
  });

  console.log('— module registry —');
  await test('registry has all 11 modules with the R&D availability states', () => {
    assert.strictEqual(MODULES.length, 11);
    assert.strictEqual(getModule('wordpress').availability, 'available');
    assert.strictEqual(getModule('shopify').availability, 'available');
    assert.strictEqual(getModule('facebook_page').availability, 'available');
    assert.strictEqual(getModule('meta_ads').availability, 'approval');
    assert.strictEqual(getModule('amazon_seller').availability, 'approval');
    assert.strictEqual(getModule('amazon_ppc').availability, 'approval');
    assert.strictEqual(getModule('tiktok_ads').availability, 'approval');
    assert.strictEqual(getModule('tiktok_shop').availability, 'approval');
    assert.strictEqual(getModule('walmart_seller').availability, 'approval');
    assert.strictEqual(getModule('tiktok_video').availability, 'draft_only');
    assert.strictEqual(getModule('walmart_ppc').availability, 'locked');
    assert.ok(getModule('walmart_ppc').requirement.includes('Partner Network'));
    for (const m of MODULES) assert.ok(m.requirement.length > 20, `${m.key} needs a requirement text`);
  });

  console.log('— wordpress connector —');
  const wpCreds = { baseUrl: 'https://site.example.com/', username: 'admin', appPassword: 'abcd efgh ijkl' };
  await test('request builder: /users/me URL + Basic auth (spaces stripped from app password)', () => {
    const req = wordpress.buildMeRequest(wpCreds);
    assert.strictEqual(req.url, 'https://site.example.com/wp-json/wp/v2/users/me');
    const expected = 'Basic ' + Buffer.from('admin:abcdefghijkl').toString('base64');
    assert.strictEqual(req.options.headers.Authorization, expected);
  });
  await test('testConnection succeeds against a mock WP site', async () => {
    const fetchImpl = mockFetch((url) => {
      if (url.endsWith('/wp-json/wp/v2/users/me')) return { status: 200, body: { id: 1, name: 'Admin', slug: 'admin', roles: ['administrator'] } };
      if (url.endsWith('/wp-json/')) return { status: 200, body: { name: 'Demo Site', description: '', url: 'https://site.example.com' } };
      return { status: 404, body: {} };
    });
    const r = await wordpress.testConnection(wpCreds, fetchImpl);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.site.name, 'Demo Site');
    assert.strictEqual(fetchImpl.calls.length, 2);
  });
  await test('testConnection reports 401 without throwing', async () => {
    const fetchImpl = mockFetch(() => ({ status: 401, body: { code: 'rest_forbidden', message: 'Sorry, you are not allowed.' } }));
    const r = await wordpress.testConnection(wpCreds, fetchImpl);
    assert.strictEqual(r.ok, false);
    assert.ok(r.message.includes('401'));
  });
  await test('testConnection rejects non-HTTPS base URLs', async () => {
    const r = await wordpress.testConnection({ ...wpCreds, baseUrl: 'http://site.example.com' }, mockFetch(() => ({ status: 200, body: {} })));
    assert.strictEqual(r.ok, false);
  });
  await test('getData maps posts/pages to the slim shape', async () => {
    const fetchImpl = mockFetch((url) => {
      if (url.includes('/posts')) return { status: 200, body: [{ id: 5, title: { rendered: 'Hello' }, status: 'publish', date: '2026-01-01', modified: '2026-01-02', link: 'https://site.example.com/hello' }] };
      if (url.includes('/pages')) return { status: 200, body: [] };
      return { status: 404, body: {} };
    });
    const d = await wordpress.getData(wpCreds, fetchImpl);
    assert.strictEqual(d.posts[0].title, 'Hello');
    assert.deepStrictEqual(d.pages, []);
  });

  console.log('— shopify connector —');
  const shCreds = { storeDomain: 'https://demo-store.myshopify.com/', accessToken: 'shpat_testtoken' };
  await test('request builder: GraphQL endpoint, token header, shop query', () => {
    const req = shopify.buildShopRequest(shCreds);
    assert.strictEqual(req.url, 'https://demo-store.myshopify.com/admin/api/2025-01/graphql.json');
    assert.strictEqual(req.options.method, 'POST');
    assert.strictEqual(req.options.headers['X-Shopify-Access-Token'], 'shpat_testtoken');
    assert.ok(JSON.parse(req.options.body).query.includes('shop'));
  });
  await test('testConnection succeeds against a mock Shopify response', async () => {
    const fetchImpl = mockFetch(() => ({
      status: 200,
      body: { data: { shop: { name: 'Demo Store', myshopifyDomain: 'demo-store.myshopify.com', currencyCode: 'USD', plan: { displayName: 'Basic' } } } },
    }));
    const r = await shopify.testConnection(shCreds, fetchImpl);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.shop.name, 'Demo Store');
  });
  await test('testConnection reports HTTP 401 and GraphQL errors', async () => {
    const r401 = await shopify.testConnection(shCreds, mockFetch(() => ({ status: 401, body: {} })));
    assert.strictEqual(r401.ok, false);
    const rErr = await shopify.testConnection(shCreds, mockFetch(() => ({ status: 200, body: { errors: [{ message: 'Field shop is missing' }] } })));
    assert.strictEqual(rErr.ok, false);
  });
  await test('testConnection rejects non-myshopify domains', async () => {
    const r = await shopify.testConnection({ storeDomain: 'example.com', accessToken: 'x' }, mockFetch(() => ({ status: 200, body: {} })));
    assert.strictEqual(r.ok, false);
  });
  await test('getData returns shop + product count', async () => {
    const fetchImpl = mockFetch((url, options) => {
      const q = JSON.parse(options.body).query;
      if (q.includes('productsCount')) return { status: 200, body: { data: { productsCount: { count: 42 } } } };
      return { status: 200, body: { data: { shop: { name: 'Demo Store', myshopifyDomain: 'demo-store.myshopify.com' } } } };
    });
    const d = await shopify.getData(shCreds, fetchImpl);
    assert.strictEqual(d.productCount, 42);
    assert.strictEqual(d.shop.name, 'Demo Store');
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error('Test runner crashed:', err);
  process.exit(1);
});
