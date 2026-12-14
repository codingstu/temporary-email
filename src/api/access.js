import { getJwtPayload, isStrictAdmin } from './helpers.js';
import { extractEmail } from '../utils/common.js';

// Ownership is always read from D1 so unassignment takes effect immediately.
export async function canAccessMailbox(request, db, options, { id, address } = {}) {
  const payload = getJwtPayload(request, options);
  if (!payload) return false;
  if (isStrictAdmin(request, options)) return true;
  if (!id && address) {
    const mailbox = await db.prepare('SELECT id FROM mailboxes WHERE address = ? LIMIT 1')
      .bind(extractEmail(address).trim().toLowerCase()).first();
    id = mailbox?.id;
  }
  if (!id) return false;
  if (payload.role === 'mailbox') return Number(payload.mailboxId) === Number(id);
  if (!['user', 'admin'].includes(payload.role) || !payload.userId) return false;
  return !!await db.prepare('SELECT 1 FROM user_mailboxes WHERE user_id = ? AND mailbox_id = ? LIMIT 1')
    .bind(payload.userId, id).first();
}

export function parseEmailIds(value) {
  const parts = String(value || '').split(',');
  if (parts.length > 50 || parts.some(s => !/^[1-9]\d*$/.test(s) || !Number.isSafeInteger(Number(s)))) return null;
  return [...new Set(parts.map(Number))];
}

export function mailboxMessageExpired(row, options) {
  if (options.authPayload?.role !== 'mailbox') return false;
  const raw = String(row.received_at || '');
  const timestamp = Date.parse(raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z');
  return !Number.isFinite(timestamp) || timestamp < Date.now() - 86400000;
}
