import { t } from './i18n.js?v=12';

const TUTORIAL_HTML = `
<dialog class="modal tutorial-dialog" id="tutorialDialog" aria-labelledby="tutorialTitle">
  <div class="tutorial-hero">
    <div class="tutorial-hero-content">
      <p class="eyebrow">${t('eyebrow.tutorial')}</p>
      <h2 id="tutorialTitle">欢迎来到圣托里尼</h2>
      <p class="tutorial-sub">两枚工匠，五乘五棋盘。移动、建造，率先登上第三层。</p>
      <div class="tutorial-chips" aria-label="教程要点">
        <span>5 × 5 棋盘</span>
        <span>两枚工匠</span>
        <span>回合制对弈</span>
      </div>
    </div>
    <button class="icon-close tutorial-close" type="button" data-tutorial-close aria-label="关闭教程">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
    </button>
  </div>

  <div class="tutorial-body">
    <p class="tutorial-lead">每回合按顺序完成三步，先让任意一枚己方工匠登上第三层即可获胜。</p>

    <div class="tutorial-steps" aria-label="每回合三个步骤">
      <article class="tutorial-step">
        <span class="tutorial-step-num">1</span>
        <h3>选子</h3>
        <p>点击一枚己方工匠，每回合只能操作一枚。</p>
      </article>
      <article class="tutorial-step">
        <span class="tutorial-step-num">2</span>
        <h3>移动</h3>
        <p>移到周围八格的空位；向上最多升一层，向下不限；封顶格禁止进入。</p>
      </article>
      <article class="tutorial-step">
        <span class="tutorial-step-num">3</span>
        <h3>建造</h3>
        <p>在棋子上下左右选一个空格建一层；三层格可以加穹顶封顶。</p>
      </article>
    </div>

    <div class="tutorial-cards">
      <section class="tutorial-card tutorial-card--win">
        <h3>怎样获胜</h3>
        <p>任意一枚己方工匠走上第三层立即获胜；或者让对方轮到时两枚工匠都无路可走。</p>
      </section>
      <section class="tutorial-card">
        <h3>初始位置</h3>
        <p>棋盘为 5 × 5，初始全部为 0 层。红方在 B2、D4；蓝方在 D2、B4。</p>
      </section>
    </div>

    <p class="tutorial-elo">每局每人有 3 分钟思考时间，只有当前行动方的时钟会递减，超时判负。单机同屏不计分。联机对局按 Elo 计分：新账号 1200 分，K = 32，最低 100 分；未完成的对局不计分。</p>
    <p class="tutorial-more"><a href="https://zhuanlan.zhihu.com/p/665717462" target="_blank" rel="noopener noreferrer">详细内容前往知乎查看</a></p>
  </div>

  <div class="modal-foot tutorial-foot">
    <button class="btn btn-primary" id="tutorialStartBtn" type="button" data-tutorial-close>我知道了，开始游戏</button>
  </div>
</dialog>`;

function ensureTutorialDialog() {
  let dialog = document.getElementById('tutorialDialog');
  if (dialog) return dialog;
  document.body.insertAdjacentHTML('beforeend', TUTORIAL_HTML);
  dialog = document.getElementById('tutorialDialog');
  return dialog;
}

/**
 * 打开教程弹窗；返回 Promise，教程关闭（按钮、关闭图标、Esc 或点击背景）后 resolve。
 */
export function openTutorial() {
  const dialog = ensureTutorialDialog();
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
