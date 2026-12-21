import { requireAuth } from './api.js?v=18';
import { $, initShell } from './ui.js?v=18';
import { getActiveRoom, readRoomCredential } from './session.js?v=18';
import { openTutorial } from './tutorial.js?v=18';

(async () => {
  const account = await requireAuth();
  if (!account) return;
  initShell();

  const adminEntry = $('#menuAdminEntry');
  if (adminEntry) {
    if (account.user && account.user.isAdmin) adminEntry.hidden = false;
    else adminEntry.remove();
  }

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
