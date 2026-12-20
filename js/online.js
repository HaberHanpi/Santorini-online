import { requireAuth, getAccount, clearAccountOnly, clearAccountStorage, loginUrl } from './api.js?v=14';
import { $, initShell, showToast } from './ui.js?v=14';
import { t, format } from './i18n.js?v=14';
import {
  sanitizeRoomCode, saveRoomCredential, readRoomCredential,
  getActiveRoom, setActiveRoom
} from './session.js?v=14';

const quickMatchBtn = $('#quickMatchBtn');
const quickMatchLabel = $('#quickMatchLabel');
const createRoomBtn = $('#createRoomBtn');
const createRoomLabel = $('#createRoomLabel');
const joinForm = $('#joinRoomForm');
const joinCodeInput = $('#joinCodeInput');
const joinRoomBtn = $('#joinRoomBtn');
const errorEl = $('#onlineError');
const queueBox = $('#queueBox');
const queueStatusEl = $('#queueStatus');
const queueCancelBtn = $('#queueCancelBtn');
const resumeBox = $('#resumeBox');
const resumeLink = $('#resumeLink');
const resumeCodeEl = $('#resumeRoomCode');
const lobbyModeInputs = Array.from(document.querySelectorAll('input[name="lobbyMode"]'));
const createModeInputs = Array.from(document.querySelectorAll('input[name="createMode"]'));
const createRoomDialog = $('#createRoomDialog');
const createRoomCloseBtn = $('#createRoomCloseBtn');
const createRoomCancelBtn = $('#createRoomCancelBtn');
const createRoomConfirmBtn = $('#createRoomConfirmBtn');

let socket = null;
let busy = false;
let queued = false;
let queuedAt = 0;
let waiting = 0;
let queueTimer = null;
let modeLabel = '';
let requestedMode = 'standard';
let queuedMode = 'standard';

function modeDisplay(mode) {
  return t(mode === 'blitz' ? 'mode.blitz.name' : 'mode.standard.name');
}

function selectedLobbyMode() {
  const checked = lobbyModeInputs.find(input => input.checked);
  return checked && checked.value === 'blitz' ? 'blitz' : 'standard';
}

function selectedCreateMode() {
  const checked = createModeInputs.find(input => input.checked);
  return checked && checked.value === 'blitz' ? 'blitz' : 'standard';
}

function showError(message) {
  errorEl.textContent = message || '';
  errorEl.hidden = !message;
}

function clearError() {
  showError('');
}

function setBusy(nextBusy, label = '') {
  busy = nextBusy;
  modeLabel = label;
  quickMatchBtn.disabled = nextBusy;
  createRoomBtn.disabled = nextBusy;
  joinRoomBtn.disabled = nextBusy;
  joinCodeInput.disabled = nextBusy;
  lobbyModeInputs.forEach(input => { input.disabled = nextBusy; });
  quickMatchLabel.textContent = nextBusy && label === 'queue' ? '正在进入匹配…' : '快速匹配';
  createRoomLabel.textContent = nextBusy && label === 'create' ? '正在创建房间…' : '创建房间';
  joinRoomBtn.textContent = nextBusy && label === 'join' ? '加入中…' : '加入';
}

function queueElapsedText() {
  const seconds = queuedAt ? Math.max(0, Math.floor((Date.now() - queuedAt) / 1000)) : 0;
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function renderQueueStatus() {
  if (!queued) return;
  queueStatusEl.textContent = format('queue.status', {
    mode: modeDisplay(queuedMode),
    time: queueElapsedText(),
    count: Math.max(1, waiting)
  });
}

function startQueueTimer() {
  stopQueueTimer();
  queueTimer = window.setInterval(renderQueueStatus, 500);
}

function stopQueueTimer() {
  if (queueTimer !== null) {
    window.clearInterval(queueTimer);
    queueTimer = null;
  }
}

function wsUrl() {
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${window.location.host}/ws`;
}

function detachSocket(ws) {
  if (!ws) return;
  ws.onopen = null;
  ws.onmessage = null;
  ws.onerror = null;
  ws.onclose = null;
  try { ws.close(1000, 'client done'); } catch (_) { /* ignore */ }
}

function closeSocket() {
  const ws = socket;
  socket = null;
  detachSocket(ws);
}

function resetToIdle() {
  stopQueueTimer();
  queued = false;
  waiting = 0;
  queuedAt = 0;
  requestedMode = 'standard';
  queuedMode = 'standard';
  queueBox.hidden = true;
  closeSocket();
  setBusy(false);
}

function updateResumeBox() {
  const activeRoom = getActiveRoom();
  if (activeRoom && readRoomCredential(activeRoom)) {
    resumeBox.hidden = false;
    resumeLink.href = `game.html?room=${encodeURIComponent(activeRoom)}`;
    if (resumeCodeEl) resumeCodeEl.textContent = activeRoom;
  } else {
    resumeBox.hidden = true;
  }
}

function handleMessage(event) {
  let data;
  try { data = JSON.parse(event.data); } catch (_) { return; }
  if (!data || typeof data.type !== 'string') return;

  if (data.type === 'queue_joined') {
    busy = false;
    queued = true;
    queuedAt = Date.now();
    queuedMode = data.mode === 'blitz' ? 'blitz' : (data.mode === 'standard' ? 'standard' : requestedMode);
    waiting = Math.max(1, Number(data.waiting) || 1);
    setBusy(true, 'queued');
    queueBox.hidden = false;
    renderQueueStatus();
    startQueueTimer();
    showToast('已进入匹配大厅，正在寻找对手…');
    return;
  }

  if (data.type === 'queue_status') {
    if (!queued) return;
    if (data.mode === 'blitz' || data.mode === 'standard') queuedMode = data.mode;
    waiting = Math.max(1, Number(data.waiting) || 1);
    renderQueueStatus();
    return;
  }

  if (data.type === 'queue_left') {
    if (!queued) return;
    resetToIdle();
    showToast('已取消匹配。');
    return;
  }

  if (data.type === 'queue_replaced') {
    resetToIdle();
    showError(data.message || '该账号已在另一个窗口进入匹配。');
    return;
  }

  if (data.type === 'room_joined') {
    const code = sanitizeRoomCode(data.room);
    const seat = data.seat;
    const token = typeof data.roomToken === 'string' ? data.roomToken : '';
    if (code.length !== 6 || (seat !== 0 && seat !== 1) || token.length < 8) {
      resetToIdle();
      showError('服务器返回的房间信息不完整，请重试。');
      return;
    }
    const viaQueue = queued;
    saveRoomCredential(code, token, seat);
    setActiveRoom(code);
    stopQueueTimer();
    queued = false;
    busy = false;
    queueBox.hidden = true;
    closeSocket();
    showToast(viaQueue ? '匹配成功，正在进入房间…' : '已进入房间，正在加载对局…');
    window.location.assign(`game.html?room=${encodeURIComponent(code)}`);
    return;
  }

  if (data.type === 'error') {
    const wasQueued = queued;
    resetToIdle();
    showError(data.message || '操作失败，请重试。');
    if (wasQueued) showToast('匹配失败，请重试。');
    return;
  }

  if (data.type === 'auth_failed') {
    resetToIdle();
    clearAccountOnly();
    const next = 'online.html' + window.location.search;
    window.location.replace(loginUrl(next, data.message || '登录状态已失效，请重新登录。'));
    return;
  }

  if (data.type === 'account_deleted' || data.type === 'account_banned') {
    resetToIdle();
    clearAccountStorage();
    const fallback = data.type === 'account_banned' ? '账号已被封禁。' : '账号已注销。';
    window.location.replace('index.html?notice=' + encodeURIComponent(data.message || fallback));
    return;
  }
  // pong 等其它消息忽略。
}

function connectAndSend(payload) {
  let ws;
  try {
    ws = new WebSocket(wsUrl());
  } catch (_) {
    setBusy(false);
    showError('连接服务器失败，请检查网络后重试。');
    return;
  }
  socket = ws;
  ws.onopen = () => {
    if (socket !== ws) return;
    try { ws.send(JSON.stringify(payload)); }
    catch (_) {
      socket = null;
      detachSocket(ws);
      setBusy(false);
      showError('发送请求失败，请重试。');
    }
  };
  ws.onmessage = event => {
    if (socket !== ws) return;
    handleMessage(event);
  };
  ws.onerror = () => { /* onclose 会统一处理 */ };
  ws.onclose = () => {
    if (socket !== ws) return;
    const wasQueued = queued;
    const wasBusy = busy;
    socket = null;
    resetToIdle();
    if (wasQueued) showError('匹配连接已断开，请重新进入匹配。');
    else if (wasBusy) showError('连接服务器失败，请检查网络后重试。');
    else showError('与服务器的连接已断开，请重试。');
  };
}

function startMatchmaking() {
  if (busy || queued) return;
  clearError();
  const account = getAccount();
  if (!account) {
    window.location.replace(loginUrl('online.html', '请先登录账号。'));
    return;
  }
  const mode = selectedLobbyMode();
  requestedMode = mode;
  setBusy(true, 'queue');
  connectAndSend({ type: 'queue_join', token: account.token, mode });
}

function cancelMatchmaking() {
  if (!queued) return;
  const ws = socket;
  if (ws && ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify({ type: 'queue_cancel' })); } catch (_) { /* ignore */ }
  }
  resetToIdle();
  showToast('已取消匹配。');
}

function openCreateRoomDialog() {
  if (busy || queued) return;
  clearError();
  const account = getAccount();
  if (!account) {
    window.location.replace(loginUrl('online.html', '请先登录账号。'));
    return;
  }
  const initialMode = selectedLobbyMode();
  createModeInputs.forEach(input => { input.checked = input.value === initialMode; });
  if (createRoomDialog && typeof createRoomDialog.showModal === 'function') {
    createRoomDialog.showModal();
  } else {
    createRoomWithMode(initialMode);
  }
}

function createRoomWithMode(mode) {
  if (busy || queued) return;
  clearError();
  const account = getAccount();
  if (!account) {
    window.location.replace(loginUrl('online.html', '请先登录账号。'));
    return;
  }
  requestedMode = mode === 'blitz' ? 'blitz' : 'standard';
  setBusy(true, 'create');
  connectAndSend({ type: 'create', token: account.token, mode: requestedMode });
}

function joinRoom() {
  if (busy || queued) return;
  clearError();
  const code = sanitizeRoomCode(joinCodeInput.value);
  joinCodeInput.value = code;
  if (code.length !== 6) {
    showError('请输入 6 位房间号。');
    joinCodeInput.focus();
    return;
  }
  const account = getAccount();
  if (!account) {
    window.location.replace(loginUrl('online.html', '请先登录账号。'));
    return;
  }
  setBusy(true, 'join');
  connectAndSend({ type: 'join', code, token: account.token });
}

(async () => {
  const account = await requireAuth();
  if (!account) return;
  initShell();

  const params = new URLSearchParams(window.location.search);
  const roomParam = sanitizeRoomCode(params.get('room'));
  if (roomParam) joinCodeInput.value = roomParam;
  updateResumeBox();

  quickMatchBtn.addEventListener('click', startMatchmaking);
  createRoomBtn.addEventListener('click', openCreateRoomDialog);
  queueCancelBtn.addEventListener('click', cancelMatchmaking);
  joinForm.addEventListener('submit', event => {
    event.preventDefault();
    joinRoom();
  });
  joinCodeInput.addEventListener('input', () => {
    joinCodeInput.value = sanitizeRoomCode(joinCodeInput.value);
  });
  if (createRoomDialog) {
    createRoomDialog.addEventListener('click', event => {
      if (event.target === createRoomDialog) createRoomDialog.close();
    });
  }
  if (createRoomCloseBtn) createRoomCloseBtn.addEventListener('click', () => createRoomDialog && createRoomDialog.close());
  if (createRoomCancelBtn) createRoomCancelBtn.addEventListener('click', () => createRoomDialog && createRoomDialog.close());
  if (createRoomConfirmBtn) {
    createRoomConfirmBtn.addEventListener('click', () => {
      const mode = selectedCreateMode();
      if (createRoomDialog && createRoomDialog.open) createRoomDialog.close();
      createRoomWithMode(mode);
    });
  }

  window.addEventListener('pagehide', () => {
    stopQueueTimer();
    closeSocket();
  });
})();
