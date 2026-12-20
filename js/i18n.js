const STORAGE_KEY = 'santorini-lang-v1';
const DEFAULT_LANG = 'zh-CN';

const TRANSLATIONS = {
  'title.index': { 'zh-CN': '圣托里尼 · 登录', en: 'Santorini · Sign In' },
  'title.menu': { 'zh-CN': '圣托里尼 · 主菜单', en: 'Santorini · Main Menu' },
  'title.profile': { 'zh-CN': '圣托里尼 · 我的', en: 'Santorini · Profile' },
  'title.modes': { 'zh-CN': '圣托里尼 · 选择模式', en: 'Santorini · Choose Mode' },
  'title.online': { 'zh-CN': '圣托里尼 · 联机大厅', en: 'Santorini · Online Lobby' },
  'title.leaderboard': { 'zh-CN': '圣托里尼 · 排行榜', en: 'Santorini · Leaderboard' },
  'title.game': { 'zh-CN': '圣托里尼 · 对局', en: 'Santorini · Match' },

  'brand.name': { 'zh-CN': '圣托里尼', en: 'Santorini' },
  'brand.kicker': { 'zh-CN': '双人对弈', en: 'AEGEAN DUEL' },
  'brand.kicker.board': { 'zh-CN': '五路棋盘', en: 'AEGEAN DUEL' },
  'brand.sub': { 'zh-CN': '五路棋盘 · 建塔登顶', en: '5×5 Board · Build & Climb' },
  'landing.kicker': { 'zh-CN': '建造 · 登顶 · 取胜', en: 'BUILD · CLIMB · WIN' },

  'eyebrow.account': { 'zh-CN': '玩家账号', en: 'ACCOUNT' },
  'eyebrow.menu': { 'zh-CN': '游戏菜单', en: 'MAIN MENU' },
  'eyebrow.modes': { 'zh-CN': '模式', en: 'GAME MODES' },
  'eyebrow.lobby': { 'zh-CN': '异地联机', en: 'ONLINE LOBBY' },
  'eyebrow.profile': { 'zh-CN': '个人资料', en: 'PLAYER PROFILE' },
  'eyebrow.leaderboard': { 'zh-CN': '天梯排行', en: 'ELO LADDER' },
  'eyebrow.delete': { 'zh-CN': '危险操作', en: 'DELETE ACCOUNT' },
  'eyebrow.rules': { 'zh-CN': '五路变体', en: 'HOW TO PLAY' },
  'eyebrow.tutorial': { 'zh-CN': '新手教程', en: 'NEW PLAYER GUIDE' },
  'eyebrow.quickMatch': { 'zh-CN': '快速匹配', en: 'QUICK MATCH' },
  'eyebrow.joinRoom': { 'zh-CN': '加入房间', en: 'JOIN A ROOM' },
  'eyebrow.createRoom': { 'zh-CN': '创建房间', en: 'CREATE ROOM' },
  'eyebrow.gameMode': { 'zh-CN': '对局模式', en: 'GAME MODE' },

  'language.label': { 'zh-CN': '语言', en: 'Language' },
  'mode.standard.name': { 'zh-CN': '常规战', en: 'Standard' },
  'mode.blitz.name': { 'zh-CN': '闪电战', en: 'Blitz' },
  'mode.standard.desc': { 'zh-CN': '每人 3 分钟思考时间', en: '3 minutes per player' },
  'mode.blitz.desc': { 'zh-CN': '每人 1 分钟思考时间', en: '1 minute per player' },
  'queue.status': {
    'zh-CN': '{mode} · 已等待 {time} · 等待 {count} 人',
    en: '{mode} · Waiting {time} · {count} in queue'
  }
};

function readLanguage() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'en' ? 'en' : DEFAULT_LANG;
  } catch (_) {
    return DEFAULT_LANG;
  }
}

const currentLanguage = readLanguage();

export function getLanguage() {
  return currentLanguage;
}

export function t(key) {
  const entry = TRANSLATIONS[key];
  if (!entry) return key;
  return entry[currentLanguage] || entry[DEFAULT_LANG] || key;
}

export function format(key, values = {}) {
  return t(key).replace(/\{(\w+)\}/g, (match, name) => (
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
  ));
}

function applyStaticTranslations() {
  document.querySelectorAll('[data-i18n]').forEach(element => {
    const key = element.getAttribute('data-i18n');
    if (!key) return;
    const text = t(key);
    if (text) element.textContent = text;
  });
}

function buildLanguageSwitch() {
  const wrap = document.createElement('label');
  wrap.className = 'language-switch';
  wrap.setAttribute('data-no-i18n', 'true');
  wrap.title = t('language.label');
  wrap.innerHTML = `
    <svg class="language-switch-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9"></circle>
      <path d="M3 12h18M12 3c2.6 2.5 4 5.5 4 9s-1.4 6.5-4 9c-2.6-2.5-4-5.5-4-9s1.4-6.5 4-9Z"></path>
    </svg>
    <span class="language-switch-label"></span>
    <select id="languageSelect" aria-label="Language / 语言"></select>`;
  const label = wrap.querySelector('.language-switch-label');
  label.textContent = t('language.label');
  const select = wrap.querySelector('select');
  const options = [
    ['zh-CN', '简体中文'],
    ['en', 'English']
  ];
  options.forEach(([value, text]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    select.appendChild(option);
  });
  select.value = currentLanguage;
  select.addEventListener('change', () => {
    try { window.localStorage.setItem(STORAGE_KEY, select.value === 'en' ? 'en' : 'zh-CN'); } catch (_) { /* ignore */ }
    window.location.reload();
  });
  return wrap;
}

function injectLanguageSwitch() {
  if (document.querySelector('.language-switch')) return;
  const switcher = buildLanguageSwitch();
  const headActions = document.querySelector('.topbar .head-actions');
  if (headActions) {
    headActions.prepend(switcher);
    return;
  }
  const userChip = document.querySelector('.topbar .user-chip');
  if (userChip && userChip.parentElement) {
    const topbar = userChip.closest('.topbar') || userChip.parentElement;
    let rightCluster = topbar.querySelector('.topbar-right');
    if (!rightCluster) {
      rightCluster = document.createElement('div');
      rightCluster.className = 'topbar-right';
      topbar.appendChild(rightCluster);
    }
    rightCluster.appendChild(switcher);
    rightCluster.appendChild(userChip);
    return;
  }
  switcher.classList.add('language-switch--fixed');
  document.body.appendChild(switcher);
}

document.documentElement.lang = currentLanguage === 'en' ? 'en' : 'zh-CN';
applyStaticTranslations();
injectLanguageSwitch();
