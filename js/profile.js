import {
  requireAuth, refreshAccount, getAccount, clearAccountOnly, loginUrl, logoutAccount
} from './api.js';
import { $, initShell, showToast } from './ui.js';
import { getActiveRoom, readRoomCredential } from './session.js';

function render() {
  const user = getAccount() && getAccount().user;
  if (!user) return;
  const initial = (Array.from(user.username.trim())[0] || '玩').toUpperCase();
  $('#profileAvatar').textContent = initial;
  $('#profileName').textContent = user.username;
  $('#profileRating').textContent = String(user.rating);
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
