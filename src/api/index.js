/**
 * API 模块统一入口
 * @module api
 */

import { handleUsersApi } from './users.js';
import { handleMailboxesApi } from './mailboxes.js';
import { handleEmailsApi } from './emails.js';
import { handleSendApi } from './send.js';
import { getJwtPayload, errorResponse } from './helpers.js';

/**
 * 处理所有 API 请求
 * @param {Request} request - HTTP 请求
 * @param {object} db - 数据库连接
 * @param {Array<string>} mailDomains - 邮件域名列表
 * @param {object} options - 选项
 * @returns {Promise<Response>} HTTP 响应
 */
export async function handleApiRequest(request, db, mailDomains, options = {
  mockOnly: false,
  resendApiKey: '',
  adminName: '',
  r2: null,
  authPayload: null,
  mailboxOnly: false
}) {
  const url = new URL(request.url);
  const path = url.pathname;
  const payload = getJwtPayload(request, options);
  if (!payload || !['admin', 'user', 'guest', 'mailbox'].includes(payload.role)) return errorResponse('Unauthorized', 401);
  options = { ...options, mockOnly: payload.role === 'guest', mailboxOnly: payload.role === 'mailbox' };
  if (options.mailboxOnly) {
    const allowed = (path === '/api/emails' && ['GET', 'DELETE'].includes(request.method)) ||
      (path === '/api/emails/batch' && request.method === 'GET') ||
      (/^\/api\/email\/[1-9]\d*(\/download)?$/.test(path) && ['GET', 'DELETE'].includes(request.method)) ||
      (path === '/api/mailbox/password' && request.method === 'PUT');
    if (!allowed) return errorResponse('访问被拒绝', 403);
    if (path === '/api/emails' && !url.searchParams.has('mailbox')) url.searchParams.set('mailbox', payload.mailboxAddress);
  }

  // 依次尝试各个 API 处理器
  let response;

  // 用户管理 API
  response = await handleUsersApi(request, db, url, path, options);
  if (response) return response;

  // 邮箱管理 API
  response = await handleMailboxesApi(request, db, mailDomains, url, path, options);
  if (response) return response;

  // 邮件 API
  response = await handleEmailsApi(request, db, url, path, options);
  if (response) return response;

  // 发送 API
  response = await handleSendApi(request, db, url, path, options);
  if (response) return response;

  return errorResponse('未找到 API 路径', 404);
}

export { handleUsersApi } from './users.js';
export { handleMailboxesApi } from './mailboxes.js';
export { handleEmailsApi } from './emails.js';
export { handleSendApi } from './send.js';
