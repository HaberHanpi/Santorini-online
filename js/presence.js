import { apiRequest, getAccount } from './api.js?v=18';

let started = false;
let timer = null;
let refreshImpl = null;
let lastRefreshAt = 0;
let inFlight = false;

function ensureBadge() {
  let badge = document.getElementById('liveStats');
  if (badge) return badge;
  badge = document.createElement('div');
  badge.className = 'live-stats';
  badge.id = 'liveStats';
  badge.setAttribute('role', 'status');
  badge.setAttribute('aria-live', 'polite');
  badge.title = '当前在线人数与对局中人数';
  badge.innerHTML = '<span class="live-dot" aria-hidden="true"></span><span>在线</span><b id="onlineCount">—</b><span class="live-sep" aria-hidden="true"></span><span>对局中</span><b id="inGameCount">—</b>';
  document.body.appendChild(badge);
  return badge;
}

export function refreshPresence() {
  if (refreshImpl) refreshImpl(false);
}

export function initPresence() {
  if (started || !getAccount()) return;
  started = true;
  ensureBadge();
  const onlineEl = document.getElementById('onlineCount');
  const inGameEl = document.getElementById('inGameCount');

  async function refresh(force = true) {
    if (!getAccount() || inFlight) return;
    const now = Date.now();
    if (!force && now - lastRefreshAt < 1500) return;
    inFlight = true;
    lastRefreshAt = now;
    try {
      const data = await apiRequest('/api/stats');
      const online = Number(data.online);
      const inGame = Number(data.inGame);
      if (onlineEl && Number.isFinite(online)) onlineEl.textContent = String(Math.max(0, Math.round(online)));
      if (inGameEl && Number.isFinite(inGame)) inGameEl.textContent = String(Math.max(0, Math.round(inGame)));
    } catch (_) {
      // 网络波动时保留上一次的人数显示，下一轮心跳继续刷新。
    } finally {
      inFlight = false;
    }
  }

  refreshImpl = refresh;
  refresh(true);
  if (timer === null) timer = window.setInterval(() => refresh(true), 20000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh(true);
  });
}
