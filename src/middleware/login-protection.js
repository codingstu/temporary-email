import { sha256Hex } from '../utils/password.js';

const WINDOW_SECONDS = 600;
const IP_LIMIT = 30;
const PAIR_LIMIT = 10;
const ACCOUNT_THRESHOLD = 10;

export function securityEvent(event, details = {}) {
  console.log(JSON.stringify({ type: 'security', event, ...details }));
}

function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || 'local';
}

export function loginLimitedResponse(retryAfter) {
  return new Response('登录过于频繁，请稍后重试', {
    status: 429,
    headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' }
  });
}

// This per-location burst filter runs before body parsing and database initialization.
export async function checkLoginBurst(request, limiter) {
  if (!limiter) return null;
  try {
    const { success } = await limiter.limit({ key: clientIp(request) });
    if (!success) {
      securityEvent('login_limited', { scope: 'edge' });
      return loginLimitedResponse(10);
    }
  } catch (_) {
    // D1 still enforces the shared limits if the edge binding is unavailable.
    securityEvent('login_edge_unavailable');
  }
  return null;
}

export async function checkLoginLimit(db, request, username, secret) {
  const now = Math.floor(Date.now() / 1000);
  const window = Math.floor(now / WINDOW_SECONDS) * WINDOW_SECONDS;
  const ip = clientIp(request);
  const [client, pair, account] = await Promise.all([
    sha256Hex(`${secret}:ip:${ip}`),
    sha256Hex(`${secret}:pair:${JSON.stringify([ip, username])}`),
    sha256Hex(`${secret}:account:${username}`)
  ]);
  // Reserve both slots in one write before password verification. A blocked pair
  // must not consume the shared IP budget. Never roll a newer window backwards.
  const { results } = await db.prepare(`
    INSERT INTO login_attempts (key, window_start, attempts)
    SELECT key, ?3, 1 FROM (SELECT ?1 AS key UNION ALL SELECT ?2)
    WHERE NOT EXISTS (
      SELECT 1 FROM login_attempts WHERE key IN (?1, ?2) AND (
        window_start > ?3 OR (window_start = ?3 AND attempts >= CASE key WHEN ?1 THEN ?4 ELSE ?5 END)
      )
    )
    ON CONFLICT(key) DO UPDATE SET
      attempts = CASE WHEN window_start = excluded.window_start THEN attempts + 1 ELSE 1 END,
      window_start = excluded.window_start
    RETURNING key
  `).bind(client, pair, window, IP_LIMIT, PAIR_LIMIT).all();
  if (crypto.getRandomValues(new Uint8Array(1))[0] < 3) {
    await db.prepare('DELETE FROM login_attempts WHERE window_start < ?').bind(window - WINDOW_SECONDS).run();
  }
  return {
    allowed: results.length === 2,
    retryAfter: window + WINDOW_SECONDS - now,
    accountKey: account.slice(0, 16),
    clientKey: client.slice(0, 16),
    async release() {
      // Only refund this successful request, preserving concurrent failures.
      await db.prepare(`UPDATE login_attempts SET attempts = attempts - 1
        WHERE key IN (?, ?) AND window_start = ? AND attempts > 0`).bind(client, pair, window).run();
    },
    async recordFailure() {
      const row = await db.prepare(`
        INSERT INTO login_attempts (key, window_start, attempts) VALUES (?, ?, 1)
        ON CONFLICT(key) DO UPDATE SET
          attempts = CASE WHEN window_start = excluded.window_start THEN attempts + 1 ELSE 1 END,
          window_start = excluded.window_start
        WHERE window_start <= excluded.window_start
        RETURNING attempts
      `).bind(account, window).first();
      // Account-wide pressure slows only failed responses, never a valid login.
      if (row?.attempts > ACCOUNT_THRESHOLD) {
        securityEvent('login_delayed', { account: account.slice(0, 16) });
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
  };
}
