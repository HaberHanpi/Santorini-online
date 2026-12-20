/**
 * 新用户教程弹窗。返回一个 Promise，弹窗关闭（按钮、关闭图标、Esc 或点击背景）后 resolve。
 */
export function openTutorial() {
  const dialog = document.getElementById('tutorialDialog');
  if (!dialog || typeof dialog.showModal !== 'function' || dialog.open) {
    return Promise.resolve();
  }

  return new Promise(resolve => {
    let finished = false;
    const closeButtons = Array.from(dialog.querySelectorAll('[data-tutorial-close]'));

    const cleanup = () => {
      dialog.removeEventListener('close', onClose);
      dialog.removeEventListener('click', onBackdrop);
      closeButtons.forEach(button => button.removeEventListener('click', onCloseButton));
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      cleanup();
      resolve();
    };
    const onClose = () => finish();
    const onBackdrop = event => {
      if (event.target === dialog) dialog.close();
    };
    const onCloseButton = () => {
      if (dialog.open) dialog.close();
      else finish();
    };

    dialog.addEventListener('close', onClose);
    dialog.addEventListener('click', onBackdrop);
    closeButtons.forEach(button => button.addEventListener('click', onCloseButton));
    dialog.showModal();
    const startButton = dialog.querySelector('#tutorialStartBtn');
    if (startButton) {
      window.requestAnimationFrame(() => {
        try { startButton.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
      });
    }
  });
}
