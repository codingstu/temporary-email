import { sha256Hex } from '../utils/password.js';

const WINDOW_SECONDS = 600;

export function securityEvent(event, details = {}) {
  console.log(JSON.stringify({ type: 'security', event, ...details }));
}

// D1 atomic upserts share limits across Worker isolates and locations.
export async function checkLoginLimit(db, request, username, secret) {
  const now = Math.floor(Date.now() / 1000);
  const window = Math.floor(now / WINDOW_SECONDS) * WINDOW_SECONDS;
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const keys = await Promise.all([
    sha256Hex(`${secret}:ip:${ip}`),
    sha256Hex(`${secret}:account:${username}`)
  ]);
  const statements = keys.map(key => db.prepare(`
    INSERT INTO login_attempts (key, window_start, attempts) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET
      attempts = CASE WHEN window_start = excluded.window_start THEN attempts + 1 ELSE 1 END,
      window_start = excluded.window_start
    RETURNING attempts
  `).bind(key, window));
  const results = await db.batch(statements);
  if (crypto.getRandomValues(new Uint8Array(1))[0] < 3) {
    await db.prepare('DELETE FROM login_attempts WHERE window_start < ?').bind(window - WINDOW_SECONDS).run();
  }
  return {
    allowed: results.every((result, i) => Number(result.results?.[0]?.attempts) <= (i === 0 ? 30 : 10)),
    retryAfter: window + WINDOW_SECONDS - now,
    accountKey: keys[1].slice(0, 16),
    clientKey: keys[0].slice(0, 16)
  };
}
