import { requireAuth } from './api.js';
import { $, initShell } from './ui.js';
import { getActiveRoom, readRoomCredential } from './session.js';

(async () => {
  const account = await requireAuth();
  if (!account) return;
  initShell();

  const activeRoom = getActiveRoom();
  if (activeRoom && readRoomCredential(activeRoom)) {
    const hint = $('#menuModeHint');
    if (hint) hint.textContent = `当前有进行中的联机房间 ${activeRoom}，可继续对局`;
  }
})();
