import { requireAuth, apiRequest } from './api.js?v=18';
import { $, escapeHtml, initShell, showToast } from './ui.js?v=18';
import { t, format, getLanguage } from './i18n.js?v=18';

const CATEGORIES = ['general', 'rules', 'strategy', 'review', 'feedback'];
const listEl = $('#discussionList');
const emptyEl = $('#discussionEmpty');
const loadingEl = $('#discussionLoading');
const errorEl = $('#discussionError');
const totalEl = $('#discussionTotal');
const paginationEl = $('#discussionPagination');
const prevPageBtn = $('#prevPageBtn');
const nextPageBtn = $('#nextPageBtn');
const pageInfoEl = $('#discussionPageInfo');
const navEl = $('#discussionNav');
const newDiscussionBtn = $('#newDiscussionBtn');
const dialog = $('#newDiscussionDialog');
const form = $('#newDiscussionForm');
const categorySelect = $('#newDiscussionCategory');
const titleInput = $('#newDiscussionTitleInput');
const bodyInput = $('#newDiscussionBody');
const formError = $('#newDiscussionError');
const submitBtn = $('#newDiscussionSubmitBtn');

let category = 'all';
let sort = 'active';
let page = 1;
let totalPages = 1;
let loading = false;
let isAdminUser = false;

function categoryLabel(value) {
  return t(`discussion.category.${value}`);
}

function formatDate(seconds) {
  if (!Number.isFinite(Number(seconds))) return '';
  const locale = getLanguage() === 'en' ? 'en-US' : 'zh-CN';
  return new Date(Number(seconds) * 1000).toLocaleString(locale, {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  });
}

function initialOf(name) {
  const raw = String(name || '?').trim();
  if (raw === '已注销用户') return getLanguage() === 'en' ? 'D' : '已';
  return raw.slice(0, 1).toUpperCase() || '?';
}

function showListError(message) {
  errorEl.textContent = message || '';
  errorEl.hidden = !message;
}

function renderList(data) {
  const items = Array.isArray(data.discussions) ? data.discussions : [];
  const total = Number(data.total) || 0;
  totalEl.textContent = format(total === 1 ? 'discussion.totalOne' : 'discussion.total', { count: total });
  if (!items.length) {
    listEl.innerHTML = '';
    emptyEl.hidden = false;
    paginationEl.hidden = true;
    return;
  }
  emptyEl.hidden = true;
  listEl.innerHTML = items.map(item => `
    <article class="discussion-row">
      <a class="discussion-row-main" href="discussion.html?id=${encodeURIComponent(item.id)}">
        <div class="discussion-row-top">
          <span class="discussion-category" data-category="${escapeHtml(item.category)}">${escapeHtml(categoryLabel(item.category))}</span>
          <h3 class="discussion-row-title">${escapeHtml(item.title)}</h3>
        </div>
        <p class="discussion-row-excerpt">${escapeHtml(item.excerpt || '')}</p>
        <div class="discussion-meta">
          <span class="discussion-mini-avatar" aria-hidden="true">${escapeHtml(initialOf(item.authorName))}</span>
          <span>${escapeHtml(item.authorName)}</span>
          ${item.authorIsAdmin ? `<span class="admin-tag">${escapeHtml(t('admin.tag'))}</span>` : ''}
          <span>·</span>
          <span>${escapeHtml(formatDate(item.lastActivityAt))}</span>
        </div>
      </a>
      <div class="discussion-row-side">
        <div class="discussion-replies">
          <strong>${Number(item.replyCount) || 0}</strong>
          <span>${escapeHtml(t(Number(item.replyCount) === 1 ? 'discussion.replyOne' : 'discussion.replies'))}</span>
        </div>
        ${isAdminUser ? `<button class="discussion-admin-delete" type="button" data-delete-id="${encodeURIComponent(item.id)}">${escapeHtml(t('admin.deletePost'))}</button>` : ''}
      </div>
    </article>
  `).join('');
  totalPages = Math.max(1, Number(data.totalPages) || 1);
  page = Math.max(1, Math.min(totalPages, Number(data.page) || 1));
  paginationEl.hidden = totalPages <= 1;
  pageInfoEl.textContent = format('discussion.pageInfo', { page, pages: totalPages });
  prevPageBtn.disabled = page <= 1;
  nextPageBtn.disabled = page >= totalPages;
}

async function loadDiscussions() {
  if (loading) return;
  loading = true;
  showListError('');
  loadingEl.hidden = false;
  emptyEl.hidden = true;
  try {
    const params = new URLSearchParams({ category, sort, page: String(page) });
    const data = await apiRequest(`/api/discussions?${params.toString()}`);
    renderList(data);
  } catch (error) {
    listEl.innerHTML = '';
    emptyEl.hidden = true;
    paginationEl.hidden = true;
    showListError(error.message || t('discussion.loadError'));
  } finally {
    loading = false;
    loadingEl.hidden = true;
  }
}

function setCategory(nextCategory) {
  if (!['all', ...CATEGORIES].includes(nextCategory)) return;
  category = nextCategory;
  page = 1;
  navEl.querySelectorAll('[data-category]').forEach(button => {
    button.classList.toggle('is-active', button.dataset.category === category);
  });
  loadDiscussions();
}

function setSort(nextSort) {
  sort = nextSort === 'new' ? 'new' : 'active';
  page = 1;
  document.querySelectorAll('.discussion-sort-btn').forEach(button => {
    button.classList.toggle('is-active', button.dataset.sort === sort);
  });
  loadDiscussions();
}

function openDialog() {
  formError.hidden = true;
  formError.textContent = '';
  if (categorySelect && category !== 'all') categorySelect.value = category;
  if (dialog && typeof dialog.showModal === 'function') dialog.showModal();
  if (titleInput) titleInput.focus();
}

function closeDialog() {
  if (dialog && dialog.open) dialog.close();
}

function showFormError(message) {
  formError.textContent = message || '';
  formError.hidden = !message;
}

async function submitDiscussion(event) {
  event.preventDefault();
  showFormError('');
  const categoryValue = categorySelect ? categorySelect.value : 'general';
  const title = titleInput ? titleInput.value.trim() : '';
  const body = bodyInput ? bodyInput.value.trim() : '';
  if (!CATEGORIES.includes(categoryValue)) {
    showFormError(t('discussion.invalidCategory'));
    return;
  }
  if (title.length < 4 || title.length > 80) {
    showFormError(t('discussion.titleRule'));
    return;
  }
  if (body.length < 10 || body.length > 5000) {
    showFormError(t('discussion.bodyRule'));
    return;
  }
  submitBtn.disabled = true;
  submitBtn.textContent = t('discussion.posting');
  try {
    const data = await apiRequest('/api/discussions', {
      method: 'POST',
      body: { category: categoryValue, title, body }
    });
    closeDialog();
    showToast(t('discussion.postSuccess'));
    window.location.href = `discussion.html?id=${encodeURIComponent(data.id)}`;
  } catch (error) {
    showFormError(error.message || t('discussion.postError'));
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = t('discussion.post');
  }
}

(async () => {
  const account = await requireAuth();
  if (!account) return;
  isAdminUser = Boolean(account.user && account.user.isAdmin);
  initShell();

  listEl.addEventListener('click', async event => {
    const deleteBtn = event.target.closest('[data-delete-id]');
    if (!deleteBtn || !isAdminUser) return;
    event.preventDefault();
    event.stopPropagation();
    if (!window.confirm(t('admin.confirmDeletePost'))) return;
    deleteBtn.disabled = true;
    try {
      await apiRequest(`/api/discussions/${encodeURIComponent(deleteBtn.dataset.deleteId)}`, { method: 'DELETE' });
      showToast(t('admin.deletedPost'));
      await loadDiscussions();
    } catch (error) {
      showListError(error.message || t('admin.actionError'));
      deleteBtn.disabled = false;
    }
  });

  navEl.addEventListener('click', event => {
    const button = event.target.closest('button[data-category]');
    if (button) setCategory(button.dataset.category);
  });
  document.querySelectorAll('.discussion-sort-btn').forEach(button => {
    button.addEventListener('click', () => setSort(button.dataset.sort));
  });
  prevPageBtn.addEventListener('click', () => {
    if (page > 1) { page -= 1; loadDiscussions(); }
  });
  nextPageBtn.addEventListener('click', () => {
    if (page < totalPages) { page += 1; loadDiscussions(); }
  });
  newDiscussionBtn.addEventListener('click', openDialog);
  const closeBtn = $('#newDiscussionCloseBtn');
  const cancelBtn = $('#newDiscussionCancelBtn');
  if (closeBtn) closeBtn.addEventListener('click', closeDialog);
  if (cancelBtn) cancelBtn.addEventListener('click', closeDialog);
  if (dialog) {
    dialog.addEventListener('click', event => { if (event.target === dialog) closeDialog(); });
  }
  form.addEventListener('submit', submitDiscussion);
  [titleInput, bodyInput].forEach(input => {
    if (!input) return;
    input.addEventListener('input', () => { if (!formError.hidden) showFormError(''); });
  });

  await loadDiscussions();
})();
