-- Read-only incident triage. Does not select mail contents, addresses, password hashes or secrets.
SELECT COUNT(*) AS mailbox_count,
       SUM(can_login = 1) AS login_enabled,
       SUM(can_login = 1 AND (password_hash IS NULL OR password_hash = '')) AS enabled_without_password,
       SUM(forward_to IS NOT NULL AND forward_to <> '') AS forwarding_count
FROM mailboxes;

SELECT u.id, u.username, u.role, u.can_send, u.mailbox_limit, u.created_at,
       COUNT(um.mailbox_id) AS assigned_mailboxes
FROM users u LEFT JOIN user_mailboxes um ON um.user_id = u.id
GROUP BY u.id;

SELECT mailbox_id, COUNT(*) AS owners
FROM user_mailboxes GROUP BY mailbox_id HAVING COUNT(*) > 1;

SELECT id, domain, can_login, created_at, last_accessed_at
FROM mailboxes WHERE forward_to IS NOT NULL AND forward_to <> '';

SELECT id, domain, created_at, last_accessed_at
FROM mailboxes WHERE can_login = 1 AND (password_hash IS NULL OR password_hash = '');
