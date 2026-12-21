import { requireAuth, getAccount, apiRequest } from './api.js?v=18';
import { $, escapeHtml, initShell, showToast } from './ui.js?v=18';
import { getPlayerRank, formatRating } from './ranks.js?v=18';
import { t, format } from './i18n.js?v=18';

const listEl = $('#leaderboardList');
const emptyEl = $('#leaderboardEmpty');
const errorEl = $('#leaderboardError');
const refreshBtn = $('#leaderboardRefresh');

async function loadLeaderboard() {
  errorEl.hidden = true;
  errorEl.textContent = '';
  emptyEl.hidden = true;
  listEl.innerHTML = '<li class="leaderboard-empty">正在加载排行榜…</li>';
  refreshBtn.disabled = true;
  try {
    const data = await apiRequest('/api/leaderboard', { auth: false });
    const players = Array.isArray(data.players) ? data.players : [];
    const account = getAccount();
    if (!players.length) {
      listEl.innerHTML = '';
      emptyEl.hidden = false;
      return;
    }
    listEl.innerHTML = players.map(player => {
      const name = String(player.username || '');
      const isMe = Boolean(account && account.user && name.toLowerCase() === account.user.username.toLowerCase());
      const rank = Number(player.rank) || 0;
      const wins = Number(player.wins) || 0;
      const losses = Number(player.losses) || 0;
      const games = Number(player.games) || 0;
      const rating = Number(player.rating) || 0;
      const tier = getPlayerRank(rating, games);
      return `<li class="leaderboard-row${isMe ? ' is-me' : ''}${rank > 0 && rank <= 3 ? ' is-podium' : ''}">` +
        `<span class="leaderboard-rank">${rank || '—'}</span>` +
        `<span class="leaderboard-player">` +
          `<span class="leaderboard-name">${escapeHtml(name)}${isMe ? escapeHtml(t('leaderboard.you')) : ''}</span>` +
          `<span class="leaderboard-tags">` +
            `${player.isAdmin ? `<span class="admin-tag">${escapeHtml(t('admin.tag'))}</span>` : ''}` +
            `<span class="rank-badge rank-${tier.key}" style="--rank-color:${tier.color}" title="${escapeHtml(tier.name)}">${escapeHtml(tier.name)}</span>` +
          `</span>` +
        `</span>` +
        `<span class="leaderboard-rating">${escapeHtml(formatRating(rating, games))}</span>` +
        `<span class="leaderboard-record">${escapeHtml(format('leaderboard.record', { wins, losses }))}</span>` +
        `</li>`;
    }).join('');
  } catch (error) {
    listEl.innerHTML = '';
    errorEl.textContent = error.message || '排行榜加载失败，请重试。';
    errorEl.hidden = false;
    showToast(error.message || '排行榜加载失败，请重试。');
  } finally {
    refreshBtn.disabled = false;
  }
}

(async () => {
  const account = await requireAuth();
  if (!account) return;
  initShell();
  refreshBtn.addEventListener('click', loadLeaderboard);
  await loadLeaderboard();
})();
