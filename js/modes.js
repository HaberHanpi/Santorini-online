import { requireAuth } from './api.js?v=18';
import { $, initShell } from './ui.js?v=18';
import { getActiveRoom, readRoomCredential } from './session.js?v=18';

(async () => {
  const account = await requireAuth();
  if (!account) return;
  initShell();

  const activeRoom = getActiveRoom();
  if (activeRoom && readRoomCredential(activeRoom)) {
    const link = $('#onlineModeLink');
    link.href = `game.html?room=${encodeURIComponent(activeRoom)}`;
    $('#onlineModeTitle').textContent = '继续联机对局';
    $('#onlineModeDesc').textContent = `你有一个正在进行的联机房间 ${activeRoom}，点击回到棋局。`;
    $('#onlineModeBadge').textContent = '正在对局';
  }
})();
