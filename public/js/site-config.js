/**
 * 站点配置加载器 —— 从 /api/site-config 获取环境变量配置，动态更新页面 DOM
 * 覆盖所有硬编码的站点名称、GitHub 链接、页脚文字等
 * 只需在页面中引入此脚本即可自动生效
 */
(function () {
  'use strict';

  // 缓存键
  var CACHE_KEY = 'mf:site-config';
  var CACHE_TTL = 5 * 60 * 1000; // 5 分钟

  /**
   * 从缓存或 API 获取站点配置
   */
  function fetchSiteConfig(callback) {
    try {
      var cached = sessionStorage.getItem(CACHE_KEY);
      if (cached) {
        var parsed = JSON.parse(cached);
        if (parsed._ts && Date.now() - parsed._ts < CACHE_TTL) {
          callback(parsed);
          return;
        }
      }
    } catch (_) { }

    fetch('/api/site-config', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : Promise.reject('fail'); })
      .then(function (cfg) {
        cfg._ts = Date.now();
        try { sessionStorage.setItem(CACHE_KEY, JSON.stringify(cfg)); } catch (_) { }
        callback(cfg);
      })
      .catch(function () { /* 静默失败，保留原始 HTML */ });
  }

  /**
   * 将站点配置应用到当前页面 DOM
   */
  function applySiteConfig(cfg) {
    var siteName = cfg.siteName || '';
    // Session storage may still contain a value cached before server-side validation.
    var repoUrl = '';
    if (cfg.repoUrl) {
      try {
        var url = new URL(cfg.repoUrl);
        if (url.protocol === 'https:' && !url.username && !url.password) repoUrl = url.href;
      } catch (_) { /* 无效链接保持隐藏 */ }
    }
    var footerText = cfg.footerText || '';

    // Server-rendered pages already contain the name. Only fill remaining placeholders.
    if (siteName) {
      function applyName(text) {
        if (!text || text.includes(siteName)) return text;
        return text.replace(/iDing's\s*临时邮箱|临时邮箱/g, function () { return siteName; });
      }
      var labels = document.querySelectorAll('.brand-text, .topbar .brand span:not(.brand-icon), h1');
      for (var i = 0; i < labels.length; i++) {
        var text = labels[i].textContent;
        var updated = applyName(text);
        if (updated !== text) labels[i].textContent = updated;
      }
      if (document.title) document.title = applyName(document.title);
    }

    // 2. 更新 GitHub 仓库链接
    var repoEls = document.querySelectorAll('#repo');
    for (var r = 0; r < repoEls.length; r++) {
      var repoEl = repoEls[r];
      if (repoUrl) {
        repoEl.href = repoUrl;
        repoEl.style.display = '';
      } else {
        // 没有配置仓库地址时隐藏 GitHub 按钮
        repoEl.removeAttribute('href');
        repoEl.style.display = 'none';
      }
    }

    // 3. 更新页脚
    var footer = document.querySelector('.global-footer');
    if (footer) {
      var year = new Date().getFullYear();
      var name = siteName || '临时邮箱';
      var ft = footerText || '简约而不简单';
      footer.textContent = '';
      footer.appendChild(document.createTextNode('\u00A9 '));
      var ys = document.createElement('span');
      ys.id = 'footer-year';
      ys.textContent = year;
      footer.appendChild(ys);
      footer.appendChild(document.createTextNode(' ' + name + ' - ' + ft));
    }
  }

  // 页面加载完成后执行
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { fetchSiteConfig(applySiteConfig); });
  } else {
    fetchSiteConfig(applySiteConfig);
  }

  // 暴露给其他模块调用（例如 app.js 动态加载模板后）
  window.__applySiteConfig = function () { fetchSiteConfig(applySiteConfig); };
})();
