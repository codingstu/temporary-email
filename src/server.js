/**
 * Freemail 主入口文件
 * 
 * 本文件作为 Cloudflare Worker 的入口点，负责：
 * 1. 处理 HTTP 请求（通过 fetch 处理器）
 * 2. 处理邮件接收（通过 email 处理器）
 * 
 * 所有具体业务逻辑已拆分到各个子模块中
 * 
 * @module server
 */

import { getInitializedDatabase } from './db/index.js';
import { createRouter, authMiddleware } from './routes/index.js';
import { createAssetManager } from './assets/index.js';
import { extractEmail } from './utils/common.js';
import { limitRequestBody } from './utils/request.js';
import { checkLoginBurst, securityEvent } from './middleware/login-protection.js';
import { forwardByLocalPart, forwardByMailboxConfig } from './email/forwarder.js';
import { parseEmailBody, extractVerificationCode } from './email/parser.js';
import { getForwardTarget } from './db/mailboxes.js';
import {
  inspectRuntimeConfig,
  buildRuntimeConfigErrorResponse,
  buildRuntimeConfigHealthResponse
} from './utils/runtime-config.js';

// 单例：路由器和资源管理器只需创建一次（它们是无状态的）
let _router = null;
let _assetManager = null;

function getRouter() {
  if (!_router) {
    _router = createRouter();
    _router.use(authMiddleware);
  }
  return _router;
}

function getAssetManager() {
  if (!_assetManager) {
    _assetManager = createAssetManager();
  }
  return _assetManager;
}

/**
 * 为响应添加安全头
 * @param {Response} response - 原始响应
 * @returns {Response} 带安全头的响应
 */
function addSecurityHeaders(response) {
  const resp = new Response(response.body, response);
  resp.headers.set('X-Content-Type-Options', 'nosniff');
  resp.headers.set('X-Frame-Options', 'SAMEORIGIN');
  resp.headers.set('Referrer-Policy', 'no-referrer');
  resp.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  resp.headers.set('Strict-Transport-Security', 'max-age=31536000');
  resp.headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'");
  return resp;
}

function auditPath(path) {
  if (/^\/api\/(email|sent|send|users)\/[^/]+/.test(path)) {
    return path.replace(/^(\/api\/(?:email|sent|send|users))\/[^/]+/, '$1/:id').slice(0, 80);
  }
  return /^\/(?:receive|api\/[a-z-]+(?:\/[a-z-]+)?)$/.test(path) ? path : '/api/unknown';
}

export default {
  /**
   * HTTP请求处理器
   * @param {Request} request - HTTP请求对象
   * @param {object} env - 环境变量对象
   * @param {object} ctx - 上下文对象
   * @returns {Promise<Response>} HTTP响应对象
   */
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const runtimeConfig = inspectRuntimeConfig(env);

      if (url.pathname === '/api/runtime-config-health') {
        return addSecurityHeaders(buildRuntimeConfigHealthResponse(runtimeConfig));
      }

      const protectedPath = url.pathname.startsWith('/api/') || url.pathname === '/api' || url.pathname === '/receive';
      if (protectedPath && !runtimeConfig.ok) {
        return addSecurityHeaders(buildRuntimeConfigErrorResponse(runtimeConfig));
      }

      if (request.method === 'POST' && url.pathname === '/api/login') {
        const limited = await checkLoginBurst(request, env.LOGIN_RATE_LIMITER);
        if (limited) return addSecurityHeaders(limited);
      }

      if (protectedPath) {
        request = await limitRequestBody(request, url.pathname === '/api/login' ? 4096 : 1024 * 1024);
        await getInitializedDatabase(env);
      }

      // 解析邮件域名
      const MAIL_DOMAINS = String(env.MAIL_DOMAIN || '')
        .split(/[,\s]+/)
        .map(d => d.trim())
        .filter(Boolean);

      // 使用单例路由器处理请求
      const router = getRouter();

      // 尝试使用路由器处理请求
      const routeResponse = await router.handle(request, { request, env, ctx });
      if (routeResponse) {
        if (url.pathname !== '/api/site-config') routeResponse.headers.set('Cache-Control', 'no-store');
        if (!['/api/login', '/api/logout', '/api/site-config'].includes(url.pathname)) {
          securityEvent('api_access', { method: request.method, path: auditPath(url.pathname), status: routeResponse.status, actor: request.securityActor || 'anonymous', ray: request.headers.get('CF-Ray') || undefined });
        }
        return addSecurityHeaders(routeResponse);
      }

      // 使用单例资源管理器处理静态资源请求
      const assetManager = getAssetManager();
      const assetResponse = await assetManager.handleAssetRequest(request, env, MAIL_DOMAINS);
      return addSecurityHeaders(assetResponse);
    } catch (error) {
      if (error instanceof RangeError) return addSecurityHeaders(new Response('Request body too large', { status: 413, headers: { 'Cache-Control': 'no-store' } }));
      console.error('Request handling failed:', error.name);
      return addSecurityHeaders(new Response('服务暂不可用', { status: 500, headers: { 'Cache-Control': 'no-store' } }));
    }
  },

  /**
   * 邮件接收处理器
   * @param {object} message - 邮件消息对象
   * @param {object} env - 环境变量对象
   * @param {object} ctx - 上下文对象
   * @returns {Promise<void>}
   */
  async email(message, env, ctx) {
    if (message.rawSize > 10 * 1024 * 1024) { message.setReject('Message exceeds 10 MiB'); return; }
    const runtimeConfig = inspectRuntimeConfig(env);
    if (!runtimeConfig.ok) {
      console.error('邮件处理终止：运行时配置缺失', runtimeConfig.missingRequiredKeys);
      return;
    }

    // 获取数据库连接
    let DB;
    try {
      DB = await getInitializedDatabase(env);
    } catch (error) {
      console.error('邮件处理时数据库连接失败:', error.message);
      return;
    }

    try {
      // 解析邮件头部
      const headers = message.headers;
      const toHeader = headers.get('to') || headers.get('To') || '';
      const fromHeader = headers.get('from') || headers.get('From') || '';
      const subject = headers.get('subject') || headers.get('Subject') || '(无主题)';

      // 解析收件人地址
      let envelopeTo = '';
      try {
        const toValue = message.to;
        if (Array.isArray(toValue) && toValue.length > 0) {
          envelopeTo = typeof toValue[0] === 'string' ? toValue[0] : (toValue[0].address || '');
        } else if (typeof toValue === 'string') {
          envelopeTo = toValue;
        }
      } catch (_) { }

      const resolvedRecipient = (envelopeTo || toHeader || '').toString();
      const resolvedRecipientAddr = extractEmail(resolvedRecipient);
      const localPart = (resolvedRecipientAddr.split('@')[0] || '').toLowerCase();

      // 处理邮件转发（优先使用邮箱配置，否则使用全局规则）
      const mailboxForwardTo = await getForwardTarget(DB, resolvedRecipientAddr);
      if (mailboxForwardTo) {
        forwardByMailboxConfig(message, mailboxForwardTo, ctx);
      } else {
        forwardByLocalPart(message, localPart, ctx, env);
      }

      // 读取原始邮件内容
      let textContent = '';
      let htmlContent = '';
      let rawBuffer = null;
      try {
        const resp = new Response(message.raw);
        rawBuffer = await resp.arrayBuffer();
        const rawText = await new Response(rawBuffer).text();
        const parsed = parseEmailBody(rawText);
        textContent = parsed.text || '';
        htmlContent = parsed.html || '';
        if (!textContent && !htmlContent) textContent = (rawText || '').slice(0, 100000);
      } catch (_) {
        textContent = '';
        htmlContent = '';
      }

      const mailbox = extractEmail(resolvedRecipient || toHeader);
      const sender = extractEmail(fromHeader);

      // 存储到 R2
      const r2 = env.MAIL_EML;
      let objectKey = '';
      try {
        const now = new Date();
        const y = now.getUTCFullYear();
        const m = String(now.getUTCMonth() + 1).padStart(2, '0');
        const d = String(now.getUTCDate()).padStart(2, '0');
        const hh = String(now.getUTCHours()).padStart(2, '0');
        const mm = String(now.getUTCMinutes()).padStart(2, '0');
        const ss = String(now.getUTCSeconds()).padStart(2, '0');
        const keyId = (globalThis.crypto?.randomUUID && crypto.randomUUID()) || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const safeMailbox = (mailbox || 'unknown').toLowerCase().replace(/[^a-z0-9@._-]/g, '_');
        objectKey = `${y}/${m}/${d}/${safeMailbox}/${hh}${mm}${ss}-${keyId}.eml`;
        if (r2 && rawBuffer) {
          await r2.put(objectKey, new Uint8Array(rawBuffer), { httpMetadata: { contentType: 'message/rfc822' } });
        }
      } catch (e) {
        console.error('R2 put failed:', e?.name || 'Error');
      }

      // 生成预览和验证码
      const preview = (() => {
        const plain = textContent && textContent.trim() ? textContent : (htmlContent || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        return String(plain || '').slice(0, 120);
      })();
      let verificationCode = '';
      try {
        verificationCode = extractVerificationCode({ subject, text: textContent, html: htmlContent });
      } catch (_) { }

      // 存储到数据库
      const resMb = await DB.prepare('SELECT id FROM mailboxes WHERE address = ?').bind(mailbox.toLowerCase()).all();
      let mailboxId;
      if (Array.isArray(resMb?.results) && resMb.results.length) {
        mailboxId = resMb.results[0].id;
      } else {
        const [localPartMb, domain] = (mailbox || '').toLowerCase().split('@');
        if (localPartMb && domain) {
          await DB.prepare('INSERT INTO mailboxes (address, local_part, domain, password_hash, last_accessed_at) VALUES (?, ?, ?, NULL, CURRENT_TIMESTAMP)')
            .bind((mailbox || '').toLowerCase(), localPartMb, domain).run();
          const created = await DB.prepare('SELECT id FROM mailboxes WHERE address = ?').bind((mailbox || '').toLowerCase()).all();
          mailboxId = created?.results?.[0]?.id;
        }
      }
      if (!mailboxId) throw new Error('无法解析或创建 mailbox 记录');

      // 解析收件人列表
      let toAddrs = '';
      try {
        const toValue = message.to;
        if (Array.isArray(toValue)) {
          toAddrs = toValue.map(v => (typeof v === 'string' ? v : (v?.address || ''))).filter(Boolean).join(',');
        } else if (typeof toValue === 'string') {
          toAddrs = toValue;
        } else {
          toAddrs = resolvedRecipient || toHeader || '';
        }
      } catch (_) {
        toAddrs = resolvedRecipient || toHeader || '';
      }

      // 插入消息记录
      await DB.prepare(`
        INSERT INTO messages (mailbox_id, sender, to_addrs, subject, verification_code, preview, r2_bucket, r2_object_key)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        mailboxId,
        sender,
        String(toAddrs || ''),
        subject || '(无主题)',
        verificationCode || null,
        preview || null,
        'mail-eml',
        objectKey || ''
      ).run();
    } catch (err) {
      console.error('Email event handling error:', err?.name || 'Error');
    }
  }
};
