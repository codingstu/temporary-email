import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { checkLoginLimit } from '../src/middleware/login-protection.js';
import { webcrypto } from 'node:crypto';
import worker from '../src/server.js';
import { createD1 } from './d1-fixture.js';
import { getInitializedDatabase } from '../src/db/connection.js';
import { createJwt, verifyJwtWithCache, sessionCredentialVersion } from '../src/middleware/auth.js';
import { sha256Hex, hashPassword, verifyPassword } from '../src/utils/password.js';
import { getJwtPayload } from '../src/api/helpers.js';
import { renderEmailFrame } from '../public/js/modules/email-frame.js';
import { generateRandomId } from '../src/utils/common.js';

globalThis.crypto ||= webcrypto;
const db = createD1();
let r2Reads = 0;
const env = { TEMP_MAIL_DB: db, MAIL_DOMAIN: 'example.test', JWT_TOKEN: 'test-signing-secret-that-is-not-an-api-key', ADMIN_PASSWORD: 'test-admin-password', MAIL_EML: { async get() { r2Reads++; return { text: async () => 'Subject: Fixture\r\n\r\nSecret fixture message' }; } }, ASSETS: { async fetch() { return new Response('<html>fixture</html>', { headers: { 'Content-Type': 'text/html' } }); } } };
const ctx = { waitUntil() {} };
const cookies = {};
const options = (role, userId, mailboxId) => ({ role, username: role === 'admin' ? 'admin' : role === 'user' ? 'alice' : 'own@example.test', userId, mailboxId, mailboxAddress: 'own@example.test' });
async function session(identity, credential) {
  return 'iding-session=' + await createJwt(env.JWT_TOKEN, { ...identity, credentialVersion: await sessionCredentialVersion(credential, env.JWT_TOKEN) });
}
async function fetchAs(path, role, method = 'GET', body, extraHeaders = {}) {
  const headers = { ...(cookies[role] ? { Cookie: cookies[role] } : {}), ...extraHeaders };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return worker.fetch(new Request('https://mail.example.test' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env, ctx);
}

before(async () => {
  await getInitializedDatabase(env);
  const aliceHash = await hashPassword('alice-password');
  const mailboxHash = await hashPassword('mailbox-password');
  await db.batch([
    db.prepare("INSERT INTO users (id, username, password_hash, role, can_send, mailbox_limit) VALUES (1,'admin',NULL,'admin',1,9999), (2,'alice',?,'user',1,10), (3,'bob',?,'user',0,10)").bind(aliceHash, await sha256Hex('bob-password')),
    db.prepare("INSERT INTO mailboxes (id,address,local_part,domain,password_hash,can_login) VALUES (1,'own@example.test','own','example.test',?,1),(2,'other@example.test','other','example.test',NULL,1)").bind(mailboxHash),
    db.prepare('INSERT INTO user_mailboxes (user_id,mailbox_id) VALUES (2,1),(3,2)'),
    db.prepare("INSERT INTO messages (id,mailbox_id,sender,subject,received_at) VALUES (1,1,'fixture','own',CURRENT_TIMESTAMP),(2,2,'fixture','other',CURRENT_TIMESTAMP),(3,1,'fixture','expired',datetime('now','-2 days'))"),
    db.prepare("INSERT INTO sent_emails (id,resend_id,from_addr,to_addrs,subject) VALUES (1,'resend-own','own@example.test','fixture','own'),(2,'resend-other','other@example.test','fixture','other')")
  ]);
  cookies.admin = await session(options('admin', 1), env.ADMIN_PASSWORD);
  cookies.user = await session(options('user', 2), aliceHash);
  cookies.mailbox = await session(options('mailbox', undefined, 1), mailboxHash);
  cookies.guest = await session({ role: 'guest', username: 'guest' }, 'guest-password');
  env.GUEST_PASSWORD = 'guest-password';
});
after(() => db.close());

test('anonymous, forged cookies, JWT signing key and query tokens do not authenticate', async () => {
  assert.equal((await fetchAs('/api/emails?mailbox=own@example.test')).status, 401);
  assert.equal((await fetchAs('/receive', undefined, 'POST', {})).status, 401);
  assert.equal((await fetchAs('/api/session?admin_token=' + env.JWT_TOKEN)).status, 401);
  assert.equal((await fetchAs('/api/session', undefined, 'GET', undefined, { Authorization: 'Bearer ' + env.JWT_TOKEN })).status, 401);
  assert.equal((await fetchAs('/api/session', undefined, 'GET', undefined, { Cookie: cookies.admin + 'tampered' })).status, 401);
  assert.equal(getJwtPayload(new Request('https://test', { headers: { Cookie: cookies.admin } })), null);
});

test('session cache respects expiry and signing-key rotation', async () => {
  const valid = await createJwt(env.JWT_TOKEN, { role: 'user' });
  const cookie = 'iding-session=' + valid;
  assert.ok(await verifyJwtWithCache(env.JWT_TOKEN, cookie));
  assert.equal(await verifyJwtWithCache('rotated-signing-key', cookie), false);
  const expired = await createJwt(env.JWT_TOKEN, { role: 'user', exp: Math.floor(Date.now() / 1000) - 1 });
  assert.equal(await verifyJwtWithCache(env.JWT_TOKEN, 'iding-session=' + expired), false);
});

test('all message operations enforce mailbox ownership including mixed batches and downloads', async () => {
  for (const role of ['user', 'mailbox']) {
    for (const [path, method] of [
      ['/api/emails?mailbox=other@example.test', 'GET'], ['/api/emails?mailbox=other@example.test', 'DELETE'],
      ['/api/email/2', 'GET'], ['/api/email/2', 'DELETE'], ['/api/email/2/download', 'GET'],
      ['/api/emails/batch?ids=1,2', 'GET']
    ]) assert.equal((await fetchAs(path, role, method)).status, 403, `${role} ${method} ${path}`);
    assert.equal((await fetchAs('/api/emails?mailbox=own@example.test', role)).status, 200);
    assert.equal((await fetchAs('/api/emails/batch?ids=1', role)).status, 200);
    assert.equal((await fetchAs('/api/email/1', role)).status, 200);
  }
  assert.equal(r2Reads, 0);
  assert.equal((await fetchAs('/api/emails/batch?ids=1abc', 'user')).status, 400);
  assert.equal((await fetchAs('/api/emails/batch?ids=' + Array(51).fill(1).join(','), 'user')).status, 400);
  assert.equal((await fetchAs('/api/email/2', 'admin')).status, 200);
});

test('24-hour mailbox expiry also covers downloads and batches', async () => {
  await db.prepare("UPDATE messages SET r2_object_key = 'fixture.eml' WHERE id = 3").run();
  for (const path of ['/api/email/3', '/api/email/3/download', '/api/emails/batch?ids=3']) {
    assert.equal((await fetchAs(path, 'mailbox')).status, 404, path);
  }
  assert.equal(r2Reads, 0);
});

test('normal users cannot claim, pin or inspect another user mailbox', async () => {
  assert.equal((await fetchAs('/api/mailboxes/pin?address=other@example.test', 'user', 'POST')).status, 403);
  assert.equal((await fetchAs('/api/mailbox/info?address=other@example.test', 'user')).status, 403);
  assert.equal((await fetchAs('/api/users/3/mailboxes', 'user')).status, 403);
  assert.equal((await fetchAs('/api/create', 'user', 'POST', { local: 'other' })).status, 400);
  assert.equal((await fetchAs('/api/create', 'user', 'POST', { local: 'new-owned' })).status, 200);
  assert.ok(await db.prepare("SELECT 1 FROM user_mailboxes um JOIN mailboxes m ON m.id=um.mailbox_id WHERE um.user_id=2 AND m.address='new-owned@example.test'").first());
  assert.equal((await fetchAs('/api/mailboxes/pin?address=own@example.test', 'user', 'POST')).status, 200);
  assert.equal((await fetchAs('/api/generate?length=100000000', 'admin')).status, 400);
});

test('sent mail and provider operations enforce sender ownership', async () => {
  for (const [path, method] of [
    ['/api/sent?from=other@example.test', 'GET'], ['/api/sent/2', 'GET'], ['/api/sent/2', 'DELETE'],
    ['/api/send/resend-other', 'GET'], ['/api/send/resend-other', 'PATCH'], ['/api/send/resend-other/cancel', 'POST']
  ]) assert.equal((await fetchAs(path, 'user', method)).status, 403, path);
  assert.equal((await fetchAs('/api/sent/1', 'user')).status, 200);
  assert.equal((await fetchAs('/api/sent/2', 'guest')).status, 403);
  assert.equal((await fetchAs('/api/emails?mailbox=other@example.test', 'guest')).status, 200); // mock only
});

test('forwarding and HTTP ingestion require the correct authority', async () => {
  assert.equal((await fetchAs('/api/mailbox/forward', 'user', 'POST', { mailbox_id: 2, forward_to: 'attacker@example.test' })).status, 403);
  assert.equal((await fetchAs('/receive', 'user', 'POST', {})).status, 403);
  assert.equal((await fetchAs('/receive', 'guest', 'POST', {})).status, 403);
});

test('API credentials are optional, separate from JWT and never accepted in URLs', async () => {
  env.ADMIN_API_TOKEN = 'a-separate-32-byte-api-credential-for-tests';
  assert.equal((await fetchAs('/api/session', undefined, 'GET', undefined, { 'X-Admin-Token': env.ADMIN_API_TOKEN })).status, 200);
  assert.equal((await fetchAs('/api/session?admin_token=' + env.ADMIN_API_TOKEN)).status, 401);
  delete env.ADMIN_API_TOKEN;
});

test('mailboxes with no password cannot log in by address', async () => {
  assert.equal((await fetchAs('/api/login', undefined, 'POST', { username: 'other@example.test', password: 'other@example.test' })).status, 401);
  const login = await fetchAs('/api/login', undefined, 'POST', { username: 'own@example.test', password: 'mailbox-password' });
  assert.equal(login.status, 200);
  assert.match(login.headers.get('Set-Cookie'), /HttpOnly; Secure; Path=\/; SameSite=Strict/);
  assert.equal((await fetchAs('/api/login', undefined, 'POST', { username: 'bob', password: 'bob-password' })).status, 200);
  assert.match((await db.prepare('SELECT password_hash FROM users WHERE id=3').first()).password_hash, /^pbkdf2-sha256\$/);
});

test('account pressure delays failed responses without locking out a valid login', async t => {
  const now = 1800000000000;
  t.mock.method(Date, 'now', () => now);
  const account = await sha256Hex(`${env.JWT_TOKEN}:account:admin`);
  await db.prepare('INSERT OR REPLACE INTO login_attempts VALUES (?, ?, 9)').bind(account, now / 1000).run();
  const delays = [];
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => { delays.push(ms); callback(); });
  const earlier = await fetchAs('/api/login', undefined, 'POST', { username: 'admin', password: 'wrong' }, { 'CF-Connecting-IP': '192.0.2.100' });
  assert.equal(earlier.status, 401);
  assert.deepEqual(delays, []);
  const headers = { 'CF-Connecting-IP': '192.0.2.1' };
  const failure = await fetchAs('/api/login', undefined, 'POST', { username: ' Admin ', password: 'wrong' }, headers);
  assert.equal(failure.status, 401);
  const success = await fetchAs('/api/login', undefined, 'POST', { username: 'admin', password: env.ADMIN_PASSWORD }, headers);
  assert.equal(success.status, 200);
  assert.deepEqual(delays, [1000]);
  const { results } = await db.prepare('SELECT attempts FROM login_attempts WHERE window_start = ? ORDER BY attempts').bind(now / 1000).all();
  assert.deepEqual(results.map(row => row.attempts), [1, 1, 1, 1, 11]);
});

test('D1 reserves slots atomically, isolates pairs and preserves a new window on late refunds', async t => {
  let now = 1800000600000;
  t.mock.method(Date, 'now', () => now);
  const request = new Request('https://mail.example.test/api/login', { headers: { 'CF-Connecting-IP': '192.0.2.2' } });
  const reserve = name => checkLoginLimit(db, request, name, env.JWT_TOKEN);
  const reservations = await Promise.all(Array.from({ length: 11 }, () => reserve('fixture')));
  assert.equal(reservations.filter(limit => limit.allowed).length, 10);
  assert.ok((await reserve('other')).allowed);
  const ip = await sha256Hex(`${env.JWT_TOKEN}:ip:192.0.2.2`);
  const count = async () => (await db.prepare('SELECT attempts FROM login_attempts WHERE key = ?').bind(ip).first()).attempts;
  assert.equal(await count(), 11);
  await db.prepare('UPDATE login_attempts SET attempts = 30 WHERE key = ?').bind(ip).run();
  assert.equal((await reserve('third')).allowed, false);
  now += 600000;
  assert.ok((await reserve('fixture')).allowed);
  await reservations.find(limit => limit.allowed).release();
  assert.equal(await count(), 1);
});

test('burst filter rejects before D1, falls back to D1 on outage and preserves retry headers', async t => {
  const ip = '192.0.2.3';
  const request = () => new Request('https://mail.example.test/api/login', {
    method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: JSON.stringify({ username: 'fixture', password: 'fixture' })
  });
  let key;
  const blocked = await worker.fetch(request(), { ...env, TEMP_MAIL_DB: {}, LOGIN_RATE_LIMITER: {
    async limit(input) { key = input.key; return { success: false }; }
  } }, ctx);
  assert.equal(key, ip);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('Retry-After'), '10');
  assert.equal(blocked.headers.get('Cache-Control'), 'no-store');
  const now = 1800001800000;
  t.mock.method(Date, 'now', () => now);
  await db.prepare('INSERT OR REPLACE INTO login_attempts VALUES (?, ?, 30)')
    .bind(await sha256Hex(`${env.JWT_TOKEN}:ip:${ip}`), now / 1000).run();
  const fallback = await worker.fetch(request(), { ...env, LOGIN_RATE_LIMITER: {
    async limit() { throw new Error('offline'); }
  } }, ctx);
  assert.equal(fallback.status, 429);
  assert.equal(fallback.headers.get('Retry-After'), '600');
});

async function siteResponse(path, config) {
  const ASSETS = { async fetch(request) {
    const file = new URL(request.url).pathname;
    return new Response(await readFile(new URL('../public' + file, import.meta.url)));
  } };
  return worker.fetch(new Request('https://mail.example.test' + path), { ...env, ...config, ASSETS }, ctx);
}

test('real site templates escape configuration once and preserve literal replacement text', async () => {
  const config = {
    SITE_NAME: `A & <Mail> "' $1 $& 简约而不简单`, FOOTER_TEXT: '<footer> & $1',
    MAIL_DOMAIN: 'example.test"<&', GUEST_PASSWORD: '', REPO_URL: 'https://example.test/repo?a=1&b=2'
  };
  const escaped = 'A &amp; &lt;Mail&gt; &quot;&#39; $1 $&amp; 简约而不简单';
  const login = await (await siteResponse('/login.html', config)).text();
  assert.ok(login.includes(`<title>登录 - ${escaped}</title>`));
  assert.ok(login.includes(`<h1>登录到${escaped}</h1>`));
  assert.ok(!login.includes('账号：guest'));
  const footer = await (await siteResponse('/templates/footer.html', config)).text();
  assert.ok(footer.includes(`${escaped} - &lt;footer&gt; &amp; $1`));
  const index = await (await siteResponse('/index.html', config)).text();
  assert.ok(index.includes('content="example.test&quot;&lt;&amp;"'));
  const app = await (await siteResponse('/html/app.html', config)).text();
  assert.ok(app.includes('href="https://example.test/repo?a=1&amp;b=2"'));
  assert.ok(app.includes(`class="brand-text">${escaped}</span>`));
  assert.deepEqual(await (await siteResponse('/api/site-config', config)).json(), {
    siteName: config.SITE_NAME, footerText: config.FOOTER_TEXT, repoUrl: config.REPO_URL
  });
});

test('repository links require HTTPS in HTML, JSON and cached browser configuration', async () => {
  const script = await readFile(new URL('../public/js/site-config.js', import.meta.url), 'utf8');
  for (const repoUrl of ['http://example.test/', '/relative', 'https://user@example.test/', 'invalid']) {
    const config = { REPO_URL: repoUrl };
    assert.equal((await (await siteResponse('/api/site-config', config)).json()).repoUrl, '');
    assert.ok(!(await (await siteResponse('/html/app.html', config)).text()).includes('id="repo"'));
    const button = { style: {}, href: '#', removeAttribute(key) { delete this[key]; } };
    runInNewContext(script, {
      URL, window: {}, sessionStorage: { getItem: () => JSON.stringify({ repoUrl, _ts: Date.now() }) },
      document: { querySelectorAll: () => [button], querySelector: () => null }
    });
    assert.equal(button.href, undefined);
    assert.equal(button.style.display, 'none');
  }
});

test('send requests cannot spoof another mailbox even when sending permission is enabled', async () => {
  env.RESEND_API_KEY = 'fixture-key-never-sent';
  assert.equal((await fetchAs('/api/send', 'user', 'POST', { from: 'other@example.test', to: 'fixture@example.test' })).status, 403);
  assert.equal((await fetchAs('/api/send/batch', 'user', 'POST', [{ from: 'own@example.test' }, { from: 'other@example.test' }])).status, 403);
  delete env.RESEND_API_KEY;
});

test('quota checks cannot be bypassed by stale cached counts', async () => {
  await db.prepare('UPDATE users SET mailbox_limit=2 WHERE id=2').run();
  assert.equal((await fetchAs('/api/create', 'user', 'POST', { local: 'over-quota' })).status, 400);
  await db.prepare('UPDATE users SET mailbox_limit=10 WHERE id=2').run();
});

test('Worker-first assets preserve mailbox list access and block the wrong roles', async () => {
  for (const role of ['admin', 'user', 'guest']) assert.equal((await fetchAs('/html/mailboxes.html', role)).status, 200, role);
  assert.equal((await fetchAs('/html/mailboxes.html', 'mailbox')).status, 302);
  assert.equal((await fetchAs('/html/mailbox.html', 'mailbox')).status, 200);
  assert.equal((await fetchAs('/html/admin.html', 'user')).status, 302);
  assert.equal((await fetchAs('/html/mailbox.html')).status, 302);
});

test('password changes, login disablement and user deletion immediately revoke sessions', async () => {
  await db.prepare('UPDATE mailboxes SET can_login=0 WHERE id=1').run();
  assert.equal((await fetchAs('/api/session', 'mailbox')).status, 401);
  await db.prepare('UPDATE mailboxes SET can_login=1 WHERE id=1').run();
  await db.prepare('UPDATE mailboxes SET password_hash=? WHERE id=1').bind(await hashPassword('new-password')).run();
  assert.equal((await fetchAs('/api/session', 'mailbox')).status, 401);
  await db.prepare('DELETE FROM users WHERE id=2').run();
  assert.equal((await fetchAs('/api/session', 'user')).status, 401);
});

test('cross-origin mutations, oversized streamed bodies and private caching are blocked', async () => {
  assert.equal((await fetchAs('/api/login', undefined, 'POST', {}, { Origin: 'https://evil.test' })).status, 403);
  const oversized = new Request('https://mail.example.test/api/login', { method: 'POST', body: 'x'.repeat(5000) });
  assert.equal((await worker.fetch(oversized, env, ctx)).status, 413);
  const response = await fetchAs('/api/session', 'admin');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.ok(response.headers.get('Content-Security-Policy').includes("object-src 'none'"));
  const health = await (await fetchAs('/api/runtime-config-health')).json();
  assert.deepEqual(health, { success: true });
});

test('PBKDF2 passwords use independent salts and preserve legacy password verification', async () => {
  const first = await hashPassword('same-password');
  const second = await hashPassword('same-password');
  assert.notEqual(first, second);
  assert.equal(await verifyPassword('same-password', first), true);
  assert.equal(await verifyPassword('wrong', first), false);
  assert.equal(await verifyPassword('legacy-password', await sha256Hex('legacy-password')), true);
  assert.equal(await verifyPassword('bad', 'pbkdf2-sha256$Infinity$bad$bad'), false);
});

test('HTML email always renders inside an opaque sandbox with a restrictive resource policy', () => {
  const frame = renderEmailFrame('<svg onload="fetch(`/api/emails`)"></svg><script>parent.stolen=1</script><img src="https://evil.test/pixel">');
  assert.ok(frame.startsWith('<iframe '));
  assert.match(frame, /sandbox=""/);
  assert.ok(!frame.includes('allow-scripts') && !frame.includes('allow-same-origin'));
  assert.ok(frame.includes('Content-Security-Policy') && frame.includes("img-src data:"));
  assert.ok(!frame.includes('<script>') && !frame.includes('<svg'));
});

test('random mailbox identifiers are bounded and use the expected alphabet', () => {
  assert.match(generateRandomId(32), /^[a-z0-9]{32}$/);
  assert.throws(() => generateRandomId(1000000));
});
