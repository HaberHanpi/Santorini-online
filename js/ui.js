import { t } from './i18n.js?v=18';
import { getAccount } from './api.js?v=18';
import { consumeFlash } from './session.js?v=18';
import { initPresence } from './presence.js?v=18';
import { formatRating } from './ranks.js?v=18';

export const $ = (selector, root = document) => root.querySelector(selector);

export const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

let toastTimer = null;

export function showToast(message) {
  const el = $('#toast');
  if (!el) return;
  window.clearTimeout(toastTimer);
  el.textContent = message;
  el.classList.add('show');
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 2300);
}

export function applyHeaderAccount() {
  const account = getAccount();
  const user = account && account.user;
  const initial = user ? (Array.from(user.username.trim())[0] || '玩').toUpperCase() : '玩';
  document.querySelectorAll('[data-user-initial]').forEach(el => {
    if (user && user.avatarUrl) {
      el.textContent = '';
      let image = el.querySelector('img');
      if (!image) {
        image = document.createElement('img');
        image.className = 'user-chip-avatar-img';
        image.alt = '';
        el.appendChild(image);
      }
      image.src = user.avatarUrl;
    } else {
      el.textContent = initial;
    }
  });
  document.querySelectorAll('[data-user-name]').forEach(el => {
    el.textContent = user ? user.username : '未登录';
    if (user && user.isAdmin) {
      const tag = document.createElement('span');
      tag.className = 'admin-tag';
      tag.textContent = t('admin.tag');
      el.appendChild(tag);
    }
  });
  document.querySelectorAll('[data-user-rating]').forEach(el => {
    el.textContent = user ? `${formatRating(user.rating, user.games)} 分` : '';
  });
  document.querySelectorAll('[data-user-chip]').forEach(el => {
    if (!el.getAttribute('aria-label') || el.getAttribute('aria-label') === '查看我的账号') {
      el.setAttribute('aria-label', user ? `查看 ${user.username} 的个人资料` : '查看我的账号');
    }
  });
}

export function initFlashToast() {
  const message = consumeFlash();
  if (message) showToast(message);
}

export function initDialogClose() {
  document.querySelectorAll('[data-close]').forEach(button => {
    button.addEventListener('click', () => {
      const dialog = document.getElementById(button.dataset.close);
      if (dialog) dialog.close();
    });
  });
  document.querySelectorAll('dialog.modal').forEach(dialog => {
    dialog.addEventListener('click', event => {
      if (event.target === dialog) dialog.close();
    });
  });
}

export function initShell() {
  applyHeaderAccount();
  initFlashToast();
  initPresence();
}
