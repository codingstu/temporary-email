import { hashPassword, verifyPassword } from '../utils/password.js';
export { hashPassword, verifyPassword };

/**
 * 认证中间件模块
 * @module middleware/auth
 */

export const COOKIE_NAME = 'iding-session';

// 默认会话过期时间（天）
const DEFAULT_SESSION_EXPIRE_DAYS = 7;

/**
 * 获取会话过期秒数
 * @param {number|string} days - 过期天数
 * @returns {number} 过期秒数
 */
export function getSessionExpireSeconds(days) {
  const d = parseInt(days, 10);
  const validDays = (Number.isFinite(d) && d > 0) ? d : DEFAULT_SESSION_EXPIRE_DAYS;
  return validDays * 24 * 60 * 60;
}

/**
 * 创建JWT令牌
 * @param {string} secret - JWT签名密钥
 * @param {object} extraPayload - 额外的负载数据
 * @param {number} expireDays - 过期天数（可选，默认从环境变量或7天）
 * @returns {Promise<string>} 生成的JWT令牌
 */
export async function createJwt(secret, extraPayload = {}, expireDays = DEFAULT_SESSION_EXPIRE_DAYS) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const expireSeconds = getSessionExpireSeconds(expireDays);
  const payload = { exp: Math.floor(Date.now() / 1000) + expireSeconds, ...extraPayload };
  const encoder = new TextEncoder();
  const data = base64UrlEncode(JSON.stringify(header)) + '.' + base64UrlEncode(JSON.stringify(payload));
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return data + '.' + base64UrlEncode(new Uint8Array(signature));
}

/**
 * 验证JWT令牌
 * @param {string} secret - JWT签名密钥
 * @param {string} cookieHeader - 包含JWT令牌的Cookie头部
 * @returns {Promise<object|false>} 验证成功返回负载对象，失败返回false
 */
export async function verifyJwt(secret, cookieHeader) {
  if (!secret || !cookieHeader) return false;
  const cookie = cookieHeader.split(';').find(c => c.trim().startsWith(`${COOKIE_NAME}=`));
  if (!cookie) return false;
  const token = cookie.split('=')[1];
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const valid = await crypto.subtle.verify('HMAC', key, base64UrlDecode(parts[2]), encoder.encode(parts[0] + '.' + parts[1]));
    if (!valid) return false;
    const header = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[0])));
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return false;
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1])));
    if (!Number.isFinite(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) return false;
    return payload;
  } catch (_) {
    return false;
  }
}

/**
 * 构建会话Cookie字符串
 * @param {string} token - JWT令牌
 * @param {string} reqUrl - 请求URL
 * @param {number} expireDays - 过期天数（可选，默认7天）
 * @returns {string} Cookie字符串
 */
export function buildSessionCookie(token, reqUrl = '', expireDays = DEFAULT_SESSION_EXPIRE_DAYS) {
  const maxAge = getSessionExpireSeconds(expireDays);
  try {
    const u = new URL(reqUrl || 'http://localhost/');
    const isHttps = (u.protocol === 'https:');
    const secureFlag = isHttps ? ' Secure;' : '';
    return `${COOKIE_NAME}=${token}; HttpOnly;${secureFlag} Path=/; SameSite=Strict; Max-Age=${maxAge}`;
  } catch (_) {
    return `${COOKIE_NAME}=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${maxAge}`;
  }
}

/**
 * 验证邮箱登录
 * @param {string} emailAddress - 邮箱地址
 * @param {string} password - 输入的密码
 * @param {object} DB - 数据库连接对象
 * @returns {Promise<object|false>} 验证成功返回邮箱信息，失败返回false
 */
export async function verifyMailboxLogin(emailAddress, password, DB) {
  if (!emailAddress || !password) return false;

  try {
    const email = emailAddress.toLowerCase().trim();

    const result = await DB.prepare('SELECT id, address, local_part, domain, password_hash, can_login FROM mailboxes WHERE address = ?')
      .bind(email).all();

    if (result?.results?.length > 0) {
      const mailbox = result.results[0];

      if (!mailbox.can_login) {
        return false;
      }

      let passwordValid = false;

      if (mailbox.password_hash) {
        passwordValid = await verifyPassword(password, mailbox.password_hash);
      }

      if (!passwordValid) {
        return false;
      }

      if (/^[a-f0-9]{64}$/i.test(mailbox.password_hash)) {
        mailbox.password_hash = await hashPassword(password);
        await DB.prepare('UPDATE mailboxes SET password_hash = ? WHERE id = ?').bind(mailbox.password_hash, mailbox.id).run();
      }

      await DB.prepare('UPDATE mailboxes SET last_accessed_at = CURRENT_TIMESTAMP WHERE id = ?')
        .bind(mailbox.id).run();

      return {
        id: mailbox.id,
        address: mailbox.address,
        localPart: mailbox.local_part,
        domain: mailbox.domain,
        passwordHash: mailbox.password_hash,
        role: 'mailbox'
      };
    }

    return false;
  } catch (error) {
    console.error('Mailbox login verification error:', error?.name || 'Error');
    return false;
  }
}

function base64UrlEncode(data) {
  const s = typeof data === 'string' ? data : String.fromCharCode(...(data instanceof Uint8Array ? data : new Uint8Array()));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+/g, '');
}

function base64UrlDecode(str) {
  let s = str.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * 带缓存的JWT验证函数
 * @param {string} JWT_TOKEN - JWT密钥
 * @param {string} cookieHeader - Cookie头
 * @returns {Promise<boolean|object>} 验证结果
 */
const jwtCache = new Map();
const MAX_JWT_CACHE = 256;

export async function verifyJwtWithCache(secret, cookieHeader = '') {
  if (!secret) return false;
  const token = (cookieHeader.split(';').find(s => s.trim().startsWith(`${COOKIE_NAME}=`)) || '').split('=')[1] || '';
  if (!token || token.length > 8192) return false;
  const now = Date.now();
  const cached = jwtCache.get(token);
  if (cached?.secret === secret && cached.until > now) return cached.payload;
  if (cached) jwtCache.delete(token);
  const payload = await verifyJwt(secret, cookieHeader);
  if (payload) {
    if (jwtCache.size >= MAX_JWT_CACHE) jwtCache.delete(jwtCache.keys().next().value);
    jwtCache.set(token, { secret, payload, until: Math.min(payload.exp * 1000, now + 60000) });
  }
  return payload;
}

// A separate, opt-in API credential; JWT signing keys and query parameters are never credentials.
export function checkRootAdminOverride(request, adminApiToken) {
  if (typeof adminApiToken !== 'string' || adminApiToken.length < 32) return null;
  const bearer = (request.headers.get('Authorization') || '').replace(/^Bearer /, '');
  const token = request.headers.get('X-Admin-Token') || bearer;
  return token === adminApiToken ? { role: 'admin', username: '__root__', userId: 0 } : null;
}

export async function resolveAuthPayload(request, secret, env) {
  const payload = await verifyJwtWithCache(secret, request.headers.get('Cookie') || '');
  if (!payload?.credentialVersion) return false;
  return !env || await validateSessionIdentity(payload, env) ? payload : false;
}

export async function sessionCredentialVersion(credential, secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode('freemail-session-v2:' + credential)));
  return Array.from(signature, b => b.toString(16).padStart(2, '0')).join('');
}

export async function validateSessionIdentity(payload, env) {
  if (!payload?.credentialVersion) return false;
  let credential;
  const adminName = String(env.ADMIN_NAME || 'admin').trim().toLowerCase();
  if (payload.role === 'admin' && payload.username === adminName) {
    credential = env.ADMIN_PASSWORD || env.ADMIN_PASS;
  } else if (payload.role === 'guest' && payload.username === 'guest') {
    credential = env.GUEST_PASSWORD;
  } else if (payload.role === 'mailbox' && payload.mailboxId && payload.mailboxAddress) {
    const row = await env.TEMP_MAIL_DB.prepare('SELECT address, password_hash, can_login FROM mailboxes WHERE id = ?')
      .bind(payload.mailboxId).first();
    if (!row?.can_login || !row.password_hash || row.address !== payload.mailboxAddress) return false;
    credential = row.password_hash;
  } else if (['user', 'admin'].includes(payload.role) && payload.userId) {
    const row = await env.TEMP_MAIL_DB.prepare('SELECT username, password_hash, role FROM users WHERE id = ?')
      .bind(payload.userId).first();
    if (!row?.password_hash || row.username !== payload.username || row.role !== payload.role) return false;
    credential = row.password_hash;
  }
  return !!credential && await sessionCredentialVersion(credential, env.JWT_TOKEN || env.JWT_SECRET || '') === payload.credentialVersion;
}

export async function authMiddleware(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
    const origin = request.headers.get('Origin');
    if ((origin && origin !== url.origin) || request.headers.get('Sec-Fetch-Site') === 'cross-site') {
      return new Response('Forbidden', { status: 403 });
    }
  }
  const publicPaths = ['/api/login', '/api/logout', '/api/site-config'];
  if (publicPaths.includes(url.pathname)) return null;
  const root = env.ADMIN_API_TOKEN !== (env.JWT_TOKEN || env.JWT_SECRET) ? checkRootAdminOverride(request, env.ADMIN_API_TOKEN) : null;
  if (root) { context.authPayload = root; request.securityActor = 'root-api'; return null; }
  const payload = await resolveAuthPayload(request, env.JWT_TOKEN || env.JWT_SECRET || '');
  if (!payload || !await validateSessionIdentity(payload, env)) return new Response('Unauthorized', { status: 401, headers: { 'Set-Cookie': `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0${url.protocol === 'https:' ? '; Secure' : ''}` } });
  context.authPayload = payload;
  request.securityActor = `${payload.role}:${payload.userId || payload.mailboxId || 'guest'}`;
  return null;
}
