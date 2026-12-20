import { requireAuth, apiRequest } from './api.js?v=14';
import { $, escapeHtml, initShell, showToast } from './ui.js?v=14';
import { t, format, getLanguage } from './i18n.js?v=14';
import { formatRating } from './ranks.js?v=14';

const searchInput = $('#adminSearchInput');
const refreshBtn = $('#adminRefreshBtn');
const errorEl = $('#adminError');
const loadingEl = $('#adminLoading');
const emptyEl = $('#adminEmpty');
const listEl = $('#adminUserList');

let users = [];
let loading = false;
let currentUserId = 0;

function formatDate(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value)) return '';
  const locale = getLanguage() === 'en' ? 'en-US' : 'zh-CN';
  return new Date(value * 1000).toLocaleString(locale, {
    year: 'numeric', month: '2-digit', day: '2-digit'
  });
}

function initialOf(name) {
  return String(name || '?').trim().slice(0, 1).toUpperCase() || '?';
}

function showError(message) {
  errorEl.textContent = message || '';
  errorEl.hidden = !message;
}

function renderUsers() {
  const term = searchInput.value.trim().toLowerCase();
  const filtered = term
    ? users.filter(user => String(user.username).toLowerCase().includes(term))
    : users;
  if (!filtered.length) {
    listEl.innerHTML = '';
    emptyEl.hidden = false;
    return;
  }
  emptyEl.hidden = true;
  listEl.innerHTML = filtered.map(user => {
    const isSelf = user.id === currentUserId;
    const disabled = isSelf ? ' disabled' : '';
    return `
      <article class="admin-user-row${isSelf ? ' is-self' : ''}${user.isBanned ? ' is-banned' : ''}">
        <span class="admin-user-avatar" aria-hidden="true">${escapeHtml(initialOf(user.username))}</span>
        <div class="admin-user-main">
          <div class="admin-user-name-row">
            <strong>${escapeHtml(user.username)}</strong>
            ${isSelf ? `<span class="discussion-op-tag">${escapeHtml(t('admin.you'))}</span>` : ''}
            ${user.isAdmin ? `<span class="admin-tag">${escapeHtml(t('admin.tag'))}</span>` : ''}
            ${user.isBanned ? `<span class="admin-banned-tag">${escapeHtml(t('admin.bannedTag'))}</span>` : ''}
          </div>
          <div class="admin-user-meta">${escapeHtml(format('admin.userMeta', {
            rating: formatRating(user.rating, user.games),
            games: user.games,
            date: formatDate(user.createdAt)
          }))}</div>
        </div>
        <div class="admin-user-actions">
          <button class="btn btn-ghost admin-action-btn${user.isBanned ? '' : ' is-ban'}" type="button" data-action="ban" data-id="${user.id}"${disabled}>${escapeHtml(t(user.isBanned ? 'admin.unban' : 'admin.ban'))}</button>
          <button class="btn btn-ghost admin-action-btn" type="button" data-action="admin" data-id="${user.id}"${disabled}>${escapeHtml(t(user.isAdmin ? 'admin.removeAdmin' : 'admin.makeAdmin'))}</button>
        </div>
      </article>`;
  }).join('');
}

async function loadUsers() {
  if (loading) return;
  loading = true;
  showError('');
  loadingEl.hidden = false;
  refreshBtn.disabled = true;
  try {
    const data = await apiRequest('/api/admin/users');
    users = Array.isArray(data.users) ? data.users : [];
    loadingEl.hidden = true;
    if (!users.length) {
      listEl.innerHTML = '';
      emptyEl.hidden = false;
      return;
    }
    renderUsers();
  } catch (error) {
    if (error.status === 403) {
      window.location.replace('menu.html');
      return;
    }
    loadingEl.hidden = true;
    listEl.innerHTML = '';
    emptyEl.hidden = true;
    showError(error.message || t('admin.loadError'));
  } finally {
    loading = false;
    refreshBtn.disabled = false;
  }
}

async function handleAction(button) {
  const action = button.dataset.action;
  const userId = Number(button.dataset.id);
  const target = users.find(user => user.id === userId);
  if (!target) return;
  if (action === 'ban') {
    const banned = !target.isBanned;
    if (!window.confirm(t(banned ? 'admin.confirmBan' : 'admin.confirmUnban'))) return;
    button.disabled = true;
    try {
      await apiRequest(`/api/admin/users/${userId}/ban`, { method: 'POST', body: { banned } });
      showToast(t('admin.updated'));
      await loadUsers();
    } catch (error) {
      if (error.status === 403) {
        window.location.replace('menu.html');
        return;
      }
      showError(error.message || t('admin.actionError'));
      button.disabled = false;
    }
    return;
  }
  if (action === 'admin') {
    const admin = !target.isAdmin;
    if (!window.confirm(t(admin ? 'admin.confirmMakeAdmin' : 'admin.confirmRemoveAdmin'))) return;
    button.disabled = true;
    try {
      await apiRequest(`/api/admin/users/${userId}/admin`, { method: 'POST', body: { admin } });
      showToast(t('admin.updated'));
      await loadUsers();
    } catch (error) {
      if (error.status === 403) {
        window.location.replace('menu.html');
        return;
      }
      showError(error.message || t('admin.actionError'));
      button.disabled = false;
    }
  }
}

(async () => {
  const account = await requireAuth();
  if (!account) return;
  if (!account.user || !account.user.isAdmin) {
    window.location.replace('menu.html');
    return;
  }
  currentUserId = Number(account.user.id) || 0;
  const adminApp = $('#adminApp');
  if (adminApp) adminApp.hidden = false;
  initShell();

  searchInput.addEventListener('input', renderUsers);
  refreshBtn.addEventListener('click', loadUsers);
  listEl.addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (button && !button.disabled) handleAction(button);
  });
  await loadUsers();
})();
