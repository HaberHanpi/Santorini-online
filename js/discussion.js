import { requireAuth, apiRequest } from './api.js?v=14';
import { $, escapeHtml, initShell, showToast } from './ui.js?v=14';
import { t, format, getLanguage } from './i18n.js?v=14';

const params = new URLSearchParams(window.location.search);
const discussionId = params.get('id');
const loadingEl = $('#discussionLoading');
const loadErrorEl = $('#discussionLoadError');
const contentEl = $('#discussionContent');
const threadCategoryEl = $('#threadCategory');
const threadTitleEl = $('#threadTitle');
const threadAvatarEl = $('#threadAvatar');
const threadAuthorEl = $('#threadAuthor');
const threadAuthorAdminTag = $('#threadAuthorAdminTag');
const threadDeleteBtn = $('#threadDeleteBtn');
const threadTimeEl = $('#threadTime');
const threadReplyMetaEl = $('#threadReplyMeta');
const threadBodyEl = $('#threadBody');
const replyCountTextEl = $('#replyCountText');
const replyListEl = $('#replyList');
const replyEmptyEl = $('#replyEmpty');
const replyForm = $('#replyForm');
const replyBodyInput = $('#replyBody');
const replyErrorEl = $('#replyError');
const replySubmitBtn = $('#replySubmitBtn');

let currentDiscussion = null;
let submitting = false;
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

function showLoadError(message) {
  loadErrorEl.textContent = message || '';
  loadErrorEl.hidden = !message;
}

function showReplyError(message) {
  replyErrorEl.textContent = message || '';
  replyErrorEl.hidden = !message;
}

function renderDiscussion(discussion) {
  currentDiscussion = discussion;
  threadCategoryEl.dataset.category = discussion.category;
  threadCategoryEl.textContent = categoryLabel(discussion.category);
  threadTitleEl.textContent = discussion.title;
  threadAvatarEl.textContent = initialOf(discussion.authorName);
  threadAuthorEl.textContent = discussion.authorName;
  if (threadAuthorAdminTag) {
    threadAuthorAdminTag.hidden = !discussion.authorIsAdmin;
    if (discussion.authorIsAdmin) threadAuthorAdminTag.textContent = t('admin.tag');
  }
  if (threadDeleteBtn) threadDeleteBtn.hidden = !isAdminUser;
  threadTimeEl.textContent = formatDate(discussion.createdAt);
  threadBodyEl.textContent = discussion.body;
  const replies = Array.isArray(discussion.replies) ? discussion.replies : [];
  const replyCountKey = replies.length === 1 ? 'discussion.replyCountOne' : 'discussion.replyCount';
  threadReplyMetaEl.textContent = format(replyCountKey, { count: replies.length });
  replyCountTextEl.textContent = format(replyCountKey, { count: replies.length });

  if (!replies.length) {
    replyListEl.innerHTML = '';
    replyEmptyEl.hidden = false;
    return;
  }
  replyEmptyEl.hidden = true;
  replyListEl.innerHTML = replies.map((reply, index) => {
    const isOp = discussion.authorId !== null && reply.authorId === discussion.authorId;
    return `
      <article class="discussion-reply${isOp ? ' is-op' : ''}" id="reply-${encodeURIComponent(reply.id)}">
        <div class="discussion-reply-top">
          <span class="discussion-mini-avatar" aria-hidden="true">${escapeHtml(initialOf(reply.authorName))}</span>
          <span class="discussion-reply-author">${escapeHtml(reply.authorName)}</span>
          ${reply.authorIsAdmin ? `<span class="admin-tag">${escapeHtml(t('admin.tag'))}</span>` : ''}
          ${isOp ? `<span class="discussion-op-tag">${escapeHtml(t('discussion.op'))}</span>` : ''}
          <span>${escapeHtml(formatDate(reply.createdAt))}</span>
          <span class="discussion-floor">#${index + 1}</span>
        </div>
        <div class="discussion-reply-body">${escapeHtml(reply.body)}</div>
      </article>`;
  }).join('');
}

async function loadDiscussion() {
  loadingEl.hidden = false;
  contentEl.hidden = true;
  showLoadError('');
  try {
    const data = await apiRequest(`/api/discussions/${encodeURIComponent(discussionId)}`);
    if (!data.discussion) throw new Error(t('discussion.loadError'));
    renderDiscussion(data.discussion);
    contentEl.hidden = false;
  } catch (error) {
    showLoadError(error.message || t('discussion.loadError'));
  } finally {
    loadingEl.hidden = true;
  }
}

async function submitReply(event) {
  event.preventDefault();
  if (submitting) return;
  showReplyError('');
  const body = replyBodyInput.value.trim();
  if (body.length < 2 || body.length > 2000) {
    showReplyError(t('discussion.replyRule'));
    return;
  }
  submitting = true;
  replySubmitBtn.disabled = true;
  replySubmitBtn.textContent = t('discussion.replying');
  try {
    await apiRequest(`/api/discussions/${encodeURIComponent(discussionId)}/replies`, {
      method: 'POST',
      body: { body }
    });
    replyBodyInput.value = '';
    showToast(t('discussion.replySuccess'));
    await loadDiscussion();
  } catch (error) {
    showReplyError(error.message || t('discussion.replyError'));
  } finally {
    submitting = false;
    replySubmitBtn.disabled = false;
    replySubmitBtn.textContent = t('discussion.replySubmit');
  }
}

(async () => {
  const account = await requireAuth();
  if (!account) return;
  isAdminUser = Boolean(account.user && account.user.isAdmin);
  initShell();

  if (!discussionId || !/^[0-9]+$/.test(discussionId)) {
    window.location.replace('discussions.html');
    return;
  }

  if (threadDeleteBtn) {
    threadDeleteBtn.addEventListener('click', async () => {
      if (!isAdminUser) return;
      if (!window.confirm(t('admin.confirmDeletePost'))) return;
      threadDeleteBtn.disabled = true;
      try {
        await apiRequest(`/api/discussions/${encodeURIComponent(discussionId)}`, { method: 'DELETE' });
        window.location.replace('discussions.html');
      } catch (error) {
        showLoadError(error.message || t('admin.actionError'));
        threadDeleteBtn.disabled = false;
      }
    });
  }

  replyForm.addEventListener('submit', submitReply);
  replyBodyInput.addEventListener('input', () => { if (!replyErrorEl.hidden) showReplyError(''); });
  await loadDiscussion();
})();
