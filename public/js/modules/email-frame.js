import { escapeAttr } from './app/ui-helpers.js';

// The opaque-origin sandbox isolates hostile mail HTML from the app and its APIs.
// CSP also blocks remote tracking resources, forms, nested frames and scripts.
export function renderEmailFrame(html) {
  const policy = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'; script-src 'none'; frame-src 'none'; object-src 'none'";
  const document = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"></head><body>${String(html || '')}</body></html>`;
  return `<iframe title="邮件正文" class="email-frame" loading="lazy" sandbox="" referrerpolicy="no-referrer" srcdoc="${escapeAttr(document)}" style="width:100%;min-height:400px;border:none"></iframe>`;
}
