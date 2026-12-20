import { requireAuth } from './api.js?v=5';
import { $, initShell } from './ui.js?v=5';
import { getActiveRoom, readRoomCredential } from './session.js?v=5';
import { openTutorial } from './tutorial.js?v=5';

(async () => {
  const account = await requireAuth();
  if (!account) return;
  initShell();

  const activeRoom = getActiveRoom();
  if (activeRoom && readRoomCredential(activeRoom)) {
    const hint = $('#menuModeHint');
    if (hint) hint.textContent = `当前有进行中的联机房间 ${activeRoom}，可继续对局`;
  }

  const tutorialBtn = $('#menuTutorialBtn');
  if (tutorialBtn) {
    tutorialBtn.addEventListener('click', () => {
      openTutorial();
    });
  }
})();
