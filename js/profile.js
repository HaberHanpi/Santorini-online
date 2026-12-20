import {
  requireAuth, refreshAccount, getAccount, clearAccountOnly, clearAccountStorage,
  loginUrl, logoutAccount, apiRequest
} from './api.js?v=14';
import { $, initShell, initDialogClose, showToast } from './ui.js?v=14';
import { getActiveRoom, readRoomCredential } from './session.js?v=14';
import { applyRankBadge, formatRating, getPlayerRank, nextRank } from './ranks.js?v=14';
import { t } from './i18n.js?v=14';

function render() {
  const user = getAccount() && getAccount().user;
  if (!user) return;
  const initial = (Array.from(user.username.trim())[0] || '玩').toUpperCase();
  $('#profileAvatar').textContent = initial;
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
