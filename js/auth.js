import { apiRequest, getAccount, setAccount, clearAccountOnly, safeNextPage } from './api.js?v=14';
import { $ } from './ui.js?v=14';
import { sanitizeRoomCode } from './session.js?v=14';
import { openTutorial } from './tutorial.js?v=14';

const TUTORIAL_PENDING_KEY = 'santorini-tutorial-pending-v1';

function markTutorialPending(username) {
  try { window.localStorage.setItem(TUTORIAL_PENDING_KEY, String(username).toLowerCase()); } catch (_) { /* ignore */ }
}

function hasTutorialPending(username) {
  try {
    return window.localStorage.getItem(TUTORIAL_PENDING_KEY) === String(username).toLowerCase();
  } catch (_) {
    return false;
  }
}

function clearTutorialPending() {
  try { window.localStorage.removeItem(TUTORIAL_PENDING_KEY); } catch (_) { /* ignore */ }
}

async function showPendingTutorial(username) {
  if (!hasTutorialPending(username)) return;
  try {
    await openTutorial();
  } finally {
    clearTutorialPending();
  }
}

const params = new URLSearchParams(window.location.search);
const form = $('#authForm');
const usernameInput = $('#authUsername');
const passwordInput = $('#authPassword');
const confirmWrap = $('#authConfirmWrap');
const confirmInput = $('#authConfirm');
const errorEl = $('#authError');
const submitBtn = $('#authSubmit');
const loginTab = $('#authLoginTab');
const registerTab = $('#authRegisterTab');

let mode = 'login';
let busy = false;

function destination() {
  const next = safeNextPage(params.get('next'));
  if (next) return next;
  const room = sanitizeRoomCode(params.get('room'));
  if (room.length === 6) return `online.html?room=${room}`;
  return 'menu.html';
}

function showMessage(message, isNotice = false) {
  errorEl.textContent = message || '';
  errorEl.hidden = !message;
  errorEl.classList.toggle('is-notice', Boolean(message && isNotice));
}

function showError(message) {
  showMessage(message, false);
}

function setMode(nextMode) {
  mode = nextMode === 'register' ? 'register' : 'login';
  const registering = mode === 'register';
  loginTab.classList.toggle('is-active', !registering);
  registerTab.classList.toggle('is-active', registering);
  loginTab.setAttribute('aria-selected', String(!registering));
  registerTab.setAttribute('aria-selected', String(registering));
  confirmWrap.hidden = !registering;
  confirmInput.value = '';
  passwordInput.value = '';
  passwordInput.setAttribute('autocomplete', registering ? 'new-password' : 'current-password');
  passwordInput.placeholder = registering ? '至少 6 位' : '输入密码';
  submitBtn.textContent = registering ? '注册并登录' : '登录';
  showError('');
}

function setBusy(nextBusy) {
  busy = nextBusy;
  loginTab.disabled = busy;
  registerTab.disabled = busy;
  usernameInput.disabled = busy;
  passwordInput.disabled = busy;
  confirmInput.disabled = busy;
  submitBtn.disabled = busy;
  submitBtn.textContent = busy ? '请稍候…' : (mode === 'register' ? '注册并登录' : '登录');
}

async function handleSubmit(event) {
  event.preventDefault();
  if (busy) return;
  showError('');
  const username = usernameInput.value.trim();
  const password = passwordInput.value;
  const registering = mode === 'register';

  if (!/^[A-Za-z0-9_\u4e00-\u9fff]{3,16}$/.test(username)) {
    showError('用户名需为 3–16 位中文、字母、数字或下划线。');
    usernameInput.focus();
    return;
  }
  if (password.length < 6 || password.length > 72) {
    showError('密码长度需为 6–72 位。');
    passwordInput.focus();
    return;
  }
  if (registering && confirmInput.value !== password) {
    showError('两次输入的密码不一致。');
    confirmInput.focus();
    return;
  }

  setBusy(true);
  try {
    const data = await apiRequest(registering ? '/api/register' : '/api/login', {
      method: 'POST',
      body: { username, password },
      auth: false
    });
    if (!setAccount({ token: data.token, user: data.user })) {
      throw new Error('服务器返回的账号信息不正确。');
    }
    const nextPage = destination();
    if (registering) {
      markTutorialPending(username);
      try {
        await openTutorial();
      } finally {
        clearTutorialPending();
      }
    }
    window.location.replace(nextPage);
  } catch (error) {
    setBusy(false);
    showError(error.message || '操作失败，请重试。');
  }
}

async function init() {
  const notice = params.get('notice');
  setMode('login');
  if (notice) showMessage(notice, true);

  const stored = getAccount();
  if (stored) {
    try {
      const data = await apiRequest('/api/me');
      if (data.user) {
        setAccount({ token: stored.token, user: data.user });
        const nextPage = destination();
        await showPendingTutorial(data.user.username);
        window.location.replace(nextPage);
        return;
      }
    } catch (error) {
      if (error.status === 401) clearAccountOnly();
      else if (!notice) showError(error.message || '网络连接失败，请检查网络后重试。');
    }
  }

  loginTab.addEventListener('click', () => { if (!busy) setMode('login'); });
  registerTab.addEventListener('click', () => { if (!busy) setMode('register'); });
  form.addEventListener('submit', handleSubmit);
  [usernameInput, passwordInput, confirmInput].forEach(input => {
    input.addEventListener('input', () => { if (!errorEl.hidden) showError(''); });
  });
  usernameInput.focus({ preventScroll: true });
}

init();
