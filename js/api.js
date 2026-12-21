const ACCOUNT_KEY = 'santorini-account-v1';
const AUTH_PAGES = /^(?:menu|profile|modes|online|leaderboard|game|discussions|discussion|admin|replay)\.html(?:\?[^#]*)?$/;

export function normalizeUser(user) {
  if (!user || typeof user.username !== 'string') return null;
  const username = user.username.trim();
  if (!username) return null;
  const rating = Number(user.rating);
  const games = Number(user.games);
  const wins = Number(user.wins);
  const losses = Number(user.losses);
  const id = Number(user.id);
  return {
    id: Number.isFinite(id) ? id : 0,
    username: username.slice(0, 16),
    rating: Number.isFinite(rating) ? Math.round(rating) : 1200,
    games: Number.isFinite(games) ? Math.max(0, Math.round(games)) : 0,
    wins: Number.isFinite(wins) ? Math.max(0, Math.round(wins)) : 0,
    losses: Number.isFinite(losses) ? Math.max(0, Math.round(losses)) : 0,
    isAdmin: Boolean(user.isAdmin),
    isBanned: Boolean(user.isBanned),
    avatarUrl: typeof user.avatarUrl === 'string' ? user.avatarUrl : ''
  };
}

export function readStoredAccount() {
  try {
    const raw = window.localStorage.getItem(ACCOUNT_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data && typeof data.token === 'string' && data.token.length >= 16) {
      const user = normalizeUser(data.user);
      if (user) return { token: data.token, user };
    }
  } catch (_) { /* 隐私模式或存储损坏 */ }
  return null;
}

function saveStoredAccount(session) {
  try {
    if (session) window.localStorage.setItem(ACCOUNT_KEY, JSON.stringify(session));
    else window.localStorage.removeItem(ACCOUNT_KEY);
  } catch (_) { /* 存储不可用时仅保留内存态 */ }
}

let account = readStoredAccount();

export function getAccount() {
  return account;
}

export function setAccount(session) {
  if (!session || typeof session.token !== 'string' || session.token.length < 16) return false;
  const user = normalizeUser(session.user);
  if (!user) return false;
  account = { token: session.token, user };
  saveStoredAccount(account);
  return true;
}

export function updateAccountUser(user) {
  if (!account) return false;
  const next = normalizeUser(user);
  if (!next) return false;
  account = { token: account.token, user: next };
  saveStoredAccount(account);
  return true;
}

export function clearAccountOnly() {
  account = null;
  saveStoredAccount(null);
}

export function clearAccountStorage(clearRoom = true) {
  clearAccountOnly();
  if (!clearRoom) return;
  try {
    window.sessionStorage.removeItem('santorini-active-room-v1');
    window.sessionStorage.removeItem('santorini-local-save-v1');
    Object.keys(window.sessionStorage).forEach(key => {
      if (key.startsWith('santorini-online-')) window.sessionStorage.removeItem(key);
    });
  } catch (_) { /* ignore */ }
}

export async function apiRequest(path, options = {}) {
  const method = options.method || 'GET';
  const headers = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.auth !== false && account && account.token) headers['X-Santorini-Token'] = account.token;
  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: 'no-store'
    });
  } catch (_) {
    const error = new Error('网络连接失败，请检查网络后重试。');
    error.status = 0;
    throw error;
  }
  let data = null;
  try { data = await response.json(); } catch (_) { data = null; }
  if (!response.ok) {
    const error = new Error((data && data.error) || `请求失败（${response.status}）`);
    error.status = response.status;
    throw error;
  }
  return data || {};
}

function currentRelativePage() {
  return window.location.pathname.split('/').pop() + window.location.search;
}

export function safeNextPage(raw) {
  const value = String(raw || '');
  return AUTH_PAGES.test(value) ? value : '';
}

export function loginUrl(next = '', notice = '') {
  const params = new URLSearchParams();
  if (next) params.set('next', next);
  if (notice) params.set('notice', notice);
  const query = params.toString();
  return 'index.html' + (query ? `?${query}` : '');
}

export function redirectToLogin(message = '') {
  const page = window.location.pathname.split('/').pop();
  if (page === 'index.html' || page === '') return;
  window.location.replace(loginUrl(currentRelativePage(), message));
}

export async function requireAuth() {
  if (!account) {
    redirectToLogin('请先登录账号。');
    return null;
  }
  try {
    const data = await apiRequest('/api/me');
    if (data.user && updateAccountUser(data.user)) return account;
    return account;
  } catch (error) {
    if (error.status === 401) {
      // 保留房间凭据，重新登录后可以回到原房间继续对局。
      clearAccountOnly();
      redirectToLogin('登录状态已失效，请重新登录。');
      return null;
    }
    // 网络暂时不可用时保留本地会话，由页面操作显示具体错误。
    return account;
  }
}

export async function refreshAccount() {
  if (!account) return null;
  const data = await apiRequest('/api/me');
  if (data.user) updateAccountUser(data.user);
  return account;
}

export async function logoutAccount() {
  if (account && account.token) {
    try { await apiRequest('/api/logout', { method: 'POST' }); } catch (_) { /* 本地退出照常完成 */ }
  }
  clearAccountStorage();
  window.location.replace('index.html');
}
