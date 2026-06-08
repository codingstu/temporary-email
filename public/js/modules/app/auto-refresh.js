/**
 * 自动刷新模块
 * @module modules/app/auto-refresh
 */

// 自动刷新状态
let autoRefreshInterval = null;
let isAutoRefreshEnabled = true;
const AUTO_REFRESH_INTERVAL = 15000; // 15秒

// 页面可见性追踪
let isPageVisible = true;
let lastRefreshTime = 0;

/**
 * 初始化页面可见性追踪
 */
export function initVisibilityTracking() {
  document.addEventListener('visibilitychange', () => {
    isPageVisible = !document.hidden;
    if (isPageVisible) {
      // 页面变为可见：恢复 tick 定时器，避免隐藏期间空转
      if (isAutoRefreshEnabled && !autoRefreshInterval) {
        startTick();
      }
      // 距离上次刷新超过间隔时间则立即刷新一次
      if (isAutoRefreshEnabled && Date.now() - lastRefreshTime > AUTO_REFRESH_INTERVAL) {
        triggerRefresh(true);
      }
    } else {
      // 页面隐藏：停掉 tick，省掉每秒空转
      if (autoRefreshInterval) {
        clearInterval(autoRefreshInterval);
        autoRefreshInterval = null;
      }
    }
  });
}

/**
 * 触发刷新回调
 */
let refreshCallback = null;

/**
 * 设置刷新回调
 * @param {Function} callback - 刷新回调函数
 */
export function setRefreshCallback(callback) {
  refreshCallback = callback;
}

/**
 * 触发刷新
 */
async function triggerRefresh(force = false) {
  if (refreshCallback && (isPageVisible || force)) {
    if (force) lastRefreshTime = Date.now();
    try {
      await refreshCallback(force);
    } catch (e) {
      console.error('Auto refresh error:', e);
    }
  }
}

/**
 * 启动 tick 定时器（1s 心跳，由上层判断是否真正发起请求）
 */
function startTick() {
  if (autoRefreshInterval) return;
  autoRefreshInterval = setInterval(() => {
    if (isPageVisible && isAutoRefreshEnabled) {
      triggerRefresh(false);
    }
  }, 1000);
}

/**
 * 启动自动刷新
 * @param {Function} callback - 刷新回调函数
 */
export function startAutoRefresh(callback) {
  if (callback) {
    refreshCallback = callback;
  }

  stopAutoRefresh();
  isAutoRefreshEnabled = true;

  // 页面隐藏时不启动 tick，等恢复可见再由 visibilitychange 拉起
  if (isPageVisible) {
    startTick();
  }
}

/**
 * 停止自动刷新
 */
export function stopAutoRefresh() {
  if (autoRefreshInterval) {
    clearInterval(autoRefreshInterval);
    autoRefreshInterval = null;
  }
}

/**
 * 暂停自动刷新
 */
export function pauseAutoRefresh() {
  isAutoRefreshEnabled = false;
}

/**
 * 恢复自动刷新
 */
export function resumeAutoRefresh() {
  isAutoRefreshEnabled = true;
}

/**
 * 检查是否正在自动刷新
 * @returns {boolean}
 */
export function isAutoRefreshing() {
  return autoRefreshInterval !== null && isAutoRefreshEnabled;
}

/**
 * 获取距离下次刷新的时间
 * @returns {number} 毫秒
 */
export function getTimeUntilNextRefresh() {
  const elapsed = Date.now() - lastRefreshTime;
  return Math.max(0, AUTO_REFRESH_INTERVAL - elapsed);
}

// 导出默认对象
export default {
  initVisibilityTracking,
  setRefreshCallback,
  startAutoRefresh,
  stopAutoRefresh,
  pauseAutoRefresh,
  resumeAutoRefresh,
  isAutoRefreshing,
  getTimeUntilNextRefresh
};
