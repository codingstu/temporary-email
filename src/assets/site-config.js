function normalizeRepoUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch (_) {
    return '';
  }
}

// Shared by the public JSON endpoint and server-rendered templates. Escape only at the HTML boundary.
export function getSiteConfig(env) {
  return {
    siteName: env.SITE_NAME || "Leon's 临时邮件",
    footerText: env.FOOTER_TEXT || '简约而不简单',
    repoUrl: normalizeRepoUrl(env.REPO_URL)
  };
}

export function escapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}
