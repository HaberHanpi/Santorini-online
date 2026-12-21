import {
  requireAuth, refreshAccount, getAccount, clearAccountOnly, clearAccountStorage,
  loginUrl, logoutAccount, apiRequest, updateAccountUser
} from './api.js?v=18';
import { $, escapeHtml, initShell, initDialogClose, showToast, applyHeaderAccount } from './ui.js?v=18';
import { getActiveRoom, readRoomCredential } from './session.js?v=18';
import { applyRankBadge, formatRating, getPlayerRank, nextRank } from './ranks.js?v=18';
import { t, format, getLanguage } from './i18n.js?v=18';

function render() {
  const user = getAccount() && getAccount().user;
  if (!user) return;
  const initial = (Array.from(user.username.trim())[0] || '玩').toUpperCase();
  const avatarSpan = $('#profileAvatar');
  const avatarImg = $('#profileAvatarImg');
  if (avatarSpan && avatarImg) {
    if (user.avatarUrl) {
      avatarImg.src = user.avatarUrl;
      avatarImg.hidden = false;
      avatarSpan.hidden = true;
    } else {
      avatarImg.hidden = true;
      avatarImg.removeAttribute('src');
      avatarSpan.hidden = false;
      avatarSpan.textContent = initial;
    }
  }
  $('#profileName').textContent = user.username;
  const adminTag = $('#profileAdminTag');
  if (adminTag) {
    if (user.isAdmin) {
      adminTag.hidden = false;
      adminTag.textContent = t('admin.tag');
    } else {
      adminTag.remove();
    }
  }
  const adminLink = $('#profileAdminLink');
  if (adminLink) {
    if (user.isAdmin) adminLink.hidden = false;
    else adminLink.remove();
  }
  $('#profileRating').textContent = formatRating(user.rating, user.games);
  const rankBadge = $('#profileRankBadge');
  const rank = getPlayerRank(user.rating, user.games);
  applyRankBadge(rankBadge, user.rating, user.games);
  if (rankBadge && rank.key !== 'unrated') {
    const upcoming = nextRank(user.rating);
    rankBadge.title = `${rank.name}${upcoming ? ` · ${upcoming.name} at ${upcoming.min}` : ''}`;
  }
  $('#profileGames').textContent = String(user.games);
  $('#profileWins').textContent = String(user.wins);
  $('#profileLosses').textContent = String(user.losses);
  $('#profileWinRate').textContent = user.games > 0
    ? `${Math.round((user.wins / user.games) * 100)}%`
    : '—';

  const activeRoom = getActiveRoom();
  const roomBox = $('#profileRoomBox');
  if (activeRoom && readRoomCredential(activeRoom)) {
    roomBox.hidden = false;
    $('#profileRoomCode').textContent = activeRoom;
    $('#profileResumeLink').href = `game.html?room=${encodeURIComponent(activeRoom)}`;
  } else {
    roomBox.hidden = true;
  }
}

(async () => {
  const account = await requireAuth();
  if (!account) return;
  initShell();
  render();
  initDialogClose();

  const avatarInput = $('#avatarInput');
  const avatarUploadBtn = $('#avatarUploadLabel');
  const avatarHint = $('.avatar-upload-hint');
  let avatarUploadEnabled = false;
  async function loadAvatarConfig() {
    try {
      const config = await apiRequest('/api/config', { auth: false });
      avatarUploadEnabled = Boolean(config.avatarUploadEnabled);
    } catch (_) {
      avatarUploadEnabled = false;
    }
    if (avatarHint) avatarHint.textContent = t(avatarUploadEnabled ? 'avatar.hint' : 'avatar.disabled');
  }
  if (avatarUploadBtn && avatarInput) {
    avatarUploadBtn.addEventListener('click', () => {
      if (!avatarUploadEnabled) {
        showToast(t('avatar.disabled'));
        return;
      }
      avatarInput.click();
    });
  }
  if (avatarInput) {
    avatarInput.addEventListener('change', () => {
      if (!avatarUploadEnabled) {
        avatarInput.value = '';
        showToast(t('avatar.disabled'));
        return;
      }
      const file = avatarInput.files && avatarInput.files[0];
      if (!file) return;
      const allowedExtension = /\.(jpe?g|png|webp)$/i;
      const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
      if (!allowedExtension.test(file.name) || (file.type && !allowedTypes.includes(file.type))) {
        showToast(t('avatar.typeError'));
        avatarInput.value = '';
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        showToast(t('avatar.sizeError'));
        avatarInput.value = '';
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        avatarInput.disabled = true;
        try {
          const data = await apiRequest('/api/account/avatar', {
            method: 'POST',
            body: { filename: file.name, dataUrl: String(reader.result) }
          });
          if (data.user && updateAccountUser(data.user)) {
            applyHeaderAccount();
            render();
            showToast(t('avatar.updated'));
          }
        } catch (error) {
          showToast(error.message || t('avatar.error'));
        } finally {
          avatarInput.disabled = false;
          avatarInput.value = '';
        }
      };
      reader.onerror = () => {
        avatarInput.value = '';
        showToast(t('avatar.error'));
      };
      reader.readAsDataURL(file);
    });
  }

  loadAvatarConfig();

  const replayHistoryList = $('#replayHistoryList');
  const replayHistoryLoading = $('#replayHistoryLoading');
  const replayHistoryEmpty = $('#replayHistoryEmpty');
  const replayHistoryError = $('#replayHistoryError');
  const replayHistoryRefresh = $('#replayHistoryRefresh');
  let replayHistoryBusy = false;

  function formatReplayDate(seconds) {
    const value = Number(seconds);
    if (!Number.isFinite(value)) return '';
    const locale = getLanguage() === 'en' ? 'en-US' : 'zh-CN';
    return new Date(value * 1000).toLocaleString(locale, {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
    });
  }

  async function loadReplayHistory() {
    if (replayHistoryBusy) return;
    replayHistoryBusy = true;
    if (replayHistoryRefresh) replayHistoryRefresh.disabled = true;
    if (replayHistoryError) replayHistoryError.hidden = true;
    if (replayHistoryLoading) replayHistoryLoading.hidden = false;
    try {
      const data = await apiRequest('/api/games');
      const replays = Array.isArray(data.replays) ? data.replays : [];
      if (replayHistoryEmpty) replayHistoryEmpty.hidden = replays.length > 0;
      if (!replayHistoryList) return;
      replayHistoryList.innerHTML = replays.map(item => {
        const resultKey = item.result === 'win' ? 'win' : (item.result === 'loss' ? 'loss' : 'draw');
        const modeLabel = t(item.mode === 'blitz' ? 'mode.blitz.name' : 'mode.standard.name');
        return `
          <a class="replay-history-row" href="replay.html?game=${encodeURIComponent(item.id)}">
            <span class="replay-history-result is-${resultKey}">${escapeHtml(t(`replay.result.${resultKey}`))}</span>
            <span class="replay-history-main">
              <strong>${escapeHtml(format('profile.replayVs', { name: item.opponentName }))}</strong>
              <small>${escapeHtml(formatReplayDate(item.playedAt))} · ${escapeHtml(modeLabel)} · ${escapeHtml(format(Number(item.moveCount) === 1 ? 'replay.moveOne' : 'replay.moves', { count: item.moveCount }))}</small>
            </span>
            <span class="replay-history-rating">${Number(item.myRatingBefore)} → ${Number(item.myRatingAfter)}</span>
            <span class="replay-history-arrow" aria-hidden="true">→</span>
          </a>`;
      }).join('');
    } catch (error) {
      if (replayHistoryList) replayHistoryList.innerHTML = '';
      if (replayHistoryEmpty) replayHistoryEmpty.hidden = true;
      if (replayHistoryError) {
        replayHistoryError.textContent = error.message || t('profile.replaysError');
        replayHistoryError.hidden = false;
      }
    } finally {
      replayHistoryBusy = false;
      if (replayHistoryLoading) replayHistoryLoading.hidden = true;
      if (replayHistoryRefresh) replayHistoryRefresh.disabled = false;
    }
  }

  if (replayHistoryRefresh) replayHistoryRefresh.addEventListener('click', loadReplayHistory);
  loadReplayHistory();

  const deleteDialog = $('#deleteAccountDialog');
  const deletePassword = $('#deleteAccountPassword');
  const deleteError = $('#deleteAccountError');
  const deleteConfirmBtn = $('#deleteAccountConfirm');
  const deleteOpenBtn = $('#profileDeleteBtn');
  let deleteBusy = false;

  function showDeleteError(message) {
    deleteError.textContent = message || '';
    deleteError.hidden = !message;
  }

  function resetDeleteDialog() {
    deleteBusy = false;
    deletePassword.value = '';
    deletePassword.disabled = false;
    deleteConfirmBtn.disabled = false;
    deleteConfirmBtn.textContent = '确认注销';
    showDeleteError('');
  }

  async function confirmDeleteAccount() {
    if (deleteBusy) return;
    const password = deletePassword.value;
    if (!password) {
      showDeleteError('请输入当前密码。');
      deletePassword.focus();
      return;
    }
    deleteBusy = true;
    showDeleteError('');
    deletePassword.disabled = true;
    deleteConfirmBtn.disabled = true;
    deleteConfirmBtn.textContent = '正在注销…';
    try {
      await apiRequest('/api/account/delete', { method: 'POST', body: { password } });
      clearAccountStorage();
      window.location.replace('index.html?notice=' + encodeURIComponent('账号已注销。'));
    } catch (error) {
      if (error.status === 401) {
        clearAccountOnly();
        window.location.replace(loginUrl('profile.html', '登录状态已失效，请重新登录。'));
        return;
      }
      deleteBusy = false;
      deletePassword.disabled = false;
      deleteConfirmBtn.disabled = false;
      deleteConfirmBtn.textContent = '确认注销';
      deletePassword.focus();
      showDeleteError(error.message || '注销失败，请稍后重试。');
    }
  }

  deleteOpenBtn.addEventListener('click', () => {
    resetDeleteDialog();
    if (typeof deleteDialog.showModal === 'function') deleteDialog.showModal();
    else deleteDialog.setAttribute('open', '');
    window.requestAnimationFrame(() => deletePassword.focus({ preventScroll: true }));
  });
  deleteConfirmBtn.addEventListener('click', confirmDeleteAccount);
  deletePassword.addEventListener('input', () => {
    if (!deleteError.hidden) showDeleteError('');
  });
  deletePassword.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      confirmDeleteAccount();
    }
  });
  deleteDialog.addEventListener('close', resetDeleteDialog);

  try {
    await refreshAccount();
    render();
  } catch (error) {
    if (error.status === 401) {
      clearAccountOnly();
      window.location.replace(loginUrl('profile.html', '登录状态已失效，请重新登录。'));
      return;
    }
    showToast(error.message || '刷新资料失败，请稍后重试。');
  }

  $('#profileLogoutBtn').addEventListener('click', async () => {
    const button = $('#profileLogoutBtn');
    button.disabled = true;
    await logoutAccount();
  });
})();
