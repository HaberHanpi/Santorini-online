import { EN_TEXT, EN_PATTERNS } from './i18n-dict.js?v=18';

const STORAGE_KEY = 'santorini-lang-v1';
const DEFAULT_LANG = 'zh-CN';
const HAS_CJK = /[\u3400-\u9fff]/;
const ATTR_NAMES = ['placeholder', 'title', 'aria-label'];
const SKIP_SELECTOR = '[data-no-i18n], #languageMenu, #onlineCode, #resumeRoomCode, [data-user-name], .user-chip-avatar, .user-chip-copy strong';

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
  },

  'title.discussions': { 'zh-CN': '圣托里尼 · 讨论区', en: 'Santorini · Discussions' },
  'title.discussion': { 'zh-CN': '圣托里尼 · 讨论', en: 'Santorini · Discussion' },
  'eyebrow.discussions': { 'zh-CN': '讨论区', en: 'DISCUSSION' },
  'leaderboard.you': { 'zh-CN': '（你）', en: ' (You)' },
  'leaderboard.record': { 'zh-CN': '{wins}胜 {losses}负', en: '{wins}W {losses}L' },
  'discussion.category.all': { 'zh-CN': '全部讨论', en: 'All Discussions' },
  'discussion.category.general': { 'zh-CN': '综合讨论', en: 'General Discussion' },
  'discussion.category.rules': { 'zh-CN': '规则答疑', en: 'Rules & Help' },
  'discussion.category.strategy': { 'zh-CN': '策略研究', en: 'Strategy' },
  'discussion.category.review': { 'zh-CN': '对局复盘', en: 'Game Reviews' },
  'discussion.category.feedback': { 'zh-CN': '站点反馈', en: 'Site Feedback' },
  'discussion.replies': { 'zh-CN': '回复', en: 'replies' },
  'discussion.replyOne': { 'zh-CN': '回复', en: 'reply' },
  'discussion.replyCount': { 'zh-CN': '{count} 条回复', en: '{count} replies' },
  'discussion.replyCountOne': { 'zh-CN': '{count} 条回复', en: '{count} reply' },
  'discussion.total': { 'zh-CN': '共 {count} 篇讨论', en: '{count} discussions' },
  'discussion.totalOne': { 'zh-CN': '共 {count} 篇讨论', en: '{count} discussion' },
  'discussion.pageInfo': { 'zh-CN': '第 {page} / {pages} 页', en: 'Page {page} of {pages}' },
  'discussion.loading': { 'zh-CN': '正在加载讨论…', en: 'Loading discussions…' },
  'discussion.loadError': { 'zh-CN': '讨论加载失败，请稍后重试。', en: 'Failed to load discussions. Please try again.' },
  'discussion.empty': { 'zh-CN': '这里还没有讨论，来发起第一篇吧。', en: 'No discussions yet. Start the first one!' },
  'discussion.invalidCategory': { 'zh-CN': '请选择正确的讨论分区。', en: 'Choose a valid board.' },
  'discussion.titleRule': { 'zh-CN': '标题长度需为 4–80 个字符。', en: 'Title must be 4–80 characters.' },
  'discussion.bodyRule': { 'zh-CN': '正文长度需为 10–5000 个字符。', en: 'Body must be 10–5000 characters.' },
  'discussion.replyRule': { 'zh-CN': '回复长度需为 2–2000 个字符。', en: 'Reply must be 2–2000 characters.' },
  'discussion.posting': { 'zh-CN': '发布中…', en: 'Posting…' },
  'discussion.post': { 'zh-CN': '发布讨论', en: 'Post Discussion' },
  'discussion.postSuccess': { 'zh-CN': '讨论已发布。', en: 'Discussion posted.' },
  'discussion.postError': { 'zh-CN': '发布失败，请稍后重试。', en: 'Failed to post. Please try again.' },
  'discussion.op': { 'zh-CN': '楼主', en: 'OP' },
  'discussion.replySubmit': { 'zh-CN': '发表回复', en: 'Post Reply' },
  'discussion.replying': { 'zh-CN': '回复中…', en: 'Posting…' },
  'discussion.replySuccess': { 'zh-CN': '回复已发布。', en: 'Reply posted.' },
  'discussion.replyError': { 'zh-CN': '回复失败，请稍后重试。', en: 'Failed to post the reply. Please try again.' },

  'title.admin': { 'zh-CN': '圣托里尼 · 管理后台', en: 'Santorini · Admin' },
  'eyebrow.admin': { 'zh-CN': '管理后台', en: 'ADMIN' },
  'admin.tag': { 'zh-CN': '管理员', en: 'Admin' },
  'admin.bannedTag': { 'zh-CN': '已封禁', en: 'Banned' },
  'admin.you': { 'zh-CN': '你', en: 'You' },
  'admin.ban': { 'zh-CN': '封禁', en: 'Ban' },
  'admin.unban': { 'zh-CN': '解封', en: 'Unban' },
  'admin.makeAdmin': { 'zh-CN': '设为管理员', en: 'Make Admin' },
  'admin.removeAdmin': { 'zh-CN': '取消管理员', en: 'Remove Admin' },
  'admin.deletePost': { 'zh-CN': '删除帖子', en: 'Delete Post' },
  'admin.confirmDeletePost': { 'zh-CN': '确定删除这篇讨论及其全部回复吗？', en: 'Delete this discussion and all replies?' },
  'admin.deletedPost': { 'zh-CN': '帖子已删除。', en: 'Discussion deleted.' },
  'admin.confirmBan': { 'zh-CN': '确定封禁该账号吗？', en: 'Ban this account?' },
  'admin.confirmUnban': { 'zh-CN': '确定解封该账号吗？', en: 'Unban this account?' },
  'admin.confirmMakeAdmin': { 'zh-CN': '确定将对方设为管理员吗？', en: 'Grant admin access to this account?' },
  'admin.confirmRemoveAdmin': { 'zh-CN': '确定取消对方的管理员权限吗？', en: 'Remove admin access from this account?' },
  'admin.actionError': { 'zh-CN': '操作失败，请稍后重试。', en: 'Action failed. Please try again.' },
  'admin.loadError': { 'zh-CN': '用户列表加载失败。', en: 'Failed to load users.' },
  'admin.loading': { 'zh-CN': '正在加载用户…', en: 'Loading users…' },
  'admin.empty': { 'zh-CN': '没有找到用户。', en: 'No users found.' },
  'admin.updated': { 'zh-CN': '操作已生效。', en: 'Action completed.' },
  'admin.userMeta': { 'zh-CN': '{rating} · 对局 {games} · 注册于 {date}', en: '{rating} · {games} games · Joined {date}' },
  'admin.online': { 'zh-CN': '在线', en: 'Online' },
  'admin.offline': { 'zh-CN': '离线', en: 'Offline' },

  'avatar.change': { 'zh-CN': '更换头像', en: 'Change Avatar' },
  'avatar.hint': { 'zh-CN': '支持 JPG、JPEG、PNG、WebP，最大 2 MB', en: 'JPG, JPEG, PNG or WebP, up to 2 MB' },
  'avatar.typeError': { 'zh-CN': '仅支持 JPG、JPEG、PNG、WebP 图片。', en: 'Only JPG, JPEG, PNG, and WebP images are supported.' },
  'avatar.sizeError': { 'zh-CN': '头像大小需在 2 MB 以内。', en: 'Avatar must be 2 MB or smaller.' },
  'avatar.updated': { 'zh-CN': '头像已更新。', en: 'Avatar updated.' },
  'avatar.disabled': { 'zh-CN': '头像上传暂时停用，请稍后再试。', en: 'Avatar upload is temporarily unavailable. Please try again later.' },
  'avatar.error': { 'zh-CN': '头像上传失败，请稍后重试。', en: 'Failed to upload avatar. Please try again.' },

  'eval.eyebrow': { 'zh-CN': '形势评估', en: 'EVALUATION' },
  'eval.title': { 'zh-CN': '实时胜率', en: 'Win Probability' },
  'eval.note': { 'zh-CN': '根据棋子高度、机动性、中心控制与登顶威胁实时估算。', en: 'Estimated live from worker heights, mobility, center control, and winning threats.' },
  'eval.unit': { 'zh-CN': '厘塔', en: 'cT' },
  'eval.red': { 'zh-CN': '红方 {percent}%', en: 'Red {percent}%' },
  'eval.blue': { 'zh-CN': '蓝方 {percent}%', en: 'Blue {percent}%' },
  'eval.redWins': { 'zh-CN': '红方必胜', en: 'Red wins' },
  'eval.blueWins': { 'zh-CN': '蓝方必胜', en: 'Blue wins' },
  'eval.draw': { 'zh-CN': '和棋', en: 'Draw' },

  'title.replay': { 'zh-CN': '圣托里尼 · 对局复盘', en: 'Santorini · Game Review' },
  'eyebrow.replay': { 'zh-CN': 'GAME REVIEW · 对局复盘', en: 'GAME REVIEW' },
  'replay.title': { 'zh-CN': '对局复盘', en: 'Game Review' },
  'replay.lead': { 'zh-CN': '逐步回放已完成的对局，并查看每一步的实时胜率评估。', en: 'Step through a completed game and see the win-probability evaluation at every step.' },
  'replay.back': { 'zh-CN': '← 返回个人资料', en: '← Back to Profile' },
  'replay.first': { 'zh-CN': '首步', en: 'First' },
  'replay.prev': { 'zh-CN': '上一步', en: 'Previous' },
  'replay.next': { 'zh-CN': '下一步', en: 'Next' },
  'replay.last': { 'zh-CN': '末步', en: 'Last' },
  'replay.step': { 'zh-CN': '第 {current} / {total} 步', en: 'Step {current} of {total}' },
  'replay.initial': { 'zh-CN': '初始局面', en: 'Starting position' },
  'replay.moved': { 'zh-CN': '{color} {from} → {to}', en: '{color} {from} → {to}' },
  'replay.built': { 'zh-CN': '{color} 在 {coord} 建至第{level}层', en: '{color} builds {coord} to level {level}' },
  'replay.capped': { 'zh-CN': '{color} 在 {coord} 封顶', en: '{color} caps {coord}' },
  'replay.ended': { 'zh-CN': '对局结束：{result}', en: 'Game over: {result}' },
  'replay.noChange': { 'zh-CN': '局面未变化', en: 'Position unchanged' },
  'replay.turn': { 'zh-CN': '{color}行动', en: '{color} to move' },
  'replay.building': { 'zh-CN': '{color}建造中', en: '{color} to build' },
  'replay.over': { 'zh-CN': '对局结束', en: 'Game over' },
  'replay.red': { 'zh-CN': '红方', en: 'Red' },
  'replay.blue': { 'zh-CN': '蓝方', en: 'Blue' },
  'replay.level': { 'zh-CN': '第 {level} 层', en: 'level {level}' },
  'replay.cappedCell': { 'zh-CN': '已封顶', en: 'capped' },
  'replay.you': { 'zh-CN': '你', en: 'You' },
  'replay.rating': { 'zh-CN': '等级分 {before} → {after}', en: 'Rating {before} → {after}' },
  'replay.moves': { 'zh-CN': '{count} 手', en: '{count} moves' },
  'replay.moveOne': { 'zh-CN': '{count} 手', en: '{count} move' },
  'replay.loadError': { 'zh-CN': '复盘加载失败，请稍后重试。', en: 'Failed to load the replay. Please try again.' },
  'replay.reason.summit': { 'zh-CN': '率先登上第三层', en: 'Reached the third level' },
  'replay.reason.trapped': { 'zh-CN': '对手两枚棋子均无路可走', en: 'Opponent has no legal moves' },
  'replay.reason.surrender': { 'zh-CN': '对手认输', en: 'Opponent resigned' },
  'replay.reason.timeout': { 'zh-CN': '对手思考时间耗尽', en: 'Opponent ran out of time' },
  'replay.reason.draw': { 'zh-CN': '双方同意和棋', en: 'Draw by agreement' },
  'replay.reason.unknown': { 'zh-CN': '未知原因', en: 'Unknown reason' },
  'replay.result.win': { 'zh-CN': '胜', en: 'Win' },
  'replay.result.loss': { 'zh-CN': '负', en: 'Loss' },
  'replay.result.draw': { 'zh-CN': '和', en: 'Draw' },
  'replay.captionLeft': { 'zh-CN': '先登三层者胜', en: 'Reach level three to win' },
  'replay.captionRight': { 'zh-CN': '无路可走者负', en: 'No legal move loses' },
  'profile.replaysEyebrow': { 'zh-CN': 'GAME REVIEW', en: 'GAME REVIEW' },
  'profile.replaysTitle': { 'zh-CN': '对局复盘', en: 'Game Reviews' },
  'profile.replaysLead': { 'zh-CN': '选择已完成的联机对局，逐步回放并查看每一步的实时胜率。', en: 'Pick a completed online game to replay step by step with win probabilities.' },
  'profile.replaysRefresh': { 'zh-CN': '刷新', en: 'Refresh' },
  'profile.replaysLoading': { 'zh-CN': '正在加载复盘列表…', en: 'Loading game reviews…' },
  'profile.replaysEmpty': { 'zh-CN': '暂无已完成的对局。完成一场联机对局后会出现在这里。', en: 'No completed online games yet. Completed games will appear here.' },
  'profile.replaysError': { 'zh-CN': '对局复盘列表加载失败。', en: 'Failed to load game reviews.' },
  'profile.replayVs': { 'zh-CN': '对手：{name}', en: 'vs {name}' }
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

function translateString(value) {
  if (currentLanguage !== 'en' || typeof value !== 'string' || !HAS_CJK.test(value)) return value;
  const leading = (value.match(/^\s*/) || [''])[0];
  const trailing = (value.match(/\s*$/) || [''])[0];
  const core = value.trim().replace(/\s+/g, ' ');
  if (!core) return value;
  let output = EN_TEXT[core];
  if (output === undefined) {
    output = core
      .replace(/（红方）/g, ' (Red)')
      .replace(/（蓝方）/g, ' (Blue)');
    for (const [pattern, replacement] of EN_PATTERNS) {
      if (pattern.test(output)) {
        output = output.replace(pattern, replacement);
        break;
      }
    }
    if (HAS_CJK.test(output)) {
      output = output
        .replace(/ 可点击「再来一局」。/g, ' Click Rematch to play again.')
        .replace(/选择投降，/g, ' resigned. ')
        .replace(/思考时间用完，/g, ' ran out of time. ')
        .replace(/两枚棋子都无路可走，/g, ' has no legal move. ')
        .replace(/赢得对局。/g, 'wins.')
        .replace(/可点击「再来一局」。/g, 'Click Rematch to play again.')
        .replace(/红方/g, 'Red')
        .replace(/蓝方/g, 'Blue');
    }
  }
  return output === core ? value : `${leading}${output}${trailing}`;
}

function translateTextNode(node) {
  if (!node || node.nodeType !== Node.TEXT_NODE) return;
  const parent = node.parentElement;
  if (parent && parent.closest(SKIP_SELECTOR)) return;
  const next = translateString(node.nodeValue);
  if (next !== node.nodeValue) node.nodeValue = next;
}

function translateAttributes(element) {
  if (!element || element.nodeType !== Node.ELEMENT_NODE || element.closest(SKIP_SELECTOR)) return;
  for (const name of ATTR_NAMES) {
    const value = element.getAttribute(name);
    if (!value) continue;
    const next = translateString(value);
    if (next !== value) element.setAttribute(name, next);
  }
}

function translateTree(root) {
  if (!root) return;
  if (root.nodeType === Node.TEXT_NODE) {
    translateTextNode(root);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  if (root.nodeType === Node.ELEMENT_NODE && root.closest(SKIP_SELECTOR)) return;
  if (root.nodeType === Node.ELEMENT_NODE) translateAttributes(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    translateTextNode(node);
    node = walker.nextNode();
  }
  if (root.nodeType === Node.ELEMENT_NODE) {
    root.querySelectorAll('*').forEach(translateAttributes);
  }
}

function enableDynamicTranslation() {
  if (currentLanguage !== 'en' || !document.body) return;
  translateTree(document.body);
  let busy = false;
  const observer = new MutationObserver(mutations => {
    if (busy) return;
    busy = true;
    observer.disconnect();
    try {
      for (const mutation of mutations) {
        if (mutation.type === 'childList') {
          mutation.addedNodes.forEach(translateTree);
        } else if (mutation.type === 'characterData') {
          translateTextNode(mutation.target);
        } else if (mutation.type === 'attributes') {
          translateAttributes(mutation.target);
        }
      }
    } finally {
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ATTR_NAMES
      });
      busy = false;
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTR_NAMES
  });
}

function buildLanguageSwitch() {
  const wrap = document.createElement('div');
  wrap.className = 'language-menu';
  wrap.id = 'languageMenu';
  wrap.setAttribute('data-no-i18n', 'true');
  wrap.innerHTML = `
    <button class="language-trigger" id="languageTrigger" type="button" aria-haspopup="listbox" aria-expanded="false">
      <svg class="language-globe" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9"></circle>
        <path d="M3 12h18M12 3c2.6 2.5 4 5.5 4 9s-1.4 6.5-4 9c-2.6-2.5-4-5.5-4-9s1.4-6.5 4-9Z"></path>
      </svg>
      <span class="language-current"></span>
      <svg class="language-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
    </button>
    <div class="language-options" id="languageOptions" role="listbox" hidden>
      <p class="language-options-title"></p>
      <button class="language-option" type="button" role="option" data-lang="zh-CN">
        <span class="language-option-code">中</span><span class="language-option-name">简体中文</span><span class="language-check" aria-hidden="true">✓</span>
      </button>
      <button class="language-option" type="button" role="option" data-lang="en">
        <span class="language-option-code">EN</span><span class="language-option-name">English</span><span class="language-check" aria-hidden="true">✓</span>
      </button>
    </div>`;
  const trigger = wrap.querySelector('.language-trigger');
  const current = wrap.querySelector('.language-current');
  const menu = wrap.querySelector('.language-options');
  const currentText = currentLanguage === 'en' ? 'English' : '简体中文';
  current.textContent = currentText;
  trigger.setAttribute('aria-label', `${t('language.label')} — ${currentText}`);
  wrap.querySelector('.language-options-title').textContent = t('language.label');
  const options = Array.from(wrap.querySelectorAll('.language-option'));

  const close = () => {
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
  };
  const open = () => {
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
  };
  options.forEach(option => {
    const selected = option.dataset.lang === currentLanguage;
    option.classList.toggle('is-selected', selected);
    option.setAttribute('aria-selected', String(selected));
    option.addEventListener('click', () => {
      const next = option.dataset.lang === 'en' ? 'en' : 'zh-CN';
      if (next === currentLanguage) {
        close();
        return;
      }
      try { window.localStorage.setItem(STORAGE_KEY, next); } catch (_) { /* ignore */ }
      window.location.reload();
    });
  });
  trigger.addEventListener('click', event => {
    event.stopPropagation();
    if (menu.hidden) open();
    else close();
  });
  document.addEventListener('click', event => {
    if (!wrap.contains(event.target)) close();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !menu.hidden) {
      close();
      trigger.focus();
    }
  });
  return wrap;
}

function injectLanguageSwitch() {
  if (document.querySelector('.language-menu')) return;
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
  switcher.classList.add('language-menu--fixed');
  document.body.appendChild(switcher);
}

document.documentElement.lang = currentLanguage === 'en' ? 'en' : 'zh-CN';
applyStaticTranslations();
injectLanguageSwitch();
enableDynamicTranslation();
