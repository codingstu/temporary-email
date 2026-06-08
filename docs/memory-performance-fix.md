# 前端内存泄漏与性能问题排查修复

> 背景：网站在浏览器标签页长时间挂着时，偶尔出现卡顿、内存占用过大的现象。本文记录排查过程、定位到的根因、以及修复方法。

修复日期：2026-06-09

---

## 一、排查方法

前端长时间挂着导致卡顿 / 内存增长，常见元凶有四类：

1. 定时器（`setInterval`）在后台标签页仍全速运行
2. 事件监听器（`addEventListener`）在渲染循环里反复绑定、累积
3. DOM 节点持续销毁/重建，制造 GC 压力
4. iframe、图片等重资源节点关闭后未释放

据此对 `public/js` 全量搜索 `setInterval` / `setTimeout` / `addEventListener` / `removeEventListener` / `clearInterval`，并逐一核对定时器是否有终止条件、监听器是否在循环内绑定、列表渲染是否有变化检测、弹窗关闭是否清理重资源。

---

## 二、定位到的问题

### 问题 1：mailbox.js 自动刷新无页面可见性控制（主因）

[public/js/mailbox.js](../public/js/mailbox.js) 的 `startAutoRefresh` 使用裸 `setInterval(loadEmails, interval)`，标签页切到后台 / 长时间挂着时**仍然全速轮询**，持续发请求并重绘。

对比：主入口 app.js 使用的 [public/js/modules/app/auto-refresh.js](../public/js/modules/app/auto-refresh.js) 已经做了 `visibilitychange` 处理（页面隐藏时 `clearInterval`），设计良好。但 mailbox.js（单邮箱页）是另一套较早的代码，完全没有这层保护。挂在后台的若是该页面，会一直空转。

### 问题 2：mailbox.js 每次轮询都重建整个列表 + 闪骨架屏

`loadEmails` 每次都先 `innerHTML = generateSkeletonList(5)` 再 `renderEmails()` 全量重绘，**没有变化检测**。

对比：[public/js/modules/app/email-list.js](../public/js/modules/app/email-list.js) 的 `renderEmailList` 用 `renderSig` 签名，内容没变就不重绘。mailbox.js 缺这个优化，后台轮询时持续做 DOM 销毁/重建，既费 CPU 又制造 GC 压力，是卡顿的直接来源。

### 问题 3：iframe 渲染的 HTML 邮件，关闭弹窗后不释放

[public/js/modules/app/email-viewer.js](../public/js/modules/app/email-viewer.js) 用 `<iframe srcdoc=...>` 渲染 HTML 邮件正文。但关闭弹窗时（app.js、mailbox.js）只是 `classList.remove('show')`，**iframe 仍留在 DOM 里**，它加载的远程图片/资源继续占用内存。看一封大 HTML 邮件后内存回不来，看多封会累积。

### 确认无问题的部分

- `auth-guard.js` / `app-router.js` 的 `setTimeout` 链都有终止条件（如 `waitForAuth` 最多 20 次、`popstate` 为一次性），不会无限自调度。
- 110 处 `addEventListener` 基本都是初始化时一次性绑定，不在渲染循环内，不累积。
- `email-list.js` 的邮件 LRU 缓存有 50 条上限；`prefetchEmails` 判断了 `document.hidden`，后台不预取。这些都没问题。

结论：主要矛盾集中在 **mailbox.js 单个文件**（无 visibility 控制 + 无重绘优化），加上**全站 HTML 邮件 iframe 不释放**。

---

## 三、修复方法

### 修复 1 + 2：mailbox.js 加可见性控制 + 静默刷新 + 签名防重绘

[public/js/mailbox.js](../public/js/mailbox.js)

- `loadEmails(silent)` 新增 `silent` 参数：后台自动刷新传 `true`，跳过骨架屏与"加载失败"toast，不再每次轮询销毁/重建整个列表。
- `renderEmails` 加签名检测：用 `id|时间|已读|主题` 拼出签名存到 `dataset.renderSig`，内容未变化时跳过 DOM 重建与点击事件重绑。
- 自动刷新改为可见性感知：
  - `startAutoRefresh` 仅在 `els.autoRefresh.checked && !document.hidden` 时启动定时器，回调用 `loadEmails(true)` 静默刷新。
  - 新增 `visibilitychange` 监听：页面隐藏时 `stopAutoRefresh()` 彻底停掉轮询；切回前台时立即静默刷新一次并恢复轮询。

```js
function startAutoRefresh() {
  stopAutoRefresh();
  refreshIntervalMs = parseInt(els.refreshInterval?.value || '15', 10) * 1000;
  // 页面不可见时不启动定时器，等切回前台再由 visibilitychange 拉起
  if (els.autoRefresh?.checked && !document.hidden) {
    autoRefreshTimer = setInterval(() => loadEmails(true), refreshIntervalMs);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopAutoRefresh();
  } else if (els.autoRefresh?.checked) {
    loadEmails(true);
    startAutoRefresh();
  }
});
```

### 修复 3：关闭邮件弹窗时清空内容，销毁 iframe

[public/js/app.js](../public/js/app.js) 与 [public/js/mailbox.js](../public/js/mailbox.js) 各新增 `closeEmailModal()`，在隐藏弹窗的同时清空 `modalContent.innerHTML`，让 iframe（及其加载的远程资源）被 GC 回收。所有关闭入口（关闭按钮、点击背景、删除后关闭）统一走该函数。

```js
function closeEmailModal() {
  els.modal?.classList.remove('show');     // mailbox.js 为 els.emailModal
  if (els.modalContent) els.modalContent.innerHTML = '';
}
```

---

## 四、验证

- `node --check` 校验 app.js、mailbox.js、email-viewer.js，全部通过（exit 0）。
- 项目为纯静态前端，无构建/测试脚本。

## 五、预期效果

- 标签页切到后台或长时间挂着：定时器停止，CPU 空转和持续请求消失。
- 前台轮询：内容无变化时不再重绘整个列表，消除 GC 抖动带来的卡顿。
- 查看 HTML 邮件：关闭弹窗即释放 iframe 及其远程资源，内存不再只增不减。

## 六、可选的后续优化

- 单邮箱页 mailbox.js 与主入口的 auto-refresh 模块逻辑重复，后续可统一到 `auto-refresh.js`，减少两套代码维护成本。
