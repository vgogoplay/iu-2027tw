// =========================================================================
// UAENA 討論區（Dcard 風格三欄、看板篩選、文章彈窗、B1/B2 留言、發文彈窗、燈箱）
// 完全對齊頂層集合：posts, post_comments
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const { FORUM_BOARDS } = _mods.seedData;
  const { state, LS_KEYS, SITE_OPTIONS, getLS, setLS, escapeHtml, escapeAttrJs, safeUrl, isMemberLoggedIn, isOwnerOfRecord, copyText, refreshIcons, debounce, formatRelativeTime, getPostCommentCount, showToast, compressImage, isUploadsBlocked, checkCooldown, recordCooldown, openConfirmModal, removeLocalPostComments } = _mods.state;
  const { adjustDocCounter, fetchPostCommentsOnce, createPostDoc, createPostCommentDoc, ownerUpdateDoc, ownerDeleteDoc, uploadImageIfEnabled } = _mods.firebase;
  const { requireMemberLogin } = _mods.member;

let composeImageBase64 = '';
let composeEditPostId = '';
let composeImageCleared = false;
let editingCommentId = '';
let savingCommentEdit = false;
const POST_COMMENTS_CACHE_TTL_MS = 2 * 60 * 1000;
const postCommentsCache = new Map();
let activePostCommentReqId = 0;
const FORUM_PAGE_SIZE = 15;
let forumVisibleLimit = FORUM_PAGE_SIZE;

function isCloudForumComment(commentId) {
  return Boolean(
    state.firebaseReady
    && state.currentPostId
    && !String(state.currentPostId).startsWith('fp-seed-')
    && !String(state.currentPostId).startsWith('fp-local-')
    && !String(commentId).startsWith('fc-')
  );
}
const LEGACY_BOARD_MAP = { '世運交通住宿': '高雄交通住宿' };
function normalizeBoardName(board) {
  return LEGACY_BOARD_MAP[board] || board || '應援物討論';
}

function refreshForumAll() {
  state.forumAllPosts = [...state.forumRemotePosts];
  if (state.currentTab === 'forum') {
    renderForumBoards();
    renderForumFeed();
  }
}

function renderForumBoards() {
  const counts = {
    all: state.forumAllPosts.length,
    saved: state.forumAllPosts.filter((p) => state.forumSavedPosts.has(p.id)).length
  };
  state.forumAllPosts.forEach((p) => {
    const bKey = normalizeBoardName(p.board);
    counts[bKey] = (counts[bKey] || 0) + 1;
  });

  const desk = document.getElementById('forum-desktop-boards');
  if (desk) {
    desk.innerHTML = FORUM_BOARDS.map((b) => {
      const active = state.forumBoard === b.id && !state.forumTag;
      return `
        <button type="button" onclick="setForumBoard('${escapeAttrJs(b.id)}')" class="w-full px-3 py-2 rounded-xl flex items-center justify-between transition ${active ? 'board-item-active' : 'hover:bg-black/5'}" style="${active ? '' : 'color: var(--text-main);'}">
          <span class="flex items-center gap-2.5 truncate">
            <i data-lucide="${escapeHtml(b.icon)}" class="w-4 h-4 shrink-0" style="color: ${active ? 'var(--primary)' : b.color};"></i>
            <span class="truncate">${escapeHtml(b.name)}</span>
          </span>
          <span class="text-[11px] font-mono-code opacity-70">${counts[b.id] || 0}</span>
        </button>
      `;
    }).join('');
  }

  const mob = document.getElementById('forum-mobile-boards');
  if (mob) {
    mob.innerHTML = FORUM_BOARDS.map((b) => {
      const active = state.forumBoard === b.id && !state.forumTag;
      return `
        <button type="button" onclick="setForumBoard('${escapeAttrJs(b.id)}')" class="shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${active ? 'pill-active' : 'bg-white'}" style="${active ? '' : 'border-color: var(--border-subtle); color: var(--text-main);'}">
          ${escapeHtml(b.name)}
        </button>
      `;
    }).join('');
  }

  refreshIcons();
}

function setForumBoard(boardId) {
  if (boardId === 'saved' && !requireMemberLogin('查看我的收藏')) return;
  state.forumBoard = (boardId === 'all' || boardId === 'saved') ? boardId : normalizeBoardName(boardId);
  state.forumTag = '';
  forumVisibleLimit = FORUM_PAGE_SIZE;
  renderForumBoards();
  renderForumFeed();
}

function setForumTag(tag) {
  state.forumTag = state.forumTag === tag ? '' : tag;
  forumVisibleLimit = FORUM_PAGE_SIZE;
  renderForumBoards();
  renderForumFeed();
}

function setForumSort(sort) {
  state.forumSort = sort;
  const hotBtn = document.getElementById('forum-sort-hot');
  const latestBtn = document.getElementById('forum-sort-latest');
  if (hotBtn && latestBtn) {
    if (sort === 'hot') {
      hotBtn.classList.add('forum-tab-active');
      hotBtn.style.color = '';
      latestBtn.classList.remove('forum-tab-active');
      latestBtn.style.color = 'var(--text-muted)';
    } else {
      latestBtn.classList.add('forum-tab-active');
      latestBtn.style.color = '';
      hotBtn.classList.remove('forum-tab-active');
      hotBtn.style.color = 'var(--text-muted)';
    }
  }
  forumVisibleLimit = FORUM_PAGE_SIZE;
  renderForumFeed();
}

function resetForumFilters() {
  state.forumBoard = 'all';
  state.forumTag = '';
  const si = document.getElementById('forum-search-input');
  if (si) si.value = '';
  forumVisibleLimit = FORUM_PAGE_SIZE;
  renderForumBoards();
  renderForumFeed();
}

function loadMoreForumPosts() {
  forumVisibleLimit += FORUM_PAGE_SIZE;
  renderForumFeed();
}

function renderForumFeed() {
  const q = (document.getElementById('forum-search-input')?.value || '').trim().toLowerCase();
  let list = state.forumAllPosts.filter((p) => {
    if (state.forumBoard === 'saved' && !state.forumSavedPosts.has(p.id)) return false;
    if (state.forumBoard !== 'all' && state.forumBoard !== 'saved' && normalizeBoardName(p.board) !== state.forumBoard) return false;
    if (state.forumTag && !(p.tags || []).includes(state.forumTag)) return false;
    if (q) {
      const hay = [p.title, p.content, p.authorName, p.board, normalizeBoardName(p.board), p.session, ...(p.tags || [])].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // 置頂文章永遠排在最前面
  list.sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    if (state.forumSort === 'hot') {
      const scoreB = (b.likes || 0) + getPostCommentCount(b) * 2;
      const scoreA = (a.likes || 0) + getPostCommentCount(a) * 2;
      return scoreB - scoreA;
    }
    return (b.createdAtMs || 0) - (a.createdAtMs || 0);
  });

  const clearBtn = document.getElementById('forum-clear-filter-btn');
  const filterBar = document.getElementById('forum-active-filter-bar');
  const hasFilter = state.forumBoard !== 'all' || Boolean(q);
  if (clearBtn) clearBtn.classList.toggle('hidden', !hasFilter);
  if (filterBar) {
    if (hasFilter) {
      filterBar.classList.remove('hidden');
      filterBar.innerHTML = `
        <span>篩選中：</span>
        ${state.forumBoard !== 'all' ? `<span class="px-2 py-0.5 rounded-full bg-white border font-semibold" style="border-color: var(--border-subtle);">${state.forumBoard === 'saved' ? '我的收藏' : escapeHtml(state.forumBoard)}</span>` : ''}
        <span class="ml-auto">共 ${list.length} 篇</span>
      `;
    } else {
      filterBar.classList.add('hidden');
    }
  }

  const container = document.getElementById('forum-post-list');
  const empty = document.getElementById('forum-empty-state');
  if (!container || !empty) return;

  const moreWrap = document.getElementById('forum-load-more-wrap');
  if (list.length === 0) {
    container.innerHTML = '';
    container.classList.add('hidden');
    empty.classList.remove('hidden');
    if (moreWrap) { moreWrap.innerHTML = ''; moreWrap.classList.add('hidden'); }
  } else {
    container.classList.remove('hidden');
    empty.classList.add('hidden');
    const visible = list.slice(0, forumVisibleLimit);
    container.innerHTML = visible.map((p) => {
      const liked = state.forumLikedPosts.has(p.id);
      const saved = state.forumSavedPosts.has(p.id);
      const avatarBg = p.isAnonymous ? 'var(--secondary)' : 'var(--primary)';
      const avatarTxt = String(p.authorName || 'U').slice(0, 1).toUpperCase();
      const safeId = escapeAttrJs(p.id);
      const thumb = safeUrl(p.imageUrl, '');
      const cCount = getPostCommentCount(p);

      return `
        <article data-post-id="${safeId}" onclick="openPostModal('${safeId}')" class="forum-post-item p-4 sm:p-5 bg-white hover:bg-[#FAF3FB]/80 transition cursor-pointer">
          <div class="flex items-center justify-between gap-2 mb-2">
            <div class="flex items-center gap-2 min-w-0 text-xs">
              <div class="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold text-white shrink-0" style="background-color: ${avatarBg};">${escapeHtml(avatarTxt)}</div>
              <span class="font-semibold truncate" style="color: var(--text-main);">${escapeHtml(p.authorName || '匿名 UAENA')}</span>
              ${p.session ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0" style="background-color: var(--bg-soft); color: var(--secondary);">${escapeHtml(p.session)}</span>` : ''}
              <span class="opacity-40">·</span>
              <span class="truncate" style="color: var(--text-muted);">${escapeHtml(normalizeBoardName(p.board))}</span>
            </div>
            <span class="text-[11px] shrink-0" style="color: var(--text-muted);">${formatRelativeTime(p.createdAtMs)}</span>
          </div>

          <div class="flex gap-3 sm:gap-4 items-start">
            <div class="flex-1 min-w-0 space-y-1">
              <h3 class="font-bold text-[15px] sm:text-base leading-snug" style="color: var(--secondary);">
                ${p.pinned ? `<span class="pin-badge inline-block px-1.5 py-0.2 rounded text-[10px] font-bold mr-1 align-middle">置頂</span>` : ''}${escapeHtml(p.title)}
              </h3>
              <p class="text-xs sm:text-sm line-clamp-2 leading-relaxed" style="color: var(--text-muted);">${escapeHtml(String(p.content || '').replace(/\n+/g, ' '))}</p>
            </div>
            ${thumb ? `<img src="${thumb}" alt="附圖縮圖" class="w-16 h-16 sm:w-20 sm:h-20 rounded-xl object-cover shrink-0 border" style="border-color: var(--border-subtle);" loading="lazy" decoding="async" />` : ''}
          </div>

          <div class="mt-3 flex items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-3.5">
              <button type="button" data-role="post-like-btn" onclick="event.stopPropagation(); toggleForumPostLike('${safeId}')" class="inline-flex items-center gap-1 font-semibold transition ${liked ? 'text-rose-500' : ''}" style="${liked ? '' : 'color: var(--text-muted);'}">
                <i data-lucide="heart" class="w-4 h-4 ${liked ? 'fill-rose-500' : ''}"></i>
                <span data-role="post-like-count">${p.likes || 0}</span>
              </button>
              <span class="inline-flex items-center gap-1" style="color: var(--text-muted);">
                <i data-lucide="message-circle" class="w-4 h-4"></i>
                <span data-role="post-comment-count">${cCount}</span>
              </span>
              <button type="button" data-role="post-save-btn" onclick="event.stopPropagation(); toggleForumPostSave('${safeId}')" class="inline-flex items-center gap-1 transition" style="${saved ? 'color: var(--primary);' : 'color: var(--text-muted);'}" title="收藏文章">
                <i data-lucide="bookmark" class="w-4 h-4 ${saved ? 'fill-current' : ''}"></i>
              </button>
            </div>
            <div></div>
          </div>
        </article>
      `;
    }).join('');
    if (moreWrap) {
      const remaining = list.length - visible.length;
      if (remaining > 0) {
        moreWrap.innerHTML = `<button type="button" onclick="loadMoreForumPosts()" class="px-5 py-2.5 rounded-full text-xs font-bold border bg-white hover:opacity-85 transition shadow-sm" style="border-color: var(--border-subtle); color: var(--secondary);">載入更多文章（還有 ${remaining} 篇）</button>`;
        moreWrap.classList.remove('hidden');
      } else {
        moreWrap.innerHTML = '';
        moreWrap.classList.add('hidden');
      }
    }
  }
  refreshIcons();
}

// 局部更新單篇討論文章卡片的讚數、留言數與收藏狀態（避免整串討論區重繪）
function updatePostCardUI(postId) {
  const p = state.forumAllPosts.find((x) => x.id === postId);
  const container = document.getElementById('forum-post-list');
  if (!p || !container) return;
  const card = [...container.querySelectorAll('article[data-post-id]')].find((el) => el.dataset.postId === postId);
  if (!card) return;

  const liked = state.forumLikedPosts.has(postId);
  const saved = state.forumSavedPosts.has(postId);

  const likeBtn = card.querySelector('[data-role="post-like-btn"]');
  if (likeBtn) {
    likeBtn.classList.toggle('text-rose-500', liked);
    likeBtn.style.color = liked ? '' : 'var(--text-muted)';
    const icon = likeBtn.querySelector('svg, i');
    if (icon) icon.classList.toggle('fill-rose-500', liked);
  }
  const likeCnt = card.querySelector('[data-role="post-like-count"]');
  if (likeCnt) likeCnt.textContent = String(p.likes || 0);

  const cmtCnt = card.querySelector('[data-role="post-comment-count"]');
  if (cmtCnt) cmtCnt.textContent = String(getPostCommentCount(p));

  const saveBtn = card.querySelector('[data-role="post-save-btn"]');
  if (saveBtn) {
    saveBtn.style.color = saved ? 'var(--primary)' : 'var(--text-muted)';
    const icon = saveBtn.querySelector('svg, i');
    if (icon) icon.classList.toggle('fill-current', saved);
  }
}

async function toggleForumPostLike(postId) {
  if (!requireMemberLogin('按讚文章')) return;
  const p = state.forumAllPosts.find((x) => x.id === postId);
  if (!p) return;
  const already = state.forumLikedPosts.has(postId);
  if (already) {
    state.forumLikedPosts.delete(postId);
    p.likes = Math.max(0, (p.likes || 0) - 1);
  } else {
    state.forumLikedPosts.add(postId);
    p.likes = (p.likes || 0) + 1;
  }
  setLS(LS_KEYS.forumLikedPosts, [...state.forumLikedPosts]);
  updatePostCardUI(postId);
  if (state.currentPostId === postId) renderPostModalContent(p);

  if (state.firebaseReady && !p.isSeed && !String(postId).startsWith('fp-local-')) {
    try {
      await adjustDocCounter('posts', postId, 'likes', already ? -1 : 1);
    } catch (err) {
      console.warn('post like skipped:', err);
    }
  } else if (String(postId).startsWith('fp-local-')) {
    const localList = getLS(LS_KEYS.forumFallbackPosts, []);
    const target = localList.find((x) => x.id === postId);
    if (target) {
      target.likes = p.likes;
      setLS(LS_KEYS.forumFallbackPosts, localList);
      state.forumRemotePosts = localList;
    }
  }
}

function toggleForumPostSave(postId) {
  if (!requireMemberLogin('收藏文章')) return;
  if (state.forumSavedPosts.has(postId)) {
    state.forumSavedPosts.delete(postId);
    showToast('已取消收藏文章');
  } else {
    state.forumSavedPosts.add(postId);
    showToast('已加入「我的收藏」', 'success');
  }
  setLS(LS_KEYS.forumSavedPosts, [...state.forumSavedPosts]);
  renderForumBoards();
  if (state.forumBoard === 'saved') renderForumFeed();
  else updatePostCardUI(postId);
  if (state.currentPostId === postId) {
    const p = state.forumAllPosts.find((x) => x.id === postId);
    if (p) renderPostModalContent(p);
  }
}

function openPostModal(postId) {
  const p = state.forumAllPosts.find((x) => x.id === postId);
  if (!p) return false;
  state.currentPostId = postId;
  state.forumCommentSort = 'hot';
  editingCommentId = '';

  const cmNickDisp = document.getElementById('cm-nickname-display');
  if (cmNickDisp) cmNickDisp.textContent = state.memberProfile?.name || '--';

  const hb = document.getElementById('pm-header-board');
  if (hb) hb.textContent = normalizeBoardName(p.board);
  document.getElementById('post-detail-modal')?.classList.remove('hidden');

  renderPostModalContent(p);
  loadForumComments(postId);

  return true;
}

function closePostModal() {
  activePostCommentReqId += 1;
  document.getElementById('post-detail-modal')?.classList.add('hidden');
  editingCommentId = '';
  state.currentPostId = null;
}

async function shareCurrentPost() {
  if (!state.currentPostId) return;
  const baseUrl = window.location.protocol === 'file:'
    ? window.location.href.split('#')[0]
    : `${window.location.origin}${window.location.pathname}`;
  const url = `${baseUrl}#post=${encodeURIComponent(state.currentPostId)}`;
  await copyText(url);
  showToast('已複製討論串分享連結！', 'success');
}

function renderCurrentPostModal() {
  if (!state.currentPostId) return;
  const p = state.forumAllPosts.find((x) => x.id === state.currentPostId);
  if (p) renderPostModalContent(p);
}

function renderPostModalContent(p) {
  const body = document.getElementById('pm-scroll-body');
  if (!body) return;
  const loggedIn = isMemberLoggedIn();
  const liked = state.forumLikedPosts.has(p.id);
  const saved = state.forumSavedPosts.has(p.id);
  const canEdit = !p.isSeed && loggedIn && isOwnerOfRecord(p);
  const canDelete = !p.isSeed && loggedIn && isOwnerOfRecord(p) && String(p.id).startsWith('fp-local-');

  const cmGuest = document.getElementById('pm-comment-guest-bar');
  const cmForm = document.getElementById('pm-comment-fields');
  if (cmGuest && cmForm) {
    cmGuest.classList.toggle('hidden', loggedIn);
    cmForm.classList.toggle('hidden', !loggedIn);
  }
  const cmNickDisp = document.getElementById('cm-nickname-display');
  if (cmNickDisp) cmNickDisp.textContent = state.memberProfile?.name || '--';
  const avatarBg = p.isAnonymous ? 'var(--secondary)' : 'var(--primary)';
  const safeId = escapeAttrJs(p.id);
  const imgSrc = safeUrl(p.imageUrl, '');
  const cCount = Math.max(getPostCommentCount(p), state.currentPostComments.length);

  body.innerHTML = `
    <div class="space-y-4">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <div class="w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold text-white" style="background-color: ${avatarBg};">
            ${escapeHtml(String(p.authorName || 'U').slice(0, 1).toUpperCase())}
          </div>
          <div>
            <div class="flex items-center gap-1.5 text-sm font-bold flex-wrap" style="color: var(--secondary);">
              <span>${escapeHtml(p.authorName || '匿名 UAENA')}</span>
              ${p.pinned ? `<span class="pin-badge px-1.5 py-0.2 rounded text-[10px] font-bold">置頂</span>` : ''}
              ${p.session ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold" style="background-color: var(--bg-soft); color: var(--secondary);">${escapeHtml(p.session)}</span>` : ''}
            </div>
            <div class="text-xs" style="color: var(--text-muted);">${escapeHtml(normalizeBoardName(p.board))} · ${formatRelativeTime(p.createdAtMs)}</div>
          </div>
        </div>
        <div class="flex items-center gap-2.5 text-xs shrink-0">
          ${canEdit ? `
            <button type="button" onclick="openEditOwnPost('${safeId}')" class="font-bold hover:underline inline-flex items-center gap-1" style="color: var(--primary);">
              <i data-lucide="pencil" class="w-3.5 h-3.5"></i>編輯
            </button>` : ''}
          ${!p.isSeed ? `
            <button type="button" onclick="openReportModal('post', '${safeId}', '${escapeAttrJs(p.title)}')" class="font-semibold text-amber-700 hover:underline inline-flex items-center gap-1">
              <i data-lucide="flag" class="w-3.5 h-3.5"></i>檢舉
            </button>` : ''}
          ${canDelete ? `
            <button type="button" onclick="openConfirmDelete('${safeId}')" class="font-semibold text-red-600 hover:underline inline-flex items-center gap-1">
              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>刪除
            </button>` : ''}
        </div>
      </div>

      <h2 class="font-serif-tc text-xl sm:text-2xl font-bold leading-snug" style="color: var(--secondary);">${escapeHtml(p.title)}</h2>
      <div class="text-sm sm:text-[15px] leading-relaxed whitespace-pre-line" style="color: var(--text-main);">${escapeHtml(p.content)}</div>

      ${imgSrc ? `
        <div class="rounded-2xl overflow-hidden border bg-gray-50" style="border-color: var(--border-subtle);">
          <img src="${imgSrc}" alt="文章附圖" onclick="openForumImgLightbox('${escapeAttrJs(imgSrc)}')" class="w-full max-h-[420px] object-contain mx-auto cursor-zoom-in" decoding="async" />
        </div>` : ''}



      <div class="py-3 border-y flex items-center justify-between" style="border-color: var(--border-subtle);">
        <div class="flex items-center gap-4">
          <button type="button" onclick="toggleForumPostLike('${safeId}')" class="inline-flex items-center gap-1.5 text-sm font-bold ${liked ? 'text-rose-500' : ''}" style="${liked ? '' : 'color: var(--text-muted);'}">
            <i data-lucide="heart" class="w-5 h-5 ${liked ? 'fill-rose-500' : ''}"></i>
            <span>${p.likes || 0}</span>
          </button>
          <span class="inline-flex items-center gap-1.5 text-sm font-semibold" style="color: var(--text-muted);">
            <i data-lucide="message-circle" class="w-5 h-5"></i>
            <span id="pm-comment-count">${cCount}</span>
          </span>
        </div>
        <button type="button" onclick="toggleForumPostSave('${safeId}')" class="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full border transition" style="${saved ? 'background-color: var(--primary-soft); border-color: var(--primary); color: var(--primary);' : 'border-color: var(--border-subtle); color: var(--text-muted);'}">
          <i data-lucide="bookmark" class="w-4 h-4 ${saved ? 'fill-current' : ''}"></i>
          <span>${saved ? '已收藏' : '收藏'}</span>
        </button>
      </div>

      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2"><h3 class="font-serif-tc font-bold text-sm" style="color: var(--secondary);">全部留言</h3><button type="button" onclick="loadForumComments('${safeId}', true)" class="inline-flex items-center gap-0.5 text-[11px] font-semibold hover:underline" style="color: var(--text-muted);" title="重新載入最新留言"><i data-lucide="refresh-cw" class="w-3 h-3"></i><span>更新</span></button></div>
        <div class="flex items-center gap-1 text-xs">
          <button type="button" onclick="setForumCommentSort('hot')" class="px-2.5 py-1 rounded-full ${state.forumCommentSort === 'hot' ? 'pill-active font-bold' : 'theme-soft'}">熱門留言</button>
          <button type="button" onclick="setForumCommentSort('old')" class="px-2.5 py-1 rounded-full ${state.forumCommentSort === 'old' ? 'pill-active font-bold' : 'theme-soft'}">由舊到新</button>
          <button type="button" onclick="setForumCommentSort('new')" class="px-2.5 py-1 rounded-full ${state.forumCommentSort === 'new' ? 'pill-active font-bold' : 'theme-soft'}">由新到舊</button>
        </div>
      </div>

      <div id="pm-comments-list" class="divide-y" style="border-color: var(--border-subtle);"></div>
    </div>
  `;
  renderForumComments();
  refreshIcons();
}

function setForumCommentSort(sort) {
  state.forumCommentSort = sort;
  const p = state.forumAllPosts.find((x) => x.id === state.currentPostId);
  if (p) renderPostModalContent(p);
}

async function loadForumComments(postId, force = false) {
  const reqId = ++activePostCommentReqId;
  if (state.firebaseReady && !String(postId).startsWith('fp-local-')) {
    const cached = postCommentsCache.get(postId);
    if (!force && cached && (Date.now() - cached.ts) < POST_COMMENTS_CACHE_TTL_MS) {
      state.currentPostComments = cached.items;
      state.postCommentCounts[postId] = cached.items.length;
      updatePostCardUI(postId);
      renderForumComments();
      return;
    }
    try {
      const items = await fetchPostCommentsOnce(postId);
      postCommentsCache.set(postId, { ts: Date.now(), items });
      if (reqId !== activePostCommentReqId || state.currentPostId !== postId) return;
      state.currentPostComments = items;
      state.postCommentCounts[postId] = items.length;
      updatePostCardUI(postId);
      renderForumComments();
    } catch (err) {
      console.warn('post_comments fetch error:', err);
      if (reqId === activePostCommentReqId && state.currentPostId === postId) {
        state.currentPostComments = cached ? cached.items : [];
        renderForumComments();
      }
    }
  } else {
    const allLocal = getLS(LS_KEYS.forumFallbackComments, {});
    const arr = [...(allLocal[postId] || [])];
    state.currentPostComments = arr;
    state.postCommentCounts[postId] = arr.length;
    updatePostCardUI(postId);
    renderForumComments();
  }
}

function renderForumComments(highlightFloor = null) {
  const wrap = document.getElementById('pm-comments-list');
  if (!wrap) return;
  const countEl = document.getElementById('pm-comment-count');
  if (countEl) countEl.textContent = String(state.currentPostComments.length);

  if (state.currentPostComments.length === 0) {
    editingCommentId = '';
    wrap.innerHTML = `<p class="text-xs py-6 text-center" style="color: var(--text-muted);">目前還沒有留言，快來搶頭香成為 B1 吧！</p>`;
    return;
  }

  // 若正在編輯留言且即時監聽重新渲染，保留使用者輸入中的草稿與游標位置
  const existingEditEl = editingCommentId ? document.getElementById('edit-comment-input') : null;
  const preservedDraft = existingEditEl ? existingEditEl.value : null;
  const wasEditFocused = Boolean(existingEditEl && document.activeElement === existingEditEl);
  const selStart = existingEditEl ? existingEditEl.selectionStart : null;
  const selEnd = existingEditEl ? existingEditEl.selectionEnd : null;

  if (editingCommentId && !state.currentPostComments.some((x) => x.id === editingCommentId)) {
    editingCommentId = '';
  }

  const loggedIn = isMemberLoggedIn();
  const maxLikes = Math.max(...state.currentPostComments.map((c) => c.likes || 0));
  const sorted = [...state.currentPostComments];
  if (state.forumCommentSort === 'hot') sorted.sort((a, b) => (b.likes || 0) - (a.likes || 0));
  else if (state.forumCommentSort === 'new') sorted.sort((a, b) => (b.floor || 0) - (a.floor || 0));
  else sorted.sort((a, b) => (a.floor || 0) - (b.floor || 0));

  wrap.innerHTML = sorted.map((c) => {
    const liked = state.forumLikedComments.has(c.id);
    const isHot = maxLikes >= 15 && (c.likes || 0) === maxLikes;
    const fl = highlightFloor === c.floor ? 'floor-highlight' : '';
    const cId = escapeAttrJs(c.id);
    const canManage = !c.isSeed && loggedIn && isOwnerOfRecord(c);
    const isEditing = canManage && editingCommentId === c.id;
    return `
      <div id="comment-floor-${c.floor}" class="py-3.5 space-y-1.5 ${fl}">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 flex-wrap text-xs">
            <span class="font-bold" style="color: var(--secondary);">${escapeHtml(c.authorName || '匿名 UAENA')}</span>
            ${c.isOp ? `<span class="op-badge px-1.5 py-0.5 rounded text-[10px] font-bold">原PO</span>` : ''}
            ${isHot ? `<span class="hot-badge px-1.5 py-0.5 rounded text-[10px] font-bold">熱門</span>` : ''}
            ${c.session ? `<span class="px-1.5 py-0.5 rounded text-[10px]" style="background-color: var(--bg-soft); color: var(--text-muted);">${escapeHtml(c.session)}</span>` : ''}
          </div>
          <button type="button" onclick="toggleCommentLike('${cId}')" class="inline-flex items-center gap-1 text-xs ${liked ? 'text-rose-500 font-bold' : ''}" style="${liked ? '' : 'color: var(--text-muted);'}">
            <i data-lucide="heart" class="w-3.5 h-3.5 ${liked ? 'fill-rose-500' : ''}"></i>
            <span>${c.likes || 0}</span>
          </button>
        </div>
        ${isEditing ? `
          <form onsubmit="saveEditForumComment(event, '${cId}')" class="space-y-2 pt-0.5">
            <textarea id="edit-comment-input" rows="2" required maxlength="600" placeholder="輸入修改後的留言內容..." class="w-full px-3 py-2 rounded-xl border text-sm outline-none resize-y leading-relaxed max-h-40" style="border-color: var(--primary); background-color: var(--bg-paper); color: var(--text-main);" onkeydown="handleEditCommentKeydown(event, '${cId}')">${escapeHtml(c.text || '')}</textarea>
            <div class="flex items-center justify-between gap-2">
              <span class="text-[10px]" style="color: var(--text-muted);">Esc 取消・Ctrl/Cmd + Enter 儲存</span>
              <div class="flex items-center gap-1.5">
                <button type="button" onclick="cancelEditForumComment()" class="px-3 py-1 rounded-lg text-xs font-semibold border bg-white hover:bg-gray-50" style="border-color: var(--border-subtle); color: var(--text-muted);">取消</button>
                <button type="submit" id="edit-comment-save-btn" class="px-3 py-1 rounded-lg text-xs font-bold btn-primary disabled:opacity-50">儲存</button>
              </div>
            </div>
          </form>` : `<p class="text-sm leading-relaxed whitespace-pre-line" style="color: var(--text-main);">${escapeHtml(c.text)}</p>`}
        <div class="flex items-center flex-wrap gap-3 text-[11px]" style="color: var(--text-muted);">
          <span class="font-mono-code font-bold" style="color: var(--primary);">B${escapeHtml(c.floor)}</span>
          <span>${formatRelativeTime(c.createdAtMs)}${c.editedAtMs ? '（已編輯）' : ''}</span>
          ${isEditing ? '' : `
            <button type="button" onclick="replyToFloor(${Number(c.floor || 1)})" class="font-semibold hover:underline" style="color: var(--secondary);">回覆</button>
            ${canManage ? `
              <button type="button" onclick="startEditForumComment('${cId}')" class="font-semibold hover:underline inline-flex items-center gap-0.5" style="color: var(--primary);">
                <i data-lucide="pencil" class="w-3 h-3"></i><span>編輯</span>
              </button>
              <button type="button" onclick="confirmDeleteForumComment('${cId}')" class="font-semibold text-red-600 hover:underline inline-flex items-center gap-0.5">
                <i data-lucide="trash-2" class="w-3 h-3"></i><span>刪除</span>
              </button>` : ''}`}
        </div>
      </div>
    `;
  }).join('');
  refreshIcons();

  if (editingCommentId && preservedDraft !== null) {
    const newEditEl = document.getElementById('edit-comment-input');
    if (newEditEl) {
      newEditEl.value = preservedDraft;
      if (wasEditFocused) {
        newEditEl.focus();
        try {
          if (selStart !== null && selEnd !== null) newEditEl.setSelectionRange(selStart, selEnd);
        } catch {}
      }
    }
  }
}

function handleEditCommentKeydown(event, commentId) {
  if (!event) return;
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    saveEditForumComment(event, commentId);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    cancelEditForumComment();
  }
}

function startEditForumComment(commentId) {
  if (!requireMemberLogin('編輯留言')) return;
  const c = state.currentPostComments.find((x) => x.id === commentId);
  if (!c || c.isSeed || !isOwnerOfRecord(c)) {
    showToast('只有留言者本人或站長可以編輯', 'error');
    return;
  }
  editingCommentId = commentId;
  renderForumComments();
  const input = document.getElementById('edit-comment-input');
  if (input) {
    input.focus();
    const endPos = input.value.length;
    try { input.setSelectionRange(endPos, endPos); } catch {}
    input.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function cancelEditForumComment() {
  editingCommentId = '';
  renderForumComments();
}

async function saveEditForumComment(e, commentId) {
  if (e && typeof e.preventDefault === 'function') e.preventDefault();
  if (savingCommentEdit) return;
  if (!requireMemberLogin('編輯留言')) return;
  const postId = state.currentPostId;
  if (!postId) return;

  const c = state.currentPostComments.find((x) => x.id === commentId);
  if (!c || c.isSeed || !isOwnerOfRecord(c)) {
    showToast('無權限編輯這則留言', 'error');
    return;
  }

  const input = document.getElementById('edit-comment-input');
  const newText = (input?.value || '').trim();
  if (!newText) {
    showToast('留言內容不能為空白', 'error');
    input?.focus();
    return;
  }
  if (newText.length > 600) {
    showToast('留言內容上限 600 字', 'error');
    input?.focus();
    return;
  }
  if (newText === String(c.text || '').trim()) {
    cancelEditForumComment();
    return;
  }

  const saveBtn = document.getElementById('edit-comment-save-btn');
  savingCommentEdit = true;
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = '儲存中...';
  }

  try {
    const editedAtMs = Date.now();
    if (isCloudForumComment(commentId)) {
      await ownerUpdateDoc('post_comments', commentId, { text: newText, editedAtMs });
      c.text = newText;
      c.editedAtMs = editedAtMs;
      postCommentsCache.set(postId, { ts: Date.now(), items: state.currentPostComments });
    } else {
      const allLocal = getLS(LS_KEYS.forumFallbackComments, {});
      const arr = allLocal[postId] || [];
      const target = arr.find((x) => x.id === commentId);
      if (!target) throw new Error('找不到該則本地留言，可能已被刪除');
      target.text = newText;
      target.editedAtMs = editedAtMs;
      if (!setLS(LS_KEYS.forumFallbackComments, allLocal)) {
        throw new Error('瀏覽器本地儲存空間已滿，無法儲存修改');
      }
      c.text = newText;
      c.editedAtMs = editedAtMs;
    }

    editingCommentId = '';
    renderForumComments(c.floor);
    showToast('已更新留言內容！', 'success');
  } catch (err) {
    console.error('Edit forum comment failed:', err);
    const msg = err?.code === 'permission-denied'
      ? '雲端權限尚未開放作者編輯留言，請站長更新 firestore.rules'
      : (err?.message || '更新留言失敗，請稍後再試');
    showToast(msg, 'error');
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = '儲存';
    }
  } finally {
    savingCommentEdit = false;
  }
}

function confirmDeleteForumComment(commentId) {
  if (!requireMemberLogin('刪除留言')) return;
  const postId = state.currentPostId;
  if (!postId) return;
  const c = state.currentPostComments.find((x) => x.id === commentId);
  if (!c || c.isSeed || !isOwnerOfRecord(c)) {
    showToast('只有留言者本人或站長可以刪除', 'error');
    return;
  }

  openConfirmModal({
    title: '確定要刪除這則留言嗎？',
    message: `刪除後將無法復原（B${c.floor}）。`,
    confirmText: '確認刪除',
    onConfirm: async () => {
      try {
        const post = state.forumAllPosts.find((p) => p.id === postId);
        if (isCloudForumComment(commentId)) {
          if (typeof ownerDeleteDoc !== 'function') {
            showToast('雲端尚未啟用作者刪除留言（請先更新 js/firebase.js 與 firestore.rules）', 'error');
            return;
          }
          await ownerDeleteDoc('post_comments', commentId);
          try {
            await adjustDocCounter('posts', postId, 'commentsCount', -1);
          } catch (cntErr) {
            console.warn('post commentsCount decrement skipped:', cntErr);
          }
          state.currentPostComments = state.currentPostComments.filter((x) => x.id !== commentId);
          postCommentsCache.set(postId, { ts: Date.now(), items: state.currentPostComments });
          state.postCommentCounts[postId] = state.currentPostComments.length;
          if (post) {
            post.commentsCount = state.currentPostComments.length;
            post.commentCount = state.currentPostComments.length;
          }
        } else {
          const allLocal = getLS(LS_KEYS.forumFallbackComments, {});
          const nextArr = (allLocal[postId] || []).filter((x) => x.id !== commentId);
          allLocal[postId] = nextArr;
          if (!setLS(LS_KEYS.forumFallbackComments, allLocal)) {
            throw new Error('本地儲存空間不足，無法刪除留言');
          }
          state.currentPostComments = nextArr;
          state.postCommentCounts[postId] = nextArr.length;
          const localPosts = getLS(LS_KEYS.forumFallbackPosts, []);
          const lp = localPosts.find((x) => x.id === postId);
          if (lp) {
            lp.commentsCount = nextArr.length;
            setLS(LS_KEYS.forumFallbackPosts, localPosts);
            state.forumRemotePosts = localPosts;
            state.forumAllPosts = [...state.forumRemotePosts];
          }
          if (post) {
            post.commentsCount = nextArr.length;
            post.commentCount = nextArr.length;
          }
        }

        if (state.forumLikedComments.has(commentId)) {
          state.forumLikedComments.delete(commentId);
          setLS(LS_KEYS.forumLikedComments, [...state.forumLikedComments]);
        }
        if (editingCommentId === commentId) editingCommentId = '';

        renderForumComments();
        updatePostCardUI(postId);
        showToast('已刪除留言');
      } catch (err) {
        console.error('Delete forum comment failed:', err);
        const msg = err?.code === 'permission-denied'
          ? '雲端權限尚未開放作者刪除留言，請站長更新 firestore.rules'
          : (err?.message || '刪除留言失敗，請稍後再試');
        showToast(msg, 'error');
      }
    }
  });
}

function replyToFloor(floor) {
  if (!requireMemberLogin('回覆留言')) return;
  const ta = document.getElementById('cm-text');
  if (!ta) return;
  const prefix = `B${floor} `;
  if (!ta.value.startsWith(prefix)) ta.value = prefix + ta.value;
  ta.focus();
}

async function toggleCommentLike(commentId) {
  if (!requireMemberLogin('按讚留言')) return;
  const c = state.currentPostComments.find((x) => x.id === commentId);
  if (!c) return;
  const already = state.forumLikedComments.has(commentId);
  if (already) {
    state.forumLikedComments.delete(commentId);
    c.likes = Math.max(0, (c.likes || 0) - 1);
  } else {
    state.forumLikedComments.add(commentId);
    c.likes = (c.likes || 0) + 1;
  }
  setLS(LS_KEYS.forumLikedComments, [...state.forumLikedComments]);
  renderForumComments();

  if (state.firebaseReady && state.currentPostId && !String(state.currentPostId).startsWith('fp-seed-') && !String(commentId).startsWith('fc-')) {
    try {
      await adjustDocCounter('post_comments', commentId, 'likes', already ? -1 : 1);
      postCommentsCache.set(state.currentPostId, { ts: Date.now(), items: state.currentPostComments });
    } catch (err) {
      console.warn('comment like skipped:', err);
    }
  } else if (state.currentPostId) {
    const allLocal = getLS(LS_KEYS.forumFallbackComments, {});
    const arr = allLocal[state.currentPostId] || [];
    const target = arr.find((x) => x.id === commentId);
    if (target) {
      target.likes = c.likes;
      setLS(LS_KEYS.forumFallbackComments, allLocal);
    }
  }
}

async function submitForumComment(e) {
  e.preventDefault();
  if (!requireMemberLogin('發表留言')) return;
  if (!state.currentPostId) return;
  if (isUploadsBlocked()) {
    showToast('站長目前已暫停新增留言，請稍後再試', 'error');
    return;
  }
  const cd = checkCooldown('post_comment', SITE_OPTIONS.COOLDOWN_COMMENT_SEC);
  if (!cd.allowed) {
    showToast(`留言太快囉，請等待 ${cd.remaining} 秒後再送出`);
    return;
  }

  const ta = document.getElementById('cm-text');
  const text = (ta?.value || '').trim();
  if (!text) return;

  const post = state.forumAllPosts.find((p) => p.id === state.currentPostId);
  const isOp = Boolean(post && isOwnerOfRecord(post)) || Boolean(state.currentUser && post?.authorUid && post.authorUid === state.currentUser.uid);

  const nextFloor = state.currentPostComments.reduce((m, c) => Math.max(m, Number(c.floor || 0)), 0) + 1;
  const authorName = state.memberProfile?.name || 'UAENA';
  const session = '';
  const isCloudPost = state.firebaseReady && !String(state.currentPostId).startsWith('fp-seed-') && !String(state.currentPostId).startsWith('fp-local-');

  try {
    if (isCloudPost) {
      const targetPostId = state.currentPostId;
      const newCommentId = await createPostCommentDoc({
        postId: targetPostId,
        floor: nextFloor,
        authorName,
        isOp,
        session,
        text,
        memberId: state.memberProfile?.id || ''
      });
      try {
        await adjustDocCounter('posts', targetPostId, 'commentsCount', 1);
      } catch {}
      const createdComment = {
        id: newCommentId,
        postId: targetPostId,
        floor: nextFloor,
        authorName,
        isOp,
        session,
        text,
        memberId: state.memberProfile?.id || '',
        authorUid: state.currentUser?.uid || 'anon',
        likes: 0,
        createdAtMs: Date.now()
      };
      state.currentPostComments = [...state.currentPostComments, createdComment];
      postCommentsCache.set(targetPostId, { ts: Date.now(), items: state.currentPostComments });
      state.postCommentCounts[targetPostId] = state.currentPostComments.length;
      if (state.currentPostId === targetPostId) renderForumComments(nextFloor);
    } else {
      const localComment = {
        id: `fc-local-${Date.now()}`,
        postId: state.currentPostId,
        floor: nextFloor,
        authorName,
        isOp,
        session,
        text,
        memberId: state.memberProfile?.id || '',
        likes: 0,
        createdAtMs: Date.now()
      };
      const allLocal = getLS(LS_KEYS.forumFallbackComments, {});
      allLocal[state.currentPostId] = [...(allLocal[state.currentPostId] || []), localComment];
      setLS(LS_KEYS.forumFallbackComments, allLocal);
      state.postCommentCounts[state.currentPostId] = allLocal[state.currentPostId].length;
      const localPosts = getLS(LS_KEYS.forumFallbackPosts, []);
      const lp = localPosts.find((x) => x.id === state.currentPostId);
      if (lp) {
        lp.commentsCount = allLocal[state.currentPostId].length;
        setLS(LS_KEYS.forumFallbackPosts, localPosts);
        state.forumRemotePosts = localPosts;
      }
      state.currentPostComments.push(localComment);
      renderForumComments(nextFloor);
    }

    if (ta) {
      ta.value = '';
      ta.style.height = 'auto';
    }
    if (post) {
      post.commentsCount = state.currentPostComments.length;
      post.commentCount = post.commentsCount;
    }
    recordCooldown('post_comment');
    updatePostCardUI(state.currentPostId);
    showToast(`已留言至 B${nextFloor}！`, 'success');
    setTimeout(() => {
      document.getElementById(`comment-floor-${nextFloor}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 150);
  } catch (err) {
    console.error(err);
    showToast('留言送出失敗，請稍後再試', 'error');
  }
}

function openForumImgLightbox(url) {
  const img = document.getElementById('forum-img-lightbox-src');
  if (img) img.src = safeUrl(url, '');
  document.getElementById('forum-img-lightbox')?.classList.remove('hidden');
}

// =========================================================================
// 發文 / 編輯自己文章彈窗（共用 #compose-modal）
// =========================================================================
function openComposeModal() {
  if (!requireMemberLogin('發表文章')) return;
  composeEditPostId = '';
  composeImageBase64 = '';
  composeImageCleared = false;
  document.getElementById('compose-form')?.reset();
  clearForumImage();
  const mt = document.getElementById('cp-modal-title');
  if (mt) mt.textContent = '發表新文章';
  const sb = document.getElementById('cp-submit-btn');
  if (sb) sb.textContent = '發布文章至討論區';

  const cpNick = document.getElementById('cp-nickname');
  if (cpNick) cpNick.value = state.memberProfile?.name || 'UAENA';
  const tc = document.getElementById('cp-title-count');
  if (tc) tc.textContent = '0 / 50';
  document.getElementById('compose-modal')?.classList.remove('hidden');
  refreshIcons();
}

function openEditOwnPost(postId) {
  if (!requireMemberLogin('編輯文章')) return;
  const p = state.forumAllPosts.find((x) => x.id === postId);
  if (!p || !isOwnerOfRecord(p)) {
    showToast('只有發文者本人或站長可以編輯', 'error');
    return;
  }
  composeEditPostId = p.id;
  composeImageBase64 = '';
  composeImageCleared = false;

  const mt = document.getElementById('cp-modal-title');
  if (mt) mt.textContent = '編輯文章';
  const sb = document.getElementById('cp-submit-btn');
  if (sb) sb.textContent = '儲存文章修改';

  document.getElementById('cp-board').value = normalizeBoardName(p.board);
  const cpSessEl = document.getElementById('cp-session');
  if (cpSessEl) {
    const rawSess = p.session || '高雄＋台北全勤';
    if (![...cpSessEl.options].some((o) => o.value === rawSess)) {
      const opt = document.createElement('option');
      opt.value = rawSess;
      opt.textContent = rawSess;
      cpSessEl.appendChild(opt);
    }
    cpSessEl.value = rawSess;
  }
  const cpNick = document.getElementById('cp-nickname');
  if (cpNick) cpNick.value = state.memberProfile?.name || p.authorName || 'UAENA';
  document.getElementById('cp-title').value = p.title || '';
  document.getElementById('cp-content').value = p.content || '';
  const tc = document.getElementById('cp-title-count');
  if (tc) tc.textContent = `${String(p.title || '').length} / 50`;

  const imgPrev = document.getElementById('cp-image-preview');
  const imgWrap = document.getElementById('cp-image-preview-wrap');
  const curImg = safeUrl(p.imageUrl, '');
  if (imgPrev && imgWrap) {
    if (curImg) {
      imgPrev.src = curImg;
      imgWrap.classList.remove('hidden');
    } else {
      imgPrev.src = '';
      imgWrap.classList.add('hidden');
    }
  }
  const fi = document.getElementById('cp-image-input');
  if (fi) fi.value = '';
  document.getElementById('compose-modal')?.classList.remove('hidden');
  refreshIcons();
}

function closeComposeModal() {
  composeEditPostId = '';
  document.getElementById('compose-modal')?.classList.add('hidden');
}

async function handleForumImageUpload(e) {
  const file = e.target?.files?.[0];
  if (!file) return;
  try {
    composeImageBase64 = await compressImage(file, 800, 0.72, 300000);
    composeImageCleared = false;
    const preview = document.getElementById('cp-image-preview');
    if (preview) preview.src = composeImageBase64;
    document.getElementById('cp-image-preview-wrap')?.classList.remove('hidden');
  } catch {
    showToast('圖片處理失敗，請更換檔案', 'error');
  }
}

function clearForumImage() {
  composeImageBase64 = '';
  composeImageCleared = true;
  const input = document.getElementById('cp-image-input');
  if (input) input.value = '';
  document.getElementById('cp-image-preview-wrap')?.classList.add('hidden');
}

async function submitNewPost(e) {
  e.preventDefault();
  if (!requireMemberLogin(composeEditPostId ? '編輯文章' : '發表文章')) return;

  const isEdit = Boolean(composeEditPostId);
  if (!isEdit) {
    if (isUploadsBlocked()) {
      showToast('站長目前已暫停開放發文，請稍後再試', 'error');
      return;
    }
    const cd = checkCooldown('post_create', SITE_OPTIONS.COOLDOWN_POST_SEC);
    if (!cd.allowed) {
      showToast(`發文太頻繁，請等待 ${cd.remaining} 秒後再試`);
      return;
    }
  }

  const title = (document.getElementById('cp-title')?.value || '').trim();
  const content = (document.getElementById('cp-content')?.value || '').trim();
  if (!title || !content) return;

  const authorName = state.memberProfile?.name || 'UAENA';

  const btn = document.getElementById('cp-submit-btn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = isEdit ? '儲存中...' : '發布中...';
  }

  try {
    if (isEdit) {
      const targetId = composeEditPostId;
      const orig = state.forumAllPosts.find((x) => x.id === targetId);
      if (!orig || !isOwnerOfRecord(orig)) {
        showToast('無權限編輯此文章', 'error');
        return;
      }
      let nextImageUrl = orig.imageUrl || '';
      if (composeImageBase64) nextImageUrl = await uploadImageIfEnabled(composeImageBase64, 'posts', 'post');
      else if (composeImageCleared) nextImageUrl = '';

      const patch = {
        board: document.getElementById('cp-board')?.value || '應援物討論',
        session: document.getElementById('cp-session')?.value || '',
        authorName,
        isAnonymous: false,
        title,
        content,
        tags: [],
        imageUrl: nextImageUrl
      };

      if (state.firebaseReady && !String(targetId).startsWith('fp-local-')) {
        await ownerUpdateDoc('posts', targetId, patch);
        const idx = state.forumRemotePosts.findIndex((x) => x.id === targetId);
        if (idx >= 0) state.forumRemotePosts[idx] = { ...state.forumRemotePosts[idx], ...patch };
      } else {
        const localList = getLS(LS_KEYS.forumFallbackPosts, []);
        const idx = localList.findIndex((x) => x.id === targetId);
        if (idx >= 0) localList[idx] = { ...localList[idx], ...patch };
        if (!setLS(LS_KEYS.forumFallbackPosts, localList)) {
          throw new Error('瀏覽器本地儲存空間已滿，請先清空部分資料或更換較小的圖片');
        }
        state.forumRemotePosts = localList;
      }

      refreshForumAll();
      renderForumBoards();
      if (state.currentPostId === targetId) renderCurrentPostModal();
      closeComposeModal();
      showToast('已更新文章內容！', 'success');
      return;
    }

    const finalImageUrl = composeImageBase64
      ? await uploadImageIfEnabled(composeImageBase64, 'posts', 'post')
      : '';

    const newPost = {
      board: document.getElementById('cp-board')?.value || '應援物討論',
      title,
      content,
      authorName,
      isAnonymous: false,
      session: document.getElementById('cp-session')?.value || '',
      tags: [],
      memberId: state.memberProfile?.id || '',
      imageUrl: finalImageUrl
    };

    if (state.firebaseReady) {
      const createdId = await createPostDoc(newPost);
      state.forumRemotePosts = [
        {
          id: createdId,
          ...newPost,
          pinned: false,
          likes: 0,
          commentsCount: 0,
          views: 0,
          reports: 0,
          authorUid: state.currentUser?.uid || 'anon',
          createdAtMs: Date.now()
        },
        ...state.forumRemotePosts
      ];
      refreshForumAll();
    } else {
      const localList = getLS(LS_KEYS.forumFallbackPosts, []);
      localList.unshift({
        id: `fp-local-${Date.now()}`,
        ...newPost,
        pinned: false,
        likes: 0,
        commentsCount: 0,
        views: 0,
        reports: 0,
        authorUid: 'local',
        createdAtMs: Date.now()
      });
      if (!setLS(LS_KEYS.forumFallbackPosts, localList)) {
        throw new Error('瀏覽器本地儲存空間已滿，請先點「清空本地資料」或換較小的圖片');
      }
      state.forumRemotePosts = localList;
      refreshForumAll();
    }

    recordCooldown('post_create');

    document.getElementById('compose-form')?.reset();
    clearForumImage();
    const tc = document.getElementById('cp-title-count');
    if (tc) tc.textContent = '0 / 50';
    closeComposeModal();
    setForumSort('latest');
    renderForumBoards();
    renderForumFeed();
    showToast('文章已發布至討論區！💛', 'success');
  } catch (err) {
    console.error('Submit post failed:', err);
    const msg = err?.code === 'permission-denied'
      ? '雲端權限尚未開放作者編輯，請站長發布最新版 firestore.rules'
      : (err?.message || '操作失敗，請稍後再試');
    showToast(msg, 'error');
  } finally {
    if (btn) {
      btn.disabled = !isEdit && isUploadsBlocked();
      btn.textContent = composeEditPostId ? '儲存文章修改' : '發布文章至討論區';
    }
  }
}

function openConfirmDelete(id) {
  if (!requireMemberLogin('刪除文章')) return;
  openConfirmModal({
    title: '確定要刪除這篇文章嗎？',
    message: '刪除後將無法復原，底下的留言也會一併移除。',
    confirmText: '確認刪除',
    onConfirm: async () => {
      try {
        if (!String(id).startsWith('fp-local-')) {
          showToast('如需下架雲端文章，請使用「檢舉」通知站長處理', 'error');
          return;
        }
        const localList = getLS(LS_KEYS.forumFallbackPosts, []).filter((p) => p.id !== id);
        setLS(LS_KEYS.forumFallbackPosts, localList);
        removeLocalPostComments(id);
        state.forumRemotePosts = localList;
        refreshForumAll();
        closePostModal();
        showToast('已刪除文章');
      } catch (err) {
        console.error(err);
        showToast('刪除失敗，請稍後再試', 'error');
      }
    }
  });
}

window.setForumBoard = setForumBoard;
window.setForumTag = setForumTag;
window.setForumSort = setForumSort;
window.resetForumFilters = resetForumFilters;
const debouncedRenderForumFeed = debounce(() => { forumVisibleLimit = FORUM_PAGE_SIZE; renderForumFeed(); }, 180);
window.renderForumFeed = renderForumFeed;
window.debouncedRenderForumFeed = debouncedRenderForumFeed;
window.loadMoreForumPosts = loadMoreForumPosts;
window.toggleForumPostLike = toggleForumPostLike;
window.toggleForumPostSave = toggleForumPostSave;
window.openPostModal = openPostModal;
window.closePostModal = closePostModal;
window.shareCurrentPost = shareCurrentPost;
window.setForumCommentSort = setForumCommentSort;
window.replyToFloor = replyToFloor;
window.toggleCommentLike = toggleCommentLike;
window.loadForumComments = loadForumComments;
window.submitForumComment = submitForumComment;
window.startEditForumComment = startEditForumComment;
window.cancelEditForumComment = cancelEditForumComment;
window.saveEditForumComment = saveEditForumComment;
window.handleEditCommentKeydown = handleEditCommentKeydown;
window.confirmDeleteForumComment = confirmDeleteForumComment;
window.openForumImgLightbox = openForumImgLightbox;
window.openComposeModal = openComposeModal;
window.openEditOwnPost = openEditOwnPost;
window.closeComposeModal = closeComposeModal;
window.handleForumImageUpload = handleForumImageUpload;
window.clearForumImage = clearForumImage;
window.submitNewPost = submitNewPost;
window.openConfirmDelete = openConfirmDelete;

  _mods.forum = { refreshForumAll, renderForumBoards, setForumBoard, setForumTag, setForumSort, resetForumFilters, renderForumFeed, debouncedRenderForumFeed, loadMoreForumPosts, toggleForumPostLike, toggleForumPostSave, openPostModal, closePostModal, shareCurrentPost, setForumCommentSort, replyToFloor, toggleCommentLike, submitForumComment, startEditForumComment, cancelEditForumComment, saveEditForumComment, handleEditCommentKeydown, confirmDeleteForumComment, openForumImgLightbox, openComposeModal, openEditOwnPost, closeComposeModal, handleForumImageUpload, clearForumImage, submitNewPost, openConfirmDelete, renderCurrentPostModal };
})();
