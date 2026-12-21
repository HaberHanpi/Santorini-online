import { requireAuth, apiRequest } from './api.js?v=18';
import { $, escapeHtml, initShell, showToast } from './ui.js?v=18';
import { t, format, getLanguage } from './i18n.js?v=18';
import { evaluatePosition } from './eval.js?v=18';
import { SIZE, ROMAN, coordLabel } from './rules.js?v=18';

const ICON_WORKER = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7.2" r="3.6" fill="currentColor"/><path d="M5.2 21c.4-4.7 3-7.3 6.8-7.3s6.4 2.6 6.8 7.3H5.2Z" fill="currentColor"/></svg>';

const boardEl = $('#board');
const coordsXEl = $('#coordsX');
const coordsYEl = $('#coordsY');
const stepLabelEl = $('#replayStepLabel');
const turnLabelEl = $('#replayTurnLabel');
const actionEl = $('#replayAction');
const sliderEl = $('#replaySlider');
const firstBtn = $('#replayFirst');
const prevBtn = $('#replayPrev');
const nextBtn = $('#replayNext');
const lastBtn = $('#replayLast');
const infoEl = $('#replayInfo');
const evalScoreEl = $('#evalScore');
const evalBarBlueEl = $('#evalBarBlue');
const evalBarRedEl = $('#evalBarRed');
const evalBlueEl = $('#evalBlue');
const evalRedEl = $('#evalRed');

let replay = null;
let steps = [];
let stepIndex = 0;

function colorLabel(seat) {
  return t(seat === 0 ? 'replay.red' : 'replay.blue');
}

function resultLabel(winner) {
  if (winner === 0) return t('eval.redWins');
  if (winner === 1) return t('eval.blueWins');
  return t('eval.draw');
}

function reasonLabel(reason) {
  const allowed = ['summit', 'trapped', 'surrender', 'timeout', 'draw'];
  return t(allowed.includes(reason) ? `replay.reason.${reason}` : 'replay.reason.unknown');
}

function modeLabel(mode) {
  return t(mode === 'blitz' ? 'mode.blitz.name' : 'mode.standard.name');
}

function formatDate(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value)) return '';
  const locale = getLanguage() === 'en' ? 'en-US' : 'zh-CN';
  return new Date(value * 1000).toLocaleString(locale, {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  });
}

function initCoords() {
  if (coordsXEl) coordsXEl.innerHTML = Array.from({ length: SIZE }, (_, c) => `<span>${String.fromCharCode(65 + c)}</span>`).join('');
  if (coordsYEl) coordsYEl.innerHTML = Array.from({ length: SIZE }, (_, r) => `<span>${r + 1}</span>`).join('');
}

function renderBoard(snapshot) {
  if (!boardEl || !snapshot) return;
  const occupied = new Map((snapshot.pieces || []).map(piece => [`${piece.r},${piece.c}`, piece]));
  let html = '';
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const level = snapshot.board && Array.isArray(snapshot.board[r]) ? Number(snapshot.board[r][c]) || 0 : 0;
      const occupant = occupied.get(`${r},${c}`) || null;
      const classes = ['cell'];
      if (level === 4) classes.push('is-capped');
      if (occupant) classes.push(occupant.player === 0 ? 'has-red' : 'has-blue');

      let layersHtml = '';
      const floorCount = Math.min(level, 3);
      for (let i = 0; i < floorCount; i++) {
        layersHtml += `<span class="level" style="--k:${i + 1}" aria-hidden="true"></span>`;
      }
      const domeHtml = level === 4 ? '<span class="dome" style="--h:3" aria-hidden="true"></span>' : '';
      const pieceHtml = occupant
        ? `<span class="piece ${occupant.player === 0 ? 'red' : 'blue'}" style="--h:${level}" aria-hidden="true">${ICON_WORKER}</span>`
        : '';
      const badge = level === 4 ? '穹' : (level > 0 ? ROMAN[level] : '');
      const badgeHtml = badge
        ? `<span class="lvl-badge${level === 4 ? ' capped' : ''}" aria-hidden="true">${badge}</span>`
        : '';

      let label = coordLabel(r, c);
      if (occupant) label += ` · ${colorLabel(occupant.player)} · ${format('replay.level', { level })}`;
      else if (level === 4) label += ` · ${t('replay.cappedCell')}`;
      else label += ` · ${format('replay.level', { level })}`;

      html += `<div class="${classes.join(' ')}" role="img" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${layersHtml}${domeHtml}${pieceHtml}${badgeHtml}</div>`;
    }
  }
  boardEl.innerHTML = html;
}

function renderEvaluation(snapshot) {
  if (!evalScoreEl || !evalBarBlueEl || !evalBarRedEl) return;
  const evaluation = evaluatePosition(snapshot);
  const redPct = Math.round(evaluation.redWin * 100);
  const bluePct = 100 - redPct;
  evalBarRedEl.style.width = `${redPct}%`;
  evalBarBlueEl.style.width = `${bluePct}%`;
  if (evalRedEl) evalRedEl.textContent = format('eval.red', { percent: redPct });
  if (evalBlueEl) evalBlueEl.textContent = format('eval.blue', { percent: bluePct });
  evalScoreEl.classList.remove('is-red', 'is-blue');
  if (evaluation.terminal === 'red') {
    evalScoreEl.textContent = t('eval.redWins');
    evalScoreEl.classList.add('is-red');
  } else if (evaluation.terminal === 'blue') {
    evalScoreEl.textContent = t('eval.blueWins');
    evalScoreEl.classList.add('is-blue');
  } else if (evaluation.terminal === 'draw') {
    evalScoreEl.textContent = t('eval.draw');
  } else {
    const score = Number(evaluation.score) || 0;
    evalScoreEl.textContent = `${score > 0 ? '+' : ''}${score} ${t('eval.unit')}`;
    if (score > 8) evalScoreEl.classList.add('is-red');
    else if (score < -8) evalScoreEl.classList.add('is-blue');
  }
}

function findBoardChange(prev, curr) {
  if (!prev.board || !curr.board) return null;
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const before = prev.board[r] ? prev.board[r][c] : 0;
      const after = curr.board[r] ? curr.board[r][c] : 0;
      if (before !== after) return { r, c, before, after };
    }
  }
  return null;
}

function describeStep(prev, curr, index) {
  if (!prev || index === 0) return t('replay.initial');
  const beforeById = new Map((prev.pieces || []).map(piece => [piece.id, piece]));
  const moved = (curr.pieces || []).find(piece => {
    const before = beforeById.get(piece.id);
    return before && (before.r !== piece.r || before.c !== piece.c);
  });
  if (moved) {
    const before = beforeById.get(moved.id);
    return format('replay.moved', {
      color: colorLabel(prev.turn),
      from: coordLabel(before.r, before.c),
      to: coordLabel(moved.r, moved.c)
    });
  }
  const change = findBoardChange(prev, curr);
  if (change) {
    const color = colorLabel(prev.turn);
    const coord = coordLabel(change.r, change.c);
    if (change.after === 4) return format('replay.capped', { color, coord });
    return format('replay.built', { color, coord, level: change.after });
  }
  if (curr.phase === 'over') return format('replay.ended', { result: resultLabel(curr.winner) });
  return t('replay.noChange');
}

function renderStep() {
  const snapshot = steps[stepIndex];
  if (!snapshot) return;
  renderBoard(snapshot);
  renderEvaluation(snapshot);
  if (stepLabelEl) stepLabelEl.textContent = format('replay.step', { current: stepIndex + 1, total: steps.length });
  if (turnLabelEl) {
    if (snapshot.phase === 'over') turnLabelEl.textContent = t('replay.over');
    else if (snapshot.phase === 'build') turnLabelEl.textContent = format('replay.building', { color: colorLabel(snapshot.turn) });
    else turnLabelEl.textContent = format('replay.turn', { color: colorLabel(snapshot.turn) });
  }
  if (actionEl) actionEl.textContent = describeStep(steps[stepIndex - 1], snapshot, stepIndex);
  if (sliderEl) {
    sliderEl.max = String(Math.max(0, steps.length - 1));
    sliderEl.value = String(stepIndex);
  }
  if (firstBtn) firstBtn.disabled = stepIndex === 0;
  if (prevBtn) prevBtn.disabled = stepIndex === 0;
  if (nextBtn) nextBtn.disabled = stepIndex >= steps.length - 1;
  if (lastBtn) lastBtn.disabled = stepIndex >= steps.length - 1;
}

function setStep(index) {
  if (!steps.length) return;
  stepIndex = Math.min(steps.length - 1, Math.max(0, Number(index) || 0));
  renderStep();
}

function renderFinalInfo() {
  if (!infoEl || !replay || !steps.length) return;
  const finalSnapshot = steps[steps.length - 1];
  const winner = finalSnapshot.winner;
  const resultClass = winner === 0 ? 'red' : (winner === 1 ? 'blue' : 'draw');
  const playerLine = (player, seat) => `
    <div class="replay-player-line is-${seat === 0 ? 'red' : 'blue'}${player.isMe ? ' is-me' : ''}">
      <span class="replay-color-dot" aria-hidden="true"></span>
      <strong>${escapeHtml(player.name)}${player.isMe ? `<span class="discussion-op-tag">${escapeHtml(t('replay.you'))}</span>` : ''}</strong>
      <span class="replay-player-rating">${escapeHtml(format('replay.rating', {
        before: player.ratingBefore ?? '—',
        after: player.ratingAfter ?? '—'
      }))}</span>
      <span class="replay-player-seat">${escapeHtml(colorLabel(seat))}</span>
    </div>`;
  infoEl.innerHTML = `
    <div class="replay-info-head">
      <span class="replay-result-tag is-${resultClass}">${escapeHtml(resultLabel(winner))}</span>
      <span class="replay-mode-tag">${escapeHtml(modeLabel(replay.mode))}</span>
    </div>
    <p class="replay-reason">${escapeHtml(reasonLabel(finalSnapshot.winReason || replay.winReason))}</p>
    <div class="replay-players">${playerLine(replay.red, 0)}${playerLine(replay.blue, 1)}</div>
    <p class="replay-meta">${escapeHtml(formatDate(replay.playedAt))} · ${escapeHtml(format(Number(replay.moveCount) === 1 ? 'replay.moveOne' : 'replay.moves', { count: replay.moveCount }))}</p>`;
}

(async () => {
  const account = await requireAuth();
  if (!account) return;
  initShell();
  initCoords();

  const replayId = Number(new URLSearchParams(window.location.search).get('game'));
  if (!Number.isInteger(replayId) || replayId <= 0) {
    showToast(t('replay.loadError'));
    window.location.replace('profile.html');
    return;
  }

  try {
    const data = await apiRequest(`/api/games/${replayId}`);
    replay = data.game;
    steps = Array.isArray(replay && replay.steps) ? replay.steps : [];
    if (!steps.length) {
      showToast(t('replay.loadError'));
      return;
    }
    renderFinalInfo();
    setStep(0);

    if (sliderEl) {
      sliderEl.addEventListener('input', () => setStep(Number(sliderEl.value)));
    }
    if (firstBtn) firstBtn.addEventListener('click', () => setStep(0));
    if (prevBtn) prevBtn.addEventListener('click', () => setStep(stepIndex - 1));
    if (nextBtn) nextBtn.addEventListener('click', () => setStep(stepIndex + 1));
    if (lastBtn) lastBtn.addEventListener('click', () => setStep(steps.length - 1));
    document.addEventListener('keydown', event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      event.preventDefault();
      setStep(stepIndex + (event.key === 'ArrowRight' ? 1 : -1));
    });
  } catch (error) {
    showToast(error.message || t('replay.loadError'));
    if (infoEl) infoEl.innerHTML = '';
  }
})();
