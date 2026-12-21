import {
  requireAuth, getAccount, updateAccountUser, clearAccountOnly, clearAccountStorage, loginUrl
} from './api.js?v=18';
import { $, escapeHtml, showToast, initDialogClose } from './ui.js?v=18';
import { initPresence, refreshPresence } from './presence.js?v=18';
import { t } from './i18n.js?v=18';
import { formatRating } from './ranks.js?v=18';
import {
  sanitizeRoomCode, readRoomCredential, saveRoomCredential, clearRoomCredential,
  setActiveRoom, clearActiveRoom, inviteLinkFor, setFlash
} from './session.js?v=18';
import {
  SIZE, ROMAN, CIRCLED, PLAYERS, inBounds, coordLabel, pieceIndex, pieceShort,
  buildOptionsFor, legalMovesFor, hasAnyLegalMove, makeInitialState, makeSnapshot
} from './rules.js?v=18';

const ICON_WORKER = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7.2" r="3.6" fill="currentColor"/><path d="M5.2 21c.4-4.7 3-7.3 6.8-7.3s6.4 2.6 6.8 7.3H5.2Z" fill="currentColor"/></svg>';
const ICON_CROWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.2 18.4h15.6M5 8l4.3 4L12 5l2.7 7L19 8l-1.4 8.4H6.4L5 8Z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" stroke-linecap="round"/></svg>';
const ICON_PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>';
const ICON_CAP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19h16M6 19v-4.5a6 6 0 0 1 12 0V19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 8.5V5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="4.2" r="1.3" fill="currentColor"/></svg>';
const LOCAL_SAVE_KEY = 'santorini-local-save-v1';

const boardEl = $('#board');
const coordsXEl = $('#coordsX');
const coordsYEl = $('#coordsY');
const turnCardEl = $('#turnCard');
const turnEyebrowEl = $('#turnEyebrow');
const turnNameTextEl = $('#turnNameText');
const moveCountEl = $('#moveCount');
const turnGuideEl = $('#turnGuide');
const stepsEl = $('#steps');
const playersEl = $('#players');
const playerCardRed = $('#playerCardRed');
const playerCardBlue = $('#playerCardBlue');
const playerNameRed = $('#playerNameRed');
const playerNameBlue = $('#playerNameBlue');
const playerStateRed = $('#playerStateRed');
const playerStateBlue = $('#playerStateBlue');
const playerMetaRed = $('#playerMetaRed');
const playerMetaBlue = $('#playerMetaBlue');
const playerRatingRed = $('#playerRatingRed');
const playerRatingBlue = $('#playerRatingBlue');
const playerClockRed = $('#playerClockRed');
const playerClockBlue = $('#playerClockBlue');
const logListEl = $('#logList');
const logCountEl = $('#logCount');
const resultEl = $('#result');
const resultCardEl = $('#resultCard');
const resultTitleEl = $('#resultTitle');
const resultTextEl = $('#resultText');
const resultEloEl = $('#resultElo');
const resultAgainBtn = $('#resultAgain');
const resultUndoBtn = $('#resultUndo');
const menuBtn = $('#menuBtn');
const undoBtn = $('#undoBtn');
const soundBtn = $('#soundBtn');
const rulesBtn = $('#rulesBtn');
const resetBtn = $('#resetBtn');
const rulesDialog = $('#rulesDialog');
const resetDialog = $('#resetDialog');
const resetCancelBtn = $('#resetCancel');
const resetConfirmBtn = $('#resetConfirm');
const onlineBarEl = $('#onlineBar');
const onlineDotEl = $('#onlineDot');
const onlineStatusEl = $('#onlineStatus');
const onlineCodeEl = $('#onlineCode');
const onlineModeBadgeEl = $('#onlineModeBadge');
const copyLinkBtn = $('#copyLinkBtn');
const leaveRoomBtn = $('#leaveRoomBtn');
const onlineActionsEl = $('#onlineActions');
const onlineDrawStatusEl = $('#drawOfferStatus');
const offerDrawBtn = $('#offerDrawBtn');
const resignBtn = $('#resignBtn');
const drawOfferBox = $('#drawOfferBox');
const drawOfferTextEl = $('#drawOfferText');
const acceptDrawBtn = $('#acceptDrawBtn');
const declineDrawBtn = $('#declineDrawBtn');

coordsXEl.innerHTML = Array.from({ length: SIZE }, (_, c) => `<span>${String.fromCharCode(65 + c)}</span>`).join('');
coordsYEl.innerHTML = Array.from({ length: SIZE }, (_, r) => `<span>${r + 1}</span>`).join('');

(async () => {
  const params = new URLSearchParams(window.location.search);
  const roomParam = sanitizeRoomCode(params.get('room'));
  const wantsOnline = params.get('mode') === 'online' || params.has('room');
  if (wantsOnline && roomParam.length !== 6) {
    window.location.replace('online.html');
    return;
  }

  const sessionAccount = await requireAuth();
  if (!sessionAccount) return;
  initPresence();

  let credential = null;
  if (roomParam) {
    credential = readRoomCredential(roomParam);
    if (!credential) {
      window.location.replace(`online.html?room=${encodeURIComponent(roomParam)}`);
      return;
    }
  }

  runGame({ roomParam, credential, account: sessionAccount });
})();

function runGame({ roomParam, credential, account }) {
  const isOnline = Boolean(roomParam);
  const mode = isOnline ? 'online' : 'local';
  document.body.classList.toggle('game-online', isOnline);
  document.body.classList.toggle('game-local', !isOnline);

  let state = makeInitialState();
  let history = [];
  let preMove = null;
  let soundOn = true;
  let audioCtx = null;
  let resultShown = false;
  let joinedOnce = false;
  const CLOCK_INITIAL_MS = 3 * 60 * 1000;
  const CLOCK_LOW_MS = 30 * 1000;
  const localClocks = { remaining: [CLOCK_INITIAL_MS, CLOCK_INITIAL_MS], lastAt: Date.now() };
  let clockTimer = null;
  let localTimeoutShown = false;

  try {
    const stored = window.localStorage.getItem('santorini-sound');
    if (stored === 'off') soundOn = false;
    if (stored === 'on') soundOn = true;
  } catch (_) { /* ignore */ }

  const online = {
    active: isOnline,
    code: roomParam || '',
    seat: credential ? credential.seat : 0,
    token: credential ? credential.token : '',
    ws: null,
    connected: !isOnline,
    resuming: false,
    pending: false,
    leaving: false,
    reconnectAttempt: 0,
    reconnectTimer: null,
    resumeTimer: null,
    seats: [false, false],
    players: [null, null],
    rematch: [false, false],
    lastResult: null,
    drawOffer: null,
    mode: 'standard',
    clock: {
      initialMs: CLOCK_INITIAL_MS,
      remainingMs: [CLOCK_INITIAL_MS, CLOCK_INITIAL_MS],
      running: false,
      turn: 0,
      receivedAt: Date.now()
    }
  };

  /* ── 账号与座位信息 ─────────────────────────────────── */
  function syncAccountFromSeat() {
    if (!isOnline) return;
    const current = getAccount();
    const mine = online.players[online.seat];
    if (!current || !mine) return;
    updateAccountUser({
      ...current.user,
      rating: mine.rating,
      games: mine.games,
      wins: mine.wins,
      losses: mine.losses
    });
  }

  function normalizeRoomPlayer(value) {
    if (!value || typeof value !== 'object' || typeof value.name !== 'string') return null;
    const limit = (input, fallback = 0) => (
      Number.isFinite(Number(input)) ? Math.max(0, Math.round(Number(input))) : fallback
    );
    return {
      name: value.name.slice(0, 16),
      rating: limit(value.rating, 1200),
      games: limit(value.games),
      wins: limit(value.wins),
      losses: limit(value.losses)
    };
  }

  function normalizeVotes(value) {
    return Array.isArray(value) ? [Boolean(value[0]), Boolean(value[1])] : [false, false];
  }

  function normalizeClock(value) {
    const rawInitial = Number(value && value.initialMs);
    const initialMs = Number.isFinite(rawInitial) && rawInitial >= 1000
      ? Math.min(3600000, rawInitial)
      : CLOCK_INITIAL_MS;
    const fallback = {
      initialMs,
      remainingMs: [initialMs, initialMs],
      running: false,
      turn: 0,
      receivedAt: Date.now()
    };
    if (!value || typeof value !== 'object') return fallback;
    const raw = Array.isArray(value.remainingMs) ? value.remainingMs : [];
    const remainingMs = [0, 1].map(index => {
      const number = Number(raw[index]);
      return Number.isFinite(number) ? Math.min(initialMs, Math.max(0, number)) : initialMs;
    });
    return {
      initialMs,
      remainingMs,
      running: Boolean(value.running),
      turn: value.turn === 1 ? 1 : 0,
      receivedAt: Date.now()
    };
  }

  function normalizeLastResult(value) {
    if (!value || typeof value !== 'object' || !Array.isArray(value.changes)) return null;
    const changes = value.changes.map(change => {
      if (!change || typeof change !== 'object') return null;
      return {
        seat: change.seat === 1 ? 1 : 0,
        name: String(change.name || '').slice(0, 16),
        before: Number(change.before) || 0,
        delta: Number(change.delta) || 0,
        rating: Number(change.rating) || 0
      };
    }).filter(Boolean);
    if (changes.length !== 2) return null;
    const winnerSeat = value.winnerSeat === 0 || value.winnerSeat === 1 ? value.winnerSeat : null;
    return { winnerSeat, changes };
  }

  /* ── 对局状态 ───────────────────────────────────────── */
  function normalizeState(remote) {
    const fallback = makeInitialState();
    if (!remote || typeof remote !== 'object') return fallback;
    const rawBoard = Array.isArray(remote.board) ? remote.board : [];
    const board = Array.from({ length: SIZE }, (_, r) => Array.from({ length: SIZE }, (_, c) => {
      const row = rawBoard[r];
      const value = row && Array.isArray(row) ? Number(row[c]) : 0;
      return Number.isInteger(value) && value >= 0 && value <= 4 ? value : 0;
    }));
    const piecesValid = Array.isArray(remote.pieces) && remote.pieces.length === 4 && remote.pieces.every(piece => (
      piece && typeof piece.id === 'string' &&
      (piece.player === 0 || piece.player === 1) &&
      Number.isInteger(piece.r) && Number.isInteger(piece.c) &&
      inBounds(piece.r, piece.c)
    ));
    if (!piecesValid) return fallback;

    const phases = ['select', 'build', 'over'];
    const log = Array.isArray(remote.log)
      ? remote.log.filter(entry => entry && typeof entry.text === 'string').slice(-80).map(entry => ({
          tone: ['red', 'blue', 'system'].includes(entry.tone) ? entry.tone : 'system',
          badge: typeof entry.badge === 'string' ? entry.badge.slice(0, 2) : '·',
          text: entry.text.slice(0, 500)
        }))
      : fallback.log;
    const moveCount = Number.isInteger(remote.moveCount) && remote.moveCount >= 0 ? remote.moveCount : 0;
    const winner = remote.winner === 0 || remote.winner === 1 ? remote.winner : null;
    const winReason = ['summit', 'trapped', 'surrender', 'timeout', 'draw'].includes(remote.winReason) ? remote.winReason : null;
    const lastFrom = Array.isArray(remote.lastFrom) && remote.lastFrom.length === 2
      ? [Number(remote.lastFrom[0]), Number(remote.lastFrom[1])]
      : null;

    let phase = phases.includes(remote.phase) ? remote.phase : 'select';
    if (phase === 'over' && winner === null && winReason !== 'draw') phase = 'select';
    return {
      board,
      pieces: remote.pieces.map(piece => ({ id: piece.id, player: piece.player, r: piece.r, c: piece.c })),
      turn: remote.turn === 1 ? 1 : 0,
      phase,
      selectedId: typeof remote.selectedId === 'string' ? remote.selectedId : null,
      winner: phase === 'over' ? winner : null,
      winReason: phase === 'over' ? winReason : null,
      moveCount,
      lastFrom,
      log
    };
  }

  function applySnapshot(snap) {
    state = normalizeState(snap);
    state.phase = snap.phase === 'over' ? 'over' : state.phase;
    preMove = null;
  }

  function findPiece(r, c) {
    return state.pieces.find(piece => piece.r === r && piece.c === c) || null;
  }

  function pieceById(id) {
    return state.pieces.find(piece => piece.id === id) || null;
  }

  function loadLocalSave() {
    if (isOnline) return;
    try {
      const raw = window.sessionStorage.getItem(LOCAL_SAVE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object' || !saved.state) return;
      state = normalizeState(saved.state);
      history = Array.isArray(saved.history) ? saved.history.map(normalizeState) : [];
      preMove = saved.preMove ? normalizeState(saved.preMove) : null;
      if (saved.clock && Array.isArray(saved.clock.remaining)) {
        localClocks.remaining = [0, 1].map(index => {
          const number = Number(saved.clock.remaining[index]);
          return Number.isFinite(number) ? Math.min(CLOCK_INITIAL_MS, Math.max(0, number)) : CLOCK_INITIAL_MS;
        });
      }
      localClocks.lastAt = Date.now();
    } catch (_) { /* 存档损坏时从新对局开始 */ }
  }

  function saveLocalSave() {
    if (isOnline) return;
    try {
      window.sessionStorage.setItem(LOCAL_SAVE_KEY, JSON.stringify({
        state,
        history,
        preMove,
        clock: { remaining: localClocks.remaining.map(value => Math.max(0, Math.round(value))) }
      }));
    } catch (_) { /* ignore */ }
  }

  /* ── 思考时钟 ───────────────────────────────────────── */
  function resetLocalClock() {
    localClocks.remaining = [CLOCK_INITIAL_MS, CLOCK_INITIAL_MS];
    localClocks.lastAt = Date.now();
    localTimeoutShown = false;
  }

  function updateLocalClock(now = Date.now()) {
    const elapsed = Math.max(0, now - localClocks.lastAt);
    localClocks.lastAt = now;
    if (state.phase !== 'select' && state.phase !== 'build') return;
    const seat = state.turn === 1 ? 1 : 0;
    localClocks.remaining[seat] = Math.max(0, localClocks.remaining[seat] - elapsed);
  }

  function getDisplayClock(seat, now = Date.now()) {
    if (!isOnline) return Math.max(0, localClocks.remaining[seat]);
    const clock = online.clock;
    if (!clock) return CLOCK_INITIAL_MS;
    let remaining = clock.remainingMs[seat];
    const live = clock.running && clock.turn === seat && state.phase !== 'over'
      && online.connected && !online.resuming && bothOnline();
    if (live) remaining -= Math.max(0, now - clock.receivedAt);
    return Math.max(0, remaining);
  }

  function freezeOnlineClock(now = Date.now()) {
    if (!isOnline || !online.clock) return;
    const remaining = [0, 1].map(seat => getDisplayClock(seat, now));
    online.clock = {
      remainingMs: remaining,
      running: false,
      turn: online.clock.turn,
      receivedAt: now
    };
  }

  function formatClock(ms) {
    const safe = Math.max(0, ms);
    if (safe >= CLOCK_LOW_MS) {
      const totalSeconds = Math.floor(safe / 1000);
      const minutes = Math.floor(totalSeconds / 60);
      const seconds = totalSeconds % 60;
      return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }
    const hundredths = Math.floor(safe / 10);
    const seconds = Math.floor(hundredths / 100);
    const fraction = hundredths % 100;
    return `${String(seconds).padStart(2, '0')}.${String(fraction).padStart(2, '0')}`;
  }

  function renderClocks(now = Date.now()) {
    [
      [playerClockRed, 0],
      [playerClockBlue, 1]
    ].forEach(([el, seat]) => {
      if (!el) return;
      const remaining = getDisplayClock(seat, now);
      const text = formatClock(remaining);
      if (el.textContent !== text) el.textContent = text;
      el.classList.toggle('is-low', remaining < CLOCK_LOW_MS);
    });
  }

  function handleLocalClockTimeout() {
    if (isOnline || state.phase === 'over' || localTimeoutShown) return;
    const loser = state.turn === 1 ? 1 : 0;
    localTimeoutShown = true;
    localClocks.remaining[loser] = 0;
    state.phase = 'over';
    state.winner = 1 - loser;
    state.winReason = 'timeout';
    state.selectedId = null;
    preMove = null;
    state.log.push({
      tone: 'system',
      badge: '时',
      text: `${PLAYERS[loser].name}思考时间用完，${PLAYERS[1 - loser].name}获胜。`
    });
    sfx('invalid');
    render({ focusResult: true });
  }

  function tickClocks() {
    const now = Date.now();
    if (!isOnline) {
      updateLocalClock(now);
      if (state.phase !== 'over' && localClocks.remaining[state.turn] <= 0) {
        handleLocalClockTimeout();
      }
    }
    renderClocks(now);
  }

  function startClockTicker() {
    if (clockTimer !== null) return;
    clockTimer = window.setInterval(tickClocks, 50);
  }

  /* ── 联机状态辅助 ───────────────────────────────────── */
  function bothOnline() {
    return Boolean(online.seats[0] && online.seats[1]);
  }

  function onlineStarted() {
    return state.phase === 'over' ||
      (state.moveCount || 0) > 0 ||
      state.log.length > 1 ||
      state.board.some(row => row.some(level => level > 0)) ||
      Boolean(online.players[0] && online.players[1]);
  }

  function canActOnline() {
    return isOnline &&
      online.connected &&
      !online.resuming &&
      !online.pending &&
      bothOnline() &&
      state.phase !== 'over' &&
      state.turn === online.seat;
  }

  function onlineStatusInfo() {
    if (!online.connected) {
      return { text: online.reconnectAttempt > 0 ? '连接中断，正在重连…' : '正在连接房间…', tone: 'bad' };
    }
    if (online.resuming) return { text: '正在恢复房间连接…', tone: 'warn' };
    if (!online.seats[online.seat]) return { text: '正在进入房间…', tone: 'warn' };
    if (!bothOnline()) {
      if (onlineStarted()) return { text: '对手离线，等待重新连接…', tone: 'warn' };
      return online.seat === 0
        ? { text: '等待好友加入房间…', tone: 'warn' }
        : { text: '等待房主开始…', tone: 'warn' };
    }
    if (state.phase === 'over') {
      if (online.rematch[online.seat]) return { text: '已申请再战，等待对方确认…', tone: 'ok' };
      if (online.rematch[1 - online.seat]) return { text: '对方想再来一局', tone: 'ok' };
      return { text: '对局结束，可申请再来一局', tone: 'ok' };
    }
    return state.turn === online.seat
      ? { text: '轮到你行动', tone: 'ok' }
      : { text: '等待对方行动…', tone: 'ok' };
  }

  function wsUrl() {
    return `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws`;
  }

  function safeSend(payload) {
    if (!online.ws || online.ws.readyState !== WebSocket.OPEN) return false;
    try {
      online.ws.send(JSON.stringify(payload));
      return true;
    } catch (_) {
      return false;
    }
  }

  function clearReconnectTimer() {
    if (online.reconnectTimer !== null) {
      window.clearTimeout(online.reconnectTimer);
      online.reconnectTimer = null;
    }
  }

  function clearResumeTimer() {
    if (online.resumeTimer !== null) {
      window.clearTimeout(online.resumeTimer);
      online.resumeTimer = null;
    }
  }

  function detachSocket(ws, code = 1000, reason = 'client') {
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try { ws.close(code, reason); } catch (_) { /* ignore */ }
  }

  function closeRoomSocket() {
    clearReconnectTimer();
    clearResumeTimer();
    const ws = online.ws;
    online.ws = null;
    detachSocket(ws, 1000, 'leaving');
  }

  function leaveRoom() {
    if (!isOnline) return;
    if (!window.confirm('退出房间？当前对局会立刻结束。')) return;
    online.leaving = true;
    try { if (online.ws && online.ws.readyState === WebSocket.OPEN) online.ws.send(JSON.stringify({ type: 'leave' })); } catch (_) { /* ignore */ }
    closeRoomSocket();
    clearRoomCredential(online.code);
    clearActiveRoom(online.code);
    setFlash('已退出房间。');
    window.location.assign('online.html');
  }

  function scheduleReconnect() {
    if (!isOnline || online.leaving || online.reconnectTimer !== null) return;
    online.reconnectAttempt += 1;
    const delay = Math.min(1200 + (online.reconnectAttempt - 1) * 700, 5000);
    online.reconnectTimer = window.setTimeout(() => {
      online.reconnectTimer = null;
      if (!isOnline || online.connected || online.leaving) return;
      connectResume();
      render();
    }, delay);
  }

  function connectResume() {
    if (!isOnline || online.leaving) return;
    if (online.ws && (online.ws.readyState === WebSocket.OPEN || online.ws.readyState === WebSocket.CONNECTING)) return;
    clearReconnectTimer();
    clearResumeTimer();
    online.resuming = true;
    renderOnlineBar();

    let ws;
    try {
      ws = new WebSocket(wsUrl());
    } catch (_) {
      online.resuming = false;
      scheduleReconnect();
      return;
    }
    online.ws = ws;

    ws.onopen = () => {
      if (online.ws !== ws) return;
      const current = getAccount();
      if (!current) {
        handleAuthFailure('登录状态已失效，请重新登录。');
        return;
      }
      try {
        ws.send(JSON.stringify({
          type: 'resume',
          room: online.code,
          token: current.token,
          roomToken: online.token
        }));
      } catch (_) { /* onclose 会处理 */ }
    };
    ws.onmessage = event => {
      if (online.ws !== ws) return;
      handleOnlineMessage(event);
    };
    ws.onerror = () => { /* onclose 会处理 */ };
    ws.onclose = () => handleSocketClose(ws);

    online.resumeTimer = window.setTimeout(() => {
      online.resumeTimer = null;
      if (online.resuming && online.ws === ws) {
        try { ws.close(); } catch (_) { /* onclose 会处理 */ }
      }
    }, 10000);
  }

  function handleSocketClose(ws) {
    if (online.ws !== ws) return;
    freezeOnlineClock();
    online.ws = null;
    online.connected = false;
    online.resuming = false;
    online.pending = false;
    clearResumeTimer();
    if (!online.leaving) scheduleReconnect();
    renderOnlineBar();
    renderTurn();
    renderBoard();
    renderPlayers();
    renderOnlineActions();
    renderClocks();
    renderResult();
  }

  function handleAuthFailure(message) {
    online.leaving = true;
    closeRoomSocket();
    clearAccountOnly();
    const next = `game.html?room=${encodeURIComponent(online.code)}`;
    window.location.replace(loginUrl(next, message || '登录状态已失效，请重新登录。'));
  }

  function handleOnlineMessage(event) {
    let data;
    try { data = JSON.parse(event.data); } catch (_) { return; }
    if (!data || typeof data.type !== 'string') return;

    if (data.type === 'seat_changed') {
      if (sanitizeRoomCode(data.room) !== online.code) return;
      if (data.seat === 0 || data.seat === 1) online.seat = data.seat;
      if (typeof data.roomToken === 'string' && data.roomToken.length >= 8) {
        online.token = data.roomToken;
      }
      saveRoomCredential(online.code, online.token, online.seat);
      setActiveRoom(online.code);
      return;
    }

    if (data.type === 'room_joined') {
      const code = sanitizeRoomCode(data.room);
      if (code !== online.code) return;
      const seat = data.seat === 0 || data.seat === 1 ? data.seat : online.seat;
      online.seat = seat;
      if (typeof data.roomToken === 'string' && data.roomToken.length >= 8) {
        online.token = data.roomToken;
        saveRoomCredential(online.code, online.token, online.seat);
      }
      setActiveRoom(online.code);
      clearReconnectTimer();
      clearResumeTimer();
      online.connected = true;
      online.resuming = false;
      online.pending = false;
      online.reconnectAttempt = 0;
      applyPresence(data);
      if (data.state) state = normalizeState(data.state);
      syncAccountFromSeat();
      render();
      refreshPresence();
      if (!joinedOnce) {
        joinedOnce = true;
        showToast(`已进入房间 ${online.code}。`);
      }
      return;
    }

    if (data.type === 'sync') {
      if (data.room && sanitizeRoomCode(data.room) !== online.code) return;
      const code = sanitizeRoomCode(data.room);
      if (code.length === 6 && code !== online.code) return;
      const wasBoth = bothOnline();
      const wasResuming = online.resuming;
      const wasOver = state.phase === 'over';
      const wasStarted = onlineStarted();
      const previousDrawOffer = online.drawOffer;
      clearResumeTimer();
      clearReconnectTimer();
      online.connected = true;
      online.resuming = false;
      online.pending = false;
      online.reconnectAttempt = 0;
      applyPresence(data);
      if (data.state) state = normalizeState(data.state);
      syncAccountFromSeat();
      const nowBoth = bothOnline();
      render();
      refreshPresence();
      if (wasResuming) {
        showToast(nowBoth ? '连接已恢复，对局继续。' : '已重新连接，等待对手上线。');
      } else if (!wasBoth && nowBoth) {
        showToast(wasStarted ? '对手已重新连接，对局继续。' : '双方已就位，对局开始。');
      } else if (wasBoth && !nowBoth) {
        showToast('对手已离线，等待重新连接…');
      } else if (wasOver && state.phase !== 'over' && state.moveCount === 0) {
        showToast('先后手已交换，新对局开始。');
      }
      if (previousDrawOffer !== online.drawOffer && state.phase !== 'over') {
        if (online.drawOffer === online.seat) showToast('已向对手请求和棋。');
        else if (online.drawOffer === 1 - online.seat) showToast('对手请求和棋，是否接受？');
      }
      return;
    }

    if (data.type === 'error') {
      online.pending = false;
      showToast(data.message || '操作失败，请重试。');
      render();
      return;
    }

    if (data.type === 'auth_failed') {
      handleAuthFailure(data.message);
      return;
    }

    if (data.type === 'account_deleted' || data.type === 'account_banned') {
      online.leaving = true;
      closeRoomSocket();
      clearAccountStorage();
      const fallback = data.type === 'account_banned' ? '账号已被封禁。' : '账号已注销。';
      window.location.replace('index.html?notice=' + encodeURIComponent(data.message || fallback));
      return;
    }

    if (data.type === 'resume_failed') {
      online.leaving = true;
      closeRoomSocket();
      const code = online.code;
      clearRoomCredential(code);
      clearActiveRoom(code);
      setFlash(data.message || '房间连接已失效，请重新加入。');
      window.location.replace(`online.html?room=${encodeURIComponent(code)}`);
      return;
    }

    if (data.type === 'room_closed') {
      online.leaving = true;
      closeRoomSocket();
      clearRoomCredential(online.code);
      clearActiveRoom(online.code);
      setFlash(data.message || '房间已关闭。');
      window.location.replace('online.html');
      return;
    }

    if (data.type === 'replaced') {
      online.leaving = true;
      closeRoomSocket();
      clearRoomCredential(online.code);
      clearActiveRoom(online.code);
      setFlash(data.message || '该账号已在另一个窗口继续对局。');
      window.location.replace('online.html');
    }
    // pong 等其它消息忽略。
  }

  function applyPresence(data) {
    online.seats = Array.isArray(data.seats)
      ? [Boolean(data.seats[0]), Boolean(data.seats[1])]
      : [false, false];
    online.players = Array.isArray(data.players)
      ? [normalizeRoomPlayer(data.players[0]), normalizeRoomPlayer(data.players[1])]
      : [null, null];
    online.rematch = normalizeVotes(data.rematch);
    online.lastResult = normalizeLastResult(data.lastResult);
    online.drawOffer = data.drawOffer === 0 || data.drawOffer === 1 ? data.drawOffer : null;
    if (data.mode === 'standard' || data.mode === 'blitz') online.mode = data.mode;
    online.clock = normalizeClock(data.clock);
  }

  /* ── 联机操作 ───────────────────────────────────────── */
  function onlineRequestMove(piece, move) {
    if (!canActOnline() || online.pending) return;
    online.pending = true;
    if (!safeSend({ type: 'move', pieceId: piece.id, to: { r: move.r, c: move.c } })) {
      online.pending = false;
      showToast('连接已断开，正在重连…');
    }
  }

  function onlineRequestBuild(option) {
    if (!canActOnline() || online.pending) return;
    online.pending = true;
    if (!safeSend({ type: 'build', r: option.r, c: option.c })) {
      online.pending = false;
      showToast('连接已断开，正在重连…');
    }
  }

  function onlineRequestRematch() {
    if (!isOnline || online.pending) return;
    if (!online.connected || !bothOnline()) {
      showToast('等待双方连接后即可再来一局。');
      return;
    }
    online.pending = true;
    if (!safeSend({ type: 'rematch' })) {
      online.pending = false;
      showToast('连接已断开，正在重连…');
    }
    render();
  }

  function onlineActionsAvailable() {
    return isOnline && online.connected && !online.resuming && bothOnline() && state.phase !== 'over';
  }

  function sendOnlineAction(payload) {
    if (!onlineActionsAvailable() || online.pending) return false;
    if (!online.ws || online.ws.readyState !== WebSocket.OPEN) {
      showToast('连接已断开，正在重连…');
      return false;
    }
    online.pending = true;
    if (!safeSend(payload)) {
      online.pending = false;
      showToast('连接已断开，正在重连…');
      return false;
    }
    render();
    return true;
  }

  function onlineOfferDraw() {
    if (!onlineActionsAvailable() || online.drawOffer !== null) return;
    sendOnlineAction({ type: 'offer_draw' });
  }

  function onlineAcceptDraw() {
    if (!onlineActionsAvailable() || online.drawOffer === null || online.drawOffer === online.seat) return;
    sendOnlineAction({ type: 'accept_draw' });
  }

  function onlineDeclineDraw() {
    if (!onlineActionsAvailable() || online.drawOffer === null || online.drawOffer === online.seat) return;
    sendOnlineAction({ type: 'decline_draw' });
  }

  function onlineResign() {
    if (!onlineActionsAvailable()) return;
    if (!window.confirm('确定投降吗？本局会判对方获胜并结算 Elo。')) return;
    sendOnlineAction({ type: 'resign' });
  }

  async function copyInviteLink() {
    if (!online.code) return;
    const link = inviteLinkFor(online.code);
    try {
      await navigator.clipboard.writeText(link);
      showToast('邀请链接已复制。');
    } catch (_) {
      window.prompt('复制邀请链接：', link);
    }
  }

  /* ── 音效与提示 ─────────────────────────────────────── */
  function ensureAudio() {
    if (!audioCtx) {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return null;
      try { audioCtx = new AudioCtor(); } catch (_) { return null; }
    }
    if (audioCtx.state === 'suspended') {
      try { audioCtx.resume(); } catch (_) { /* ignore */ }
    }
    return audioCtx;
  }

  function tone(ctx, freq, start, duration, type, volume) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.03);
  }

  function sfx(type) {
    if (!soundOn) return;
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      if (type === 'select') {
        tone(ctx, 620, now, 0.07, 'sine', 0.025);
      } else if (type === 'move') {
        tone(ctx, 470, now, 0.07, 'sine', 0.028);
        tone(ctx, 660, now + 0.055, 0.09, 'sine', 0.024);
      } else if (type === 'build') {
        tone(ctx, 392, now, 0.11, 'triangle', 0.035);
        tone(ctx, 523, now + 0.055, 0.1, 'sine', 0.018);
      } else if (type === 'cap') {
        tone(ctx, 330, now, 0.12, 'triangle', 0.035);
        tone(ctx, 247, now + 0.08, 0.16, 'sine', 0.03);
      } else if (type === 'win') {
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, index) => {
          tone(ctx, freq, now + index * 0.105, 0.24, 'sine', 0.036);
        });
        tone(ctx, 261.63, now, 0.5, 'triangle', 0.018);
      } else if (type === 'invalid') {
        tone(ctx, 170, now, 0.09, 'triangle', 0.018);
      } else if (type === 'undo') {
        tone(ctx, 420, now, 0.07, 'sine', 0.022);
        tone(ctx, 300, now + 0.055, 0.09, 'sine', 0.02);
      }
    } catch (_) { /* ignore */ }
  }

  /* ── 渲染 ───────────────────────────────────────────── */
  function renderBoard(options = {}) {
    let selected = null;
    const moveMap = new Map();
    const buildMap = new Map();
    const interactive = isOnline ? canActOnline() : true;

    if (interactive && state.phase === 'select' && state.selectedId) {
      const piece = pieceById(state.selectedId);
      if (piece && piece.player === state.turn) {
        selected = piece;
        legalMovesFor(piece, state.board, state.pieces).forEach(move => {
          moveMap.set(`${move.r},${move.c}`, move);
        });
      }
    } else if (interactive && state.phase === 'build') {
      const piece = pieceById(state.selectedId);
      if (piece) {
        selected = piece;
        buildOptionsFor(piece.r, piece.c, state.pieces, state.board).forEach(option => {
          buildMap.set(`${option.r},${option.c}`, option);
        });
      }
    }

    const occupied = new Map(state.pieces.map(piece => [`${piece.r},${piece.c}`, piece]));
    const ownMovesCache = new Map();
    if (interactive && state.phase === 'select') {
      state.pieces.forEach(piece => {
        if (piece.player !== state.turn) return;
        ownMovesCache.set(piece.id, legalMovesFor(piece, state.board, state.pieces).length);
      });
    }

    let html = '';
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const k = `${r},${c}`;
        const level = state.board[r][c];
        const occupant = occupied.get(k) || null;
        const move = moveMap.get(k) || null;
        const build = buildMap.get(k) || null;
        const classes = ['cell'];

        if (level === 4) classes.push('is-capped');
        if (occupant) classes.push(occupant.player === 0 ? 'has-red' : 'has-blue');
        if (interactive && state.phase === 'select' && occupant && occupant.player === state.turn) classes.push('selectable');
        if (selected && occupant && occupant.id === selected.id) classes.push('is-selected');
        if (move) {
          classes.push('move-target', 'has-hint');
          if (move.win) classes.push('win-target');
        }
        if (build) classes.push('build-target', 'has-hint');

        let label = coordLabel(r, c);
        if (occupant) {
          label += `，${PLAYERS[occupant.player].name}${CIRCLED[pieceIndex(occupant, state.pieces)]}号棋子，位于第${level}层`;
        } else if (level === 4) {
          label += '，已封顶，不可进入';
        } else {
          label += `，第${level}层`;
        }
        if (move) {
          label += move.win ? '，可移动并登上第三层获胜' : '，可移动到这里';
        } else if (build) {
          label += build.cap ? '，可封顶' : `，可建至第${build.level + 1}层`;
        } else if (interactive && state.phase === 'select' && occupant && occupant.player === state.turn) {
          if (selected && selected.id === occupant.id) label += '，已选中，再次点击取消';
          else if (ownMovesCache.get(occupant.id) === 0) label += '，当前无合法移动';
          else label += '，点击选择';
        }

        let layersHtml = '';
        const floorCount = Math.min(level, 3);
        for (let i = 0; i < floorCount; i++) {
          const isNew = Boolean(
            options.built && options.built.r === r && options.built.c === c &&
            level !== 4 && i === floorCount - 1
          );
          layersHtml += `<span class="level${isNew ? ' new' : ''}" style="--k:${i + 1}" aria-hidden="true"></span>`;
        }

        let domeHtml = '';
        if (level === 4) {
          const domeNew = Boolean(options.built && options.built.r === r && options.built.c === c);
          domeHtml = `<span class="dome${domeNew ? ' new' : ''}" style="--h:3" aria-hidden="true"></span>`;
        }

        let pieceHtml = '';
        if (occupant) {
          const isSelected = Boolean(selected && selected.id === occupant.id);
          const canPulse = interactive && state.phase === 'select' && occupant.player === state.turn && !state.selectedId;
          pieceHtml = `<span class="piece ${occupant.player === 0 ? 'red' : 'blue'}${isSelected ? ' is-selected' : ''}${canPulse ? ' hint-pulse' : ''}" data-piece="${occupant.id}" style="--h:${level}" aria-hidden="true">${ICON_WORKER}</span>`;
        }

        let hintHtml = '';
        if (move) {
          hintHtml = move.win
            ? `<span class="hint win-hint" style="--h:${level}" aria-hidden="true">${ICON_CROWN}</span>`
            : `<span class="hint move-hint" style="--h:${level}" aria-hidden="true"></span>`;
        } else if (build) {
          hintHtml = build.cap
            ? `<span class="hint build-hint cap-hint" style="--h:${level}" aria-hidden="true">${ICON_CAP}</span>`
            : `<span class="hint build-hint" style="--h:${level}" aria-hidden="true">${ICON_PLUS}</span>`;
        }

        const badge = level === 4 ? '穹' : (level > 0 ? ROMAN[level] : '');
        const badgeHtml = badge
          ? `<span class="lvl-badge${level === 4 ? ' capped' : ''}" aria-hidden="true">${badge}</span>`
          : '';

        const aria = escapeHtml(label);
        html += `<button type="button" class="${classes.join(' ')}" data-r="${r}" data-c="${c}" aria-label="${aria}" title="${aria}">${layersHtml}${domeHtml}${pieceHtml}${hintHtml}${badgeHtml}</button>`;
      }
    }

    boardEl.innerHTML = html;
    if (options.moveAnim) animateMove(options.moveAnim);
  }

  function animateMove(anim) {
    if (!anim || !anim.oldRect) return;
    try {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    } catch (_) { /* ignore */ }
    const el = boardEl.querySelector(`[data-piece="${anim.pieceId}"]`);
    if (!el) return;
    const newRect = el.getBoundingClientRect();
    const dx = anim.oldRect.left - newRect.left;
    const dy = anim.oldRect.top - newRect.top;
    if (!dx && !dy) return;
    el.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(1.04)` },
      { transform: 'translate(0, 0) scale(1)' }
    ], { duration: 330, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }

  function renderOnlineBar() {
    if (!isOnline) {
      onlineBarEl.hidden = true;
      return;
    }
    onlineBarEl.hidden = false;
    const info = onlineStatusInfo();
    onlineStatusEl.textContent = info.text;
    onlineDotEl.className = `online-dot${info.tone === 'ok' ? '' : ` ${info.tone}`}`;
    onlineCodeEl.textContent = online.code || '------';
    onlineCodeEl.hidden = false;
    if (onlineModeBadgeEl) {
      onlineModeBadgeEl.hidden = false;
      onlineModeBadgeEl.textContent = t(online.mode === 'blitz' ? 'mode.blitz.name' : 'mode.standard.name');
    }
    copyLinkBtn.hidden = false;
    leaveRoomBtn.textContent = '退出房间';
    leaveRoomBtn.disabled = false;
  }

  function renderOnlineActions() {
    if (!isOnline) {
      onlineActionsEl.hidden = true;
      return;
    }
    onlineActionsEl.hidden = false;
    const active = onlineActionsAvailable();
    const offer = online.drawOffer;
    const iOffered = offer === online.seat;
    const opponentOffered = offer === 1 - online.seat;

    offerDrawBtn.hidden = opponentOffered;
    offerDrawBtn.textContent = iOffered ? '已求和' : '求和';
    offerDrawBtn.disabled = !active || offer !== null || online.pending;
    resignBtn.disabled = !active || online.pending;
    drawOfferBox.hidden = !(opponentOffered && active);
    if (opponentOffered && active) {
      drawOfferTextEl.textContent = '对手请求和棋，是否接受？';
      acceptDrawBtn.disabled = online.pending;
      declineDrawBtn.disabled = online.pending;
      onlineDrawStatusEl.textContent = '对方求和';
    } else if (iOffered && active) {
      onlineDrawStatusEl.textContent = '已求和，等待回应';
    } else {
      onlineDrawStatusEl.textContent = '';
    }
  }

  function endGuide() {
    if (state.winner === null || state.winReason === 'draw') return '双方同意和棋，本局结束。';
    if (state.winReason === 'summit') return '棋子率先登上第三层，赢得对局。';
    if (state.winReason === 'surrender') {
      return `${PLAYERS[1 - state.winner].name}选择投降，${PLAYERS[state.winner].name}获胜。`;
    }
    if (state.winReason === 'timeout') {
      return `${PLAYERS[1 - state.winner].name}思考时间用完，${PLAYERS[state.winner].name}获胜。`;
    }
    return `${PLAYERS[1 - state.winner].name}两枚棋子都无路可走。`;
  }

  function renderTurn() {
    const isOver = state.phase === 'over';
    const isDraw = isOver && state.winner === null;
    const activePlayer = isOver ? (isDraw ? state.turn : state.winner) : state.turn;
    turnCardEl.dataset.player = activePlayer === 0 ? 'red' : 'blue';
    turnCardEl.classList.toggle('is-over', isOver);

    let step = 1;
    let eyebrow = '当前行动';
    let title = PLAYERS[state.turn].name;
    let guide = '点击一枚己方棋子。';

    if (state.phase === 'select' && state.selectedId) {
      step = 2;
      guide = '点击高亮格移动。最多上升一层；移动后必须还能建造。';
    } else if (state.phase === 'build') {
      step = 3;
      guide = '选择高亮格建造。在三层格上会加上穹顶封顶。';
    } else if (state.phase === 'select') {
      const movable = state.pieces.filter(piece => (
        piece.player === state.turn &&
        legalMovesFor(piece, state.board, state.pieces).length > 0
      ));
      if (movable.length === 1) {
        guide = `只有${pieceShort(movable[0], state.pieces)}还能行动，点击它继续对局。`;
      }
    }

    if (isOver) {
      eyebrow = '对局结束';
      title = isDraw ? '和棋' : `${PLAYERS[state.winner].name}获胜`;
      guide = endGuide();
    }

    if (isOnline) {
      const linked = online.connected && !online.resuming;
      const both = bothOnline();

      if (!linked) {
        eyebrow = '联机房间';
        title = online.connected ? '正在恢复连接' : '连接中断';
        guide = '正在重新连接房间，请稍候…';
        step = 0;
      } else if (!both) {
        eyebrow = '联机房间';
        if (!onlineStarted()) {
          title = '等待对手';
          guide = '把房间号和邀请链接发给好友，好友加入后自动开始。';
        } else {
          title = '等待对手重连';
          guide = '对手暂时离线；连接恢复后即可继续对局。';
        }
        step = 0;
      } else if (isOver) {
        const base = endGuide();
        if (online.rematch[online.seat]) guide = '已申请再来一局，等待对方确认…';
        else if (online.rematch[1 - online.seat]) guide = '对方想再来一局，接受后立刻重开。';
        else guide = `${base} 可点击「再来一局」。`;
      } else if (state.turn !== online.seat) {
        eyebrow = '等待对手';
        title = `${PLAYERS[state.turn].name}行动中`;
        if (state.phase === 'build') guide = `等待${PLAYERS[state.turn].name}建造…`;
        else if (state.selectedId) guide = `等待${PLAYERS[state.turn].name}移动…`;
        else guide = `等待${PLAYERS[state.turn].name}选子与移动…`;
      } else {
        eyebrow = '你的行动';
      }
    }

    turnEyebrowEl.textContent = eyebrow;
    turnNameTextEl.textContent = title;
    turnGuideEl.textContent = guide;

    const completedMoves = isOnline ? (state.moveCount || 0) : history.length;
    moveCountEl.textContent = isOver ? `共 ${completedMoves} 手` : `第 ${completedMoves + 1} 手`;

    stepsEl.querySelectorAll('li').forEach(item => {
      const number = Number(item.dataset.step);
      const active = step > 0 && !isOver && number === step;
      const done = step > 0 && (isOver || number < step);
      item.classList.toggle('active', active);
      item.classList.toggle('done', done);
      if (active) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
    });
  }

  function renderPlayers() {
    const isOver = state.phase === 'over';
    const isDraw = isOver && state.winner === null;
    const active = isOver ? (isDraw ? null : state.winner) : state.turn;
    const linked = isOnline && online.connected && !online.resuming;
    const both = isOnline && bothOnline();
    const started = isOnline && onlineStarted();
    const profiles = isOnline ? online.players : [null, null];

    playersEl.classList.toggle('is-online', isOnline);
    playerNameRed.textContent = profiles[0] ? profiles[0].name : '红方';
    playerNameBlue.textContent = profiles[1] ? profiles[1].name : '蓝方';
    playerNameRed.title = profiles[0] ? profiles[0].name : '';
    playerNameBlue.title = profiles[1] ? profiles[1].name : '';
    playerMetaRed.textContent = isOnline ? `红方 · ${online.seat === 0 ? '你' : '对手'}` : '先手';
    playerMetaBlue.textContent = isOnline ? `蓝方 · ${online.seat === 1 ? '你' : '对手'}` : '后手';

    playerRatingRed.hidden = !isOnline;
    playerRatingBlue.hidden = !isOnline;
    playerRatingRed.textContent = profiles[0] ? `${formatRating(profiles[0].rating, profiles[0].games)} 分` : '—';
    playerRatingBlue.textContent = profiles[1] ? `${formatRating(profiles[1].rating, profiles[1].games)} 分` : '—';
    playerRatingRed.title = 'Elo 评分';
    playerRatingBlue.title = 'Elo 评分';

    const cards = [
      { el: playerCardRed, stateEl: playerStateRed, player: 0 },
      { el: playerCardBlue, stateEl: playerStateBlue, player: 1 }
    ];
    cards.forEach(({ el, stateEl, player }) => {
      el.classList.toggle('is-active', active !== null && player === active);
      el.classList.toggle('is-winner', isOver && !isDraw && player === state.winner);
      el.classList.toggle('is-loser', isOver && !isDraw && player !== state.winner);

      let statusText;
      if (isOver) {
        statusText = isDraw ? '和棋' : (player === state.winner ? '获胜' : '落败');
      } else if (!isOnline) {
        statusText = player === state.turn ? '行动中' : '等待';
      } else if (online.seat === player && (!linked || !online.seats[player])) {
        statusText = '重连中';
      } else if (!online.seats[player]) {
        statusText = started ? '离线' : '未加入';
      } else if (!both) {
        statusText = started ? '等待' : '已就绪';
      } else {
        statusText = player === state.turn ? '行动中' : '等待';
      }
      stateEl.textContent = statusText;
    });
  }

  function renderLog() {
    logListEl.innerHTML = state.log.map(entry => (
      `<li class="log-item ${entry.tone}"><span class="log-dot" aria-hidden="true">${escapeHtml(entry.badge)}</span><span class="log-text">${escapeHtml(entry.text)}</span></li>`
    )).join('');
    const completedMoves = isOnline ? (state.moveCount || 0) : history.length;
    logCountEl.textContent = completedMoves > 0 ? `${completedMoves} 手` : '尚未落子';
    window.requestAnimationFrame(() => {
      logListEl.scrollTop = logListEl.scrollHeight;
    });
  }

  function renderControls() {
    undoBtn.hidden = isOnline;
    resetBtn.hidden = isOnline;
    const inBuild = !isOnline && state.phase === 'build';
    const canUndo = !isOnline && (state.phase === 'build' || history.length > 0);
    undoBtn.disabled = !canUndo;
    let label = '悔棋';
    let titleText = '悔棋：返回上一回合';
    if (inBuild) {
      label = '撤回';
      titleText = '撤回本次移动';
    }
    const labelEl = undoBtn.querySelector('.btn-label');
    if (labelEl) labelEl.textContent = label;
    undoBtn.title = titleText;
    undoBtn.setAttribute('aria-label', titleText);
    resetBtn.disabled = isOnline;
    resetBtn.title = isOnline ? '联机对局中请使用结算界面的再来一局' : '重新开局';
    resetBtn.setAttribute('aria-label', resetBtn.title);

    soundBtn.setAttribute('aria-pressed', String(soundOn));
    const soundTitle = soundOn ? '关闭音效' : '开启音效';
    soundBtn.title = soundTitle;
    soundBtn.setAttribute('aria-label', soundTitle);
  }

  function renderResult() {
    const isOver = state.phase === 'over';
    resultEl.hidden = !isOver;
    if (!isOver) return;
    const isDraw = state.winner === null;
    const seatDisplay = seat => {
      const profile = isOnline ? online.players[seat] : null;
      return profile ? `${profile.name}（${PLAYERS[seat].name}）` : PLAYERS[seat].name;
    };

    if (isDraw) {
      resultCardEl.dataset.player = 'draw';
      resultTitleEl.textContent = '和棋';
      resultTextEl.textContent = '双方同意和棋，本局记为平局。';
    } else {
      const winner = PLAYERS[state.winner];
      resultCardEl.dataset.player = winner.cls;
      resultTitleEl.textContent = `${winner.name}获胜`;
      if (state.winReason === 'summit') {
        resultTextEl.textContent = `${seatDisplay(state.winner)}的棋子率先登上第三层，赢得对局。`;
      } else if (state.winReason === 'surrender') {
        resultTextEl.textContent = `${seatDisplay(1 - state.winner)}选择投降，${seatDisplay(state.winner)}赢得对局。`;
      } else if (state.winReason === 'timeout') {
        resultTextEl.textContent = `${seatDisplay(1 - state.winner)}思考时间用完，${seatDisplay(state.winner)}赢得对局。`;
      } else {
        resultTextEl.textContent = `${seatDisplay(1 - state.winner)}两枚棋子都无路可走，${seatDisplay(state.winner)}赢得对局。`;
      }
    }

    if (isOnline && online.lastResult) {
      resultEloEl.hidden = false;
      resultEloEl.innerHTML = 'Elo 评分：' + online.lastResult.changes.map(change => {
        const delta = change.delta;
        const cls = delta > 0 ? 'elo-up' : (delta < 0 ? 'elo-down' : '');
        const deltaText = delta > 0 ? `+${delta}` : String(delta).replace('-', '−');
        const resultPlayer = online.players[change.seat];
        const shownRating = formatRating(change.rating, resultPlayer ? resultPlayer.games : 5);
        return `<span class="${cls}">${escapeHtml(change.name)} ${deltaText} → ${escapeHtml(shownRating)}</span>`;
      }).join(' · ');
    } else {
      resultEloEl.hidden = true;
      resultEloEl.textContent = '';
    }

    if (isOnline) {
      resultUndoBtn.hidden = true;
      resultUndoBtn.disabled = true;
      const both = bothOnline();
      const linked = online.connected && !online.resuming && both;
      let text = '再来一局';
      let disabled = false;
      if (online.pending) {
        text = '正在提交…';
        disabled = true;
      } else if (online.rematch[online.seat]) {
        text = '等待对方确认';
        disabled = true;
      } else if (!linked) {
        disabled = true;
      } else if (online.rematch[1 - online.seat]) {
        text = '接受再战';
      }
      resultAgainBtn.textContent = text;
      resultAgainBtn.disabled = disabled;
    } else {
      const timeoutOver = state.winReason === 'timeout';
      resultUndoBtn.hidden = timeoutOver;
      resultUndoBtn.disabled = timeoutOver;
      resultAgainBtn.textContent = '再来一局';
      resultAgainBtn.disabled = false;
    }
  }

  function render(options = {}) {
    const wasOver = state.phase === 'over' && resultShown;
    const active = document.activeElement;
    const focusedCell = active && active.classList && active.classList.contains('cell')
      ? { r: Number(active.dataset.r), c: Number(active.dataset.c) }
      : null;

    renderBoard(options);
    renderTurn();
    renderPlayers();
    renderLog();
    renderControls();
    renderOnlineBar();
    renderOnlineActions();
    renderClocks();
    renderResult();

    if (state.phase === 'over') {
      if (!wasOver || options.focusResult) {
        resultShown = true;
        window.requestAnimationFrame(() => {
          if (state.phase === 'over') resultAgainBtn.focus({ preventScroll: true });
        });
      }
    } else {
      resultShown = false;
      if (focusedCell) {
        const cell = boardEl.querySelector(`[data-r="${focusedCell.r}"][data-c="${focusedCell.c}"]`);
        if (cell) cell.focus({ preventScroll: true });
      }
    }
    if (!isOnline) saveLocalSave();
  }

  /* ── 本地操作 ───────────────────────────────────────── */
  function capturePieceRect(pieceId) {
    const el = boardEl.querySelector(`[data-piece="${pieceId}"]`);
    return el ? el.getBoundingClientRect() : null;
  }

  function currentMoveTargets() {
    if (state.phase !== 'select' || !state.selectedId) return [];
    const piece = pieceById(state.selectedId);
    if (!piece) return [];
    return legalMovesFor(piece, state.board, state.pieces);
  }

  function currentBuildOptions() {
    if (state.phase !== 'build' || !state.selectedId) return [];
    const piece = pieceById(state.selectedId);
    if (!piece) return [];
    return buildOptionsFor(piece.r, piece.c, state.pieces, state.board);
  }

  function invalidMoveMessage(piece, r, c) {
    if (!inBounds(r, c)) return '这里已经超出棋盘。';
    if (state.board[r][c] >= 4) return '封顶的格子不可再进入。';
    if (state.board[r][c] - state.board[piece.r][piece.c] > 1) return '一次最多只能向上移动一层，不可直接爬到这么高。';
    if (findPiece(r, c)) return '这一格已经有棋子了。';
    return '这一格不可走：移动后必须还至少有一格可以建造。';
  }

  function handleCellClick(r, c) {
    if (state.phase === 'over' || !inBounds(r, c)) return;

    if (!isOnline) {
      updateLocalClock(Date.now());
      if (state.phase !== 'over' && localClocks.remaining[state.turn] <= 0) {
        handleLocalClockTimeout();
        return;
      }
    }

    if (isOnline) {
      if (!online.connected) {
        showToast('连接已断开，正在重连…');
        return;
      }
      if (online.resuming) {
        showToast('正在恢复房间连接，请稍候…');
        return;
      }
      if (online.pending) return;
      if (!bothOnline()) {
        showToast(onlineStarted() ? '等待对手重新连接…' : '等待对手加入房间…');
        return;
      }
      if (state.turn !== online.seat) {
        showToast('等待对方行动。');
        return;
      }
    }

    const occupant = findPiece(r, c);
    if (state.phase === 'build') {
      const option = currentBuildOptions().find(item => item.r === r && item.c === c);
      if (option) {
        if (isOnline) onlineRequestBuild(option);
        else placeBuild(option);
      } else {
        showToast(occupant ? '这枚棋子正在等待建造，请先点击高亮格完成本回合。' : '请选择高亮格建造；只能建在刚移动棋子的上下左右。');
        sfx('invalid');
      }
      return;
    }

    if (occupant && occupant.player === state.turn) {
      if (state.selectedId === occupant.id) {
        state.selectedId = null;
        render();
        return;
      }
      if (legalMovesFor(occupant, state.board, state.pieces).length === 0) {
        showToast('这枚棋子当前无路可走，换另一枚试试。');
        sfx('invalid');
        return;
      }
      state.selectedId = occupant.id;
      sfx('select');
      render();
      return;
    }

    if (state.selectedId) {
      const piece = pieceById(state.selectedId);
      const target = currentMoveTargets().find(item => item.r === r && item.c === c);
      if (piece && target) {
        if (isOnline) onlineRequestMove(piece, target);
        else performMove(piece, target);
      } else {
        showToast(piece ? invalidMoveMessage(piece, r, c) : '请重新选择一枚棋子。');
        sfx('invalid');
      }
      return;
    }

    if (occupant && occupant.player !== state.turn) {
      showToast(`现在是${PLAYERS[state.turn].name}的回合，请选择己方棋子。`);
      sfx('invalid');
      return;
    }
    showToast('先选择一枚己方棋子，再点击高亮格移动。');
    sfx('invalid');
  }

  function performMove(piece, move) {
    if (!isOnline) updateLocalClock(Date.now());
    const oldRect = capturePieceRect(piece.id);
    const from = { r: piece.r, c: piece.c };
    preMove = makeSnapshot(state);
    piece.r = move.r;
    piece.c = move.c;

    if (move.win) {
      history.push(preMove);
      preMove = null;
      state.phase = 'over';
      state.selectedId = null;
      state.winner = state.turn;
      state.winReason = 'summit';
      state.log.push({
        tone: PLAYERS[state.turn].tone,
        badge: PLAYERS[state.turn].short,
        text: `${pieceShort(piece, state.pieces)} ${coordLabel(from.r, from.c)}→${coordLabel(move.r, move.c)}，登上第三层，赢得对局！`
      });
      sfx('win');
      render({ moveAnim: { pieceId: piece.id, oldRect }, focusResult: true });
      return;
    }

    state.phase = 'build';
    sfx('move');
    render({ moveAnim: { pieceId: piece.id, oldRect } });
  }

  function placeBuild(option) {
    if (!preMove) return;
    if (!isOnline) updateLocalClock(Date.now());
    const piece = pieceById(state.selectedId);
    if (!piece) return;

    const previousLevel = state.board[option.r][option.c];
    state.board[option.r][option.c] = previousLevel + 1;
    const newLevel = state.board[option.r][option.c];
    const fromLabel = coordLabel(piece.r, piece.c);
    const before = preMove.pieces.find(item => item.id === piece.id);
    const fromCoord = before ? coordLabel(before.r, before.c) : fromLabel;

    state.log.push({
      tone: PLAYERS[state.turn].tone,
      badge: PLAYERS[state.turn].short,
      text: `${pieceShort(piece, state.pieces)} ${fromCoord}→${fromLabel}，${newLevel === 4 ? '在 ' + coordLabel(option.r, option.c) + ' 封顶' : '在 ' + coordLabel(option.r, option.c) + ' 建至 ' + newLevel + ' 层'}。`
    });

    history.push(preMove);
    preMove = null;

    const nextPlayer = 1 - state.turn;
    const trapped = !hasAnyLegalMove(nextPlayer, state.board, state.pieces);
    const built = { r: option.r, c: option.c, newLevel };

    if (trapped) {
      state.phase = 'over';
      state.winner = state.turn;
      state.winReason = 'trapped';
      state.selectedId = null;
      state.log.push({
        tone: 'system',
        badge: '终',
        text: `${PLAYERS[nextPlayer].name}两枚棋子都无路可走，${PLAYERS[state.turn].name}获胜。`
      });
      sfx('win');
      render({ built, focusResult: true });
      return;
    }

    state.turn = nextPlayer;
    state.phase = 'select';
    state.selectedId = null;
    sfx(newLevel === 4 ? 'cap' : 'build');
    render({ built });
  }

  function undo() {
    if (isOnline) return;
    if (state.phase === 'over' && state.winReason === 'timeout') {
      showToast('思考时间已用完，请重新开始对局。');
      return;
    }
    updateLocalClock(Date.now());
    if (state.phase === 'build' && preMove) {
      const snap = preMove;
      applySnapshot(snap);
      sfx('undo');
      render();
      return;
    }
    if (history.length === 0) {
      showToast('还没有可以悔的棋。');
      return;
    }
    const wasOver = state.phase === 'over';
    const snap = history.pop();
    applySnapshot(snap);
    state.phase = 'select';
    state.winner = null;
    state.winReason = null;
    sfx('undo');
    render();
    if (wasOver) {
      window.requestAnimationFrame(() => {
        const selected = state.selectedId ? pieceById(state.selectedId) : null;
        if (selected) {
          const cell = boardEl.querySelector(`[data-r="${selected.r}"][data-c="${selected.c}"]`);
          if (cell) {
            cell.focus({ preventScroll: true });
            return;
          }
        }
        if (!undoBtn.disabled) undoBtn.focus({ preventScroll: true });
      });
    }
  }

  function resetGame() {
    state = makeInitialState();
    history = [];
    preMove = null;
    resultShown = false;
    resetLocalClock();
    render();
    window.requestAnimationFrame(() => {
      const first = boardEl.querySelector('[data-r="1"][data-c="1"]');
      if (first) first.focus({ preventScroll: true });
    });
  }

  function requestReset() {
    if (isOnline) return;
    const hasProgress = history.length > 0 || state.phase === 'build' || Boolean(state.selectedId);
    if (!hasProgress) {
      resetGame();
      return;
    }
    if (typeof resetDialog.showModal === 'function') resetDialog.showModal();
    else if (window.confirm('重新开始这一局？当前棋局将被清空。')) resetGame();
  }

  function openRules() {
    if (typeof rulesDialog.showModal === 'function') rulesDialog.showModal();
    else rulesDialog.setAttribute('open', '');
  }

  /* ── 事件与启动 ─────────────────────────────────────── */
  boardEl.addEventListener('click', event => {
    const cell = event.target.closest('.cell');
    if (!cell) return;
    handleCellClick(Number(cell.dataset.r), Number(cell.dataset.c));
  });

  undoBtn.addEventListener('click', undo);
  resultUndoBtn.addEventListener('click', undo);
  resetBtn.addEventListener('click', requestReset);
  resetCancelBtn.addEventListener('click', () => resetDialog.close());
  resetConfirmBtn.addEventListener('click', () => {
    resetDialog.close();
    resetGame();
  });
  rulesBtn.addEventListener('click', openRules);
  document.querySelectorAll('[data-open-rules]').forEach(button => {
    button.addEventListener('click', openRules);
  });

  soundBtn.addEventListener('click', () => {
    soundOn = !soundOn;
    try { window.localStorage.setItem('santorini-sound', soundOn ? 'on' : 'off'); } catch (_) { /* ignore */ }
    renderControls();
    if (soundOn) sfx('select');
    showToast(soundOn ? '音效已开启。' : '音效已关闭。');
  });

  copyLinkBtn.addEventListener('click', copyInviteLink);
  leaveRoomBtn.addEventListener('click', leaveRoom);
  offerDrawBtn.addEventListener('click', onlineOfferDraw);
  resignBtn.addEventListener('click', onlineResign);
  acceptDrawBtn.addEventListener('click', onlineAcceptDraw);
  declineDrawBtn.addEventListener('click', onlineDeclineDraw);

  resultAgainBtn.addEventListener('click', () => {
    if (isOnline) {
      onlineRequestRematch();
      return;
    }
    resetGame();
    sfx('select');
  });

  menuBtn.addEventListener('click', () => {
    if (isOnline) {
      const ok = window.confirm('返回主菜单会暂时断开连接，但房间和对局会保留。可以从联机大厅继续对局。');
      if (!ok) return;
    }
    window.location.href = 'menu.html';
  });

  initDialogClose();

  window.addEventListener('online', () => {
    if (isOnline && !online.connected && !online.leaving) {
      clearReconnectTimer();
      connectResume();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!isOnline) {
      if (document.hidden) {
        updateLocalClock(Date.now());
        saveLocalSave();
      }
      return;
    }
    if (!document.hidden && isOnline && !online.connected && !online.leaving) {
      clearReconnectTimer();
      connectResume();
    }
  });

  window.addEventListener('pagehide', () => {
    if (!isOnline) {
      updateLocalClock(Date.now());
      saveLocalSave();
    }
    online.leaving = true;
    clearReconnectTimer();
    clearResumeTimer();
    const ws = online.ws;
    online.ws = null;
    detachSocket(ws, 1000, 'pagehide');
  });

  if (isOnline) {
    setActiveRoom(online.code);
    render();
    connectResume();
  } else {
    onlineBarEl.hidden = true;
    loadLocalSave();
    localClocks.lastAt = Date.now();
    localTimeoutShown = false;
    render();
  }
  startClockTicker();
}
