// =========================================================================
// UAENA 討論區（看板分類、熱門/最新、搜尋篩選、最多 5 張附圖上傳與燈箱瀏覽、
//              文章編輯、B1/B2 樓層留言與 5/10 則分頁）
// 完全對齊頂層集合：posts、post_comments（相容舊版單圖 imageUrl 與新版 imageUrls）
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const { FORUM_BOARDS, SEED_FORUM_POSTS } = _mods.seedData;
  const {
    state,
    LS_KEYS,
    SITE_OPTIONS,
    IS_LOCAL_MODE,
    getLS,
    setLS,
    escapeHtml,
    escapeAttrJs,
    safeUrl,
    isMemberLoggedIn,
    isOwnerOfRecord,
    copyText,
    refreshIcons,
    debounce,
    showToast,
    compressImage,
    compressDataUrl,
    checkCooldown,
    recordCooldown,
    isUploadsBlocked,
    openConfirmModal,
    formatRelativeTime,
    formatMonthDayTime,
    getPostCommentCount,
    removeLocalPostComments
  } = _mods.state;
  const {
    adjustDocCounter,
    fetchPostCommentsOnce,
    createPostDoc,
    createPostCommentDoc,
    ownerUpdateDoc,
    ownerDeleteDoc,
    uploadImageIfEnabled,
    generateDocId,
    fetchPostImagesOnce,
    savePostImagesDoc
  } = _mods.firebase;
  const { requireMemberLogin } = _mods.member;

  const FORUM_MAX_IMAGES = 5;
  const FORUM_FEED_PAGE_SIZE = 5;
  const FORUM_IMAGE_MAX_CHARS_FIRESTORE = 140000; // 已拆至 post_images 且不雙寫封面，5 張最壞 700 KB（遠低於 1 MiB）
  const FORUM_IMAGE_MAX_CHARS_STORAGE = 450000;
  const FORUM_TOTAL_DATAURL_BUDGET = 800000;
  const FORUM_THUMB_MAX_WIDTH = 180;
  const FORUM_THUMB_QUALITY = 0.55;
  const FORUM_THUMB_MAX_CHARS = 14000;
  const POST_COMMENTS_CACHE_TTL_MS = 5 * 60 * 1000;
  const POST_COMMENTS_PAGE_SIZE_KEY = 'iu_post_comments_page_size_v1';
  const LEGACY_BOARD_MAP = { '世運交通住宿': '高雄交通住宿', '歌單閒聊': '閒聊心情' };

  const postCommentsCache = new Map();
  const postImagesCache = new Map();
  const loadingPostImageIds = new Set();
  let editingImagesLoading = false;
  let forumCurrentPage = 1;
  let lastForumQuery = '';
  let editingPostId = '';
  let composeImages = [];
  let isCompressingComposeImages = false;
  let lightboxImages = [];
  let lightboxIndex = 0;

  let activePostCommentReqId = 0;
  let editingPostCommentId = '';
  let savingPostCommentEdit = false;
  let postCommentsCurrentPage = 1;
  let postCommentsPageSize = (() => {
    const saved = Number(getLS(POST_COMMENTS_PAGE_SIZE_KEY, 5));
    return saved === 10 ? 10 : 5;
  })();

  function normalizeBoardName(board) {
    return LEGACY_BOARD_MAP[board] || board || '應援物討論';
  }

  function isCloudPost(postId) {
    return Boolean(
      state.firebaseReady
      && !IS_LOCAL_MODE
      && postId
      && !String(postId).startsWith('seed-')
      && !String(postId).startsWith('fp-local-')
    );
  }

  function isCloudPostComment(postId, commentId) {
    return Boolean(
      isCloudPost(postId)
      && commentId
      && !String(commentId).startsWith('pc-local-')
    );
  }

  function getInlinePostImages(post) {
    if (!post) return [];
    const urls = [];
    if (Array.isArray(post.imageUrls)) {
      post.imageUrls.forEach((u) => {
        const s = safeUrl(u, '');
        if (s && !urls.includes(s)) urls.push(s);
      });
    }
    const single = safeUrl(post.imageUrl, '');
    if (single && !urls.includes(single)) urls.unshift(single);
    return urls.slice(0, FORUM_MAX_IMAGES);
  }

  function getPostImages(post) {
    if (!post) return [];
    if (postImagesCache.has(post.id)) {
      const cached = postImagesCache.get(post.id);
      if (Array.isArray(cached) && cached.length) return cached.slice(0, FORUM_MAX_IMAGES);
    }
    const inline = getInlinePostImages(post);
    if (inline.length) return inline;
    // 本地測試模式：從分離儲存鍵讀取完整附圖
    if (!isCloudPost(post.id) && post.imagesSplit) {
      const map = getLS(LS_KEYS.forumFallbackPostImages, {});
      const arr = Array.isArray(map[post.id]) ? map[post.id].map((u) => safeUrl(u, '')).filter(Boolean).slice(0, FORUM_MAX_IMAGES) : [];
      if (arr.length) {
        postImagesCache.set(post.id, arr);
        return arr.slice();
      }
    }
    return [];
  }

  function getPostCoverThumb(post) {
    if (!post) return '';
    const thumb = safeUrl(post.thumbUrl, '');
    if (thumb) return thumb;
    const inline = getInlinePostImages(post);
    return inline[0] || '';
  }

  function getPostImageCount(post) {
    if (!post) return 0;
    const inline = getInlinePostImages(post);
    if (Number.isFinite(Number(post.imageCount)) && Number(post.imageCount) >= 0 && (post.imagesSplit || inline.length === 0)) {
      return Number(post.imageCount);
    }
    if (postImagesCache.has(post.id)) {
      return postImagesCache.get(post.id).length;
    }
    return inline.length;
  }

  async function ensurePostFullImagesLoaded(post, force = false) {
    if (!post || !post.id) return [];
    if (!post.imagesSplit) return getPostImages(post);
    if (!force && postImagesCache.has(post.id)) return postImagesCache.get(post.id);
    if (!isCloudPost(post.id)) {
      const map = getLS(LS_KEYS.forumFallbackPostImages, {});
      const arr = Array.isArray(map[post.id]) ? map[post.id].map((u) => safeUrl(u, '')).filter(Boolean).slice(0, FORUM_MAX_IMAGES) : [];
      postImagesCache.set(post.id, arr);
      return arr;
    }
    if (loadingPostImageIds.has(post.id) && !force) return getPostImages(post);
    loadingPostImageIds.add(post.id);
    try {
      const urls = await fetchPostImagesOnce(post.id, { expectedUpdatedAtMs: Number(post.imagesUpdatedAtMs || 0), force });
      const safeUrls = urls.map((u) => safeUrl(u, '')).filter(Boolean).slice(0, FORUM_MAX_IMAGES);
      postImagesCache.set(post.id, safeUrls);
      return safeUrls;
    } catch (err) {
      console.warn('post_images fetch error:', err);
      return getPostImages(post);
    } finally {
      loadingPostImageIds.delete(post.id);
    }
  }

  function getBasePosts() {
    const base = Array.isArray(state.forumRemotePosts) ? state.forumRemotePosts : [];
    return state.siteConfig?.showSeedPosts ? [...base, ...SEED_FORUM_POSTS] : [...base];
  }

  function buildPageNumbers(current, total) {
    if (total <= 7) {
      const arr = [];
      for (let i = 1; i <= total; i += 1) arr.push(i);
      return arr;
    }
    if (current <= 3) return [1, 2, 3, 4, '...', total];
    if (current >= total - 2) return [1, '...', total - 3, total - 2, total - 1, total];
    return [1, '...', current - 1, current, current + 1, '...', total];
  }

  function calcHotScore(p) {
    return Number(p.likes || 0) + getPostCommentCount(p);
  }

  function refreshForumAll() {
    state.forumAllPosts = getBasePosts();
    renderForumBoards();
    renderForumFeed();
    if (state.currentPostId) {
      const exists = state.forumAllPosts.some((p) => p.id === state.currentPostId);
      if (!exists) closePostModal();
      else renderCurrentPostModal();
    }
  }

  // -----------------------------------------------------------------------
  // 看板分類、排序、搜尋與文章列表
  // -----------------------------------------------------------------------
  function renderForumBoards() {
    const desktopWrap = document.getElementById('forum-desktop-boards');
    const mobileWrap = document.getElementById('forum-mobile-boards');
    const boards = Array.isArray(FORUM_BOARDS) ? FORUM_BOARDS : [];

    const countByBoard = new Map();
    state.forumAllPosts.forEach((p) => {
      const bn = normalizeBoardName(p.board);
      countByBoard.set(bn, (countByBoard.get(bn) || 0) + 1);
    });

    if (desktopWrap) {
      desktopWrap.innerHTML = boards.map((b) => {
        const active = state.forumBoard === b.id;
        const cnt = b.id === 'all'
          ? state.forumAllPosts.length
          : (b.id === 'saved'
            ? state.forumAllPosts.filter((p) => state.forumSavedPosts.has(p.id)).length
            : (countByBoard.get(b.id) || 0));
        return `
          <button type="button" onclick="setForumBoard('${escapeAttrJs(b.id)}')" class="w-full px-3 py-2 rounded-xl flex items-center justify-between gap-2 transition hover:opacity-85 ${active ? 'board-item-active' : ''}" style="${active ? '' : 'color: var(--text-main);'}">
            <span class="flex items-center gap-2 min-w-0">
              <i data-lucide="${escapeHtml(b.icon || 'message-circle')}" class="w-4 h-4 shrink-0" style="color: ${active ? 'var(--primary)' : (b.color || 'var(--text-muted)')};"></i>
              <span class="truncate">${escapeHtml(b.name)}</span>
            </span>
            <span class="text-[11px] font-mono-code opacity-70 shrink-0">${cnt}</span>
          </button>
        `;
      }).join('');
    }

    if (mobileWrap) {
      mobileWrap.innerHTML = boards.map((b) => {
        const active = state.forumBoard === b.id;
        return `
          <button type="button" onclick="setForumBoard('${escapeAttrJs(b.id)}')" class="shrink-0 px-3 py-1.5 rounded-full text-xs border transition inline-flex items-center gap-1 ${active ? 'pill-active font-bold shadow-sm' : 'bg-white hover:opacity-85'}" style="${active ? '' : 'border-color: var(--border-subtle); color: var(--text-main);'}">
            <span>${escapeHtml(b.name)}</span>
          </button>
        `;
      }).join('');
    }
    const hintEl = document.getElementById('forum-desktop-cloud-hint');
    if (hintEl) {
      if (!IS_LOCAL_MODE && state.forumHasMoreCloud) {
        hintEl.textContent = `為節省流量，目前已先載入最新 ${state.forumRemotePosts.length} 篇文章（不含大圖）；點下方可再載入較舊文章。`;
        hintEl.classList.remove('hidden');
      } else {
        hintEl.classList.add('hidden');
        hintEl.textContent = '';
      }
    }
    refreshIcons();
  }

  function syncForumSortUI() {
    const hotBtn = document.getElementById('forum-sort-hot');
    const latBtn = document.getElementById('forum-sort-latest');
    const isLatest = state.forumSort === 'latest';
    if (hotBtn) {
      hotBtn.classList.toggle('forum-tab-active', !isLatest);
      hotBtn.style.color = !isLatest ? '' : 'var(--text-muted)';
    }
    if (latBtn) {
      latBtn.classList.toggle('forum-tab-active', isLatest);
      latBtn.style.color = isLatest ? '' : 'var(--text-muted)';
    }
  }

  function setForumBoard(boardId) {
    state.forumBoard = boardId || 'all';
    if (state.forumBoard === 'all') {
      state.forumSort = 'latest';
      syncForumSortUI();
    }
    forumCurrentPage = 1;
    renderForumBoards();
    renderForumFeed();
  }

  function setForumSort(mode) {
    state.forumSort = mode === 'latest' ? 'latest' : 'hot';
    syncForumSortUI();
    forumCurrentPage = 1;
    renderForumFeed();
  }

  function filterByForumTag(tag) {
    state.forumTag = state.forumTag === tag ? '' : String(tag || '');
    forumCurrentPage = 1;
    renderForumFeed();
  }

  function resetForumFilters() {
    state.forumBoard = 'all';
    state.forumSort = 'latest';
    syncForumSortUI();
    state.forumTag = '';
    const si = document.getElementById('forum-search-input');
    if (si) si.value = '';
    lastForumQuery = '';
    forumCurrentPage = 1;
    renderForumBoards();
    renderForumFeed();
  }

  function renderForumPagination(totalItems, totalPages, rangeStart, rangeEnd, hidePagination = false) {
    const wrap = document.getElementById('forum-load-more-wrap');
    if (!wrap) return;
    if (hidePagination || totalItems <= FORUM_FEED_PAGE_SIZE || totalPages <= 1) {
      wrap.innerHTML = '';
      wrap.classList.add('hidden');
      return;
    }
    const prevDisabled = forumCurrentPage <= 1;
    const nextDisabled = forumCurrentPage >= totalPages;
    const pages = buildPageNumbers(forumCurrentPage, totalPages);

    const pageBtns = pages.map((p) => {
      if (p === '...') {
        return `<span class="px-1.5 py-1 text-xs font-bold select-none" style="color: var(--text-muted);">…</span>`;
      }
      const active = p === forumCurrentPage;
      return `<button type="button" onclick="goToForumPage(${p})" ${active ? 'aria-current="page"' : ''} class="min-w-[34px] h-8 px-2.5 rounded-xl text-xs font-bold border transition ${active ? 'pill-active shadow-sm' : 'bg-white hover:opacity-85'}" style="${active ? '' : 'border-color: var(--border-subtle); color: var(--secondary);'}">${p}</button>`;
    }).join('');

    const rangeText = rangeStart === rangeEnd
      ? `顯示第 ${rangeStart} 篇`
      : `顯示第 ${rangeStart}–${rangeEnd} 篇`;

    wrap.innerHTML = `
      <nav id="forum-pagination" aria-label="討論文章分頁" class="pt-2 flex flex-col items-center gap-2">
        <div class="flex flex-wrap items-center justify-center gap-1.5">
          <button type="button" onclick="goToForumPage(${forumCurrentPage - 1})" ${prevDisabled ? 'disabled' : ''} class="h-8 px-3 rounded-xl text-xs font-bold border bg-white inline-flex items-center gap-1 transition hover:opacity-85 disabled:opacity-40 disabled:cursor-not-allowed" style="border-color: var(--border-subtle); color: var(--secondary);">
            <i data-lucide="chevron-left" class="w-3.5 h-3.5"></i><span>上一頁</span>
          </button>
          ${pageBtns}
          <button type="button" onclick="goToForumPage(${forumCurrentPage + 1})" ${nextDisabled ? 'disabled' : ''} class="h-8 px-3 rounded-xl text-xs font-bold border bg-white inline-flex items-center gap-1 transition hover:opacity-85 disabled:opacity-40 disabled:cursor-not-allowed" style="border-color: var(--border-subtle); color: var(--secondary);">
            <span>下一頁</span><i data-lucide="chevron-right" class="w-3.5 h-3.5"></i>
          </button>
        </div>
        <p class="text-[11px]" style="color: var(--text-muted);">第 ${forumCurrentPage} / ${totalPages} 頁・${rangeText}，共 ${totalItems} 篇</p>
      </nav>
    `;
    wrap.classList.remove('hidden');
  }

  function goToForumPage(page) {
    if (state.forumBoard === 'all') return;
    const next = Number(page);
    if (!Number.isFinite(next)) return;
    const target = Math.max(1, Math.floor(next));
    if (target === forumCurrentPage) return;
    forumCurrentPage = target;
    renderForumFeed();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderForumCloudMoreBar(hasSearchOrFilter = false) {
    const bar = document.getElementById('forum-cloud-more-bar');
    if (!bar) return;
    if (IS_LOCAL_MODE || !state.forumHasMoreCloud) {
      bar.innerHTML = '';
      bar.classList.add('hidden');
      return;
    }
    const shouldShow = state.forumBoard !== 'all' || hasSearchOrFilter || state.forumSort === 'hot';
    if (!shouldShow) {
      bar.innerHTML = '';
      bar.classList.add('hidden');
      return;
    }
    bar.innerHTML = `
      <div class="rounded-2xl px-4 py-3 theme-soft text-xs flex flex-wrap items-center justify-center gap-2">
        <span style="color: var(--text-muted);">已先載入最新 <strong>${state.forumRemotePosts.length}</strong> 篇以節省流量</span>
        <button type="button" onclick="loadMoreCloudForumPosts()" class="px-3 py-1.5 rounded-xl bg-white border font-bold hover:opacity-85 transition" style="border-color: var(--border-subtle); color: var(--secondary);">載入較舊 (+20 篇)</button>
        <button type="button" onclick="loadAllCloudForumPosts()" class="px-3 py-1.5 rounded-xl border font-bold hover:opacity-85 transition" style="border-color: var(--primary); color: var(--primary); background-color: var(--bg-paper);">載入全部</button>
      </div>
    `;
    bar.classList.remove('hidden');
  }

  function renderForumFeed() {
    syncForumSortUI();
    const listWrap = document.getElementById('forum-post-list');
    const emptyEl = document.getElementById('forum-empty-state');
    const filterBar = document.getElementById('forum-active-filter-bar');
    const clearBtn = document.getElementById('forum-clear-filter-btn');
    if (!listWrap) return;

    const q = (document.getElementById('forum-search-input')?.value || '').trim().toLowerCase();
    if (q !== lastForumQuery) {
      forumCurrentPage = 1;
      lastForumQuery = q;
    }
    const hasFilter = state.forumBoard !== 'all' || Boolean(state.forumTag) || Boolean(q);
    clearBtn?.classList.toggle('hidden', !hasFilter);

    if (filterBar) {
      if (state.forumTag || state.forumBoard !== 'all') {
        const parts = [];
        if (state.forumBoard === 'saved') parts.push('我的收藏');
        else if (state.forumBoard !== 'all') parts.push(`看板：${escapeHtml(state.forumBoard)}`);
        if (state.forumTag) parts.push(`標籤：#${escapeHtml(state.forumTag)}`);
        filterBar.innerHTML = `<span>目前篩選：<strong>${parts.join(' · ')}</strong></span><button type="button" onclick="resetForumFilters()" class="underline font-semibold" style="color: var(--primary);">清除</button>`;
        filterBar.classList.remove('hidden');
      } else {
        filterBar.classList.add('hidden');
        filterBar.innerHTML = '';
      }
    }

    const filtered = state.forumAllPosts.filter((p) => {
      if (state.forumBoard === 'saved') {
        if (!state.forumSavedPosts.has(p.id)) return false;
      } else if (state.forumBoard !== 'all') {
        if (normalizeBoardName(p.board) !== state.forumBoard) return false;
      }
      if (state.forumTag) {
        const tags = Array.isArray(p.tags) ? p.tags : [];
        if (!tags.includes(state.forumTag)) return false;
      }
      if (q) {
        const hay = [p.title, p.content, p.authorName, p.board, normalizeBoardName(p.board), p.session, ...(p.tags || [])].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
      if (pinDiff !== 0) return pinDiff;
      if (state.forumSort === 'latest') {
        return Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0);
      }
      const hotDiff = calcHotScore(b) - calcHotScore(a);
      if (hotDiff !== 0) return hotDiff;
      return Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0);
    });

    const isTopFeedBoard = state.forumBoard === 'all';
    if (!filtered.length) {
      forumCurrentPage = 1;
      listWrap.innerHTML = '';
      listWrap.classList.add('hidden');
      emptyEl?.classList.remove('hidden');
      renderForumPagination(0, 1, 0, 0, isTopFeedBoard);
      renderForumCloudMoreBar(Boolean(q || state.forumTag || state.forumBoard !== 'all'));
      return;
    }

    listWrap.classList.remove('hidden');
    emptyEl?.classList.add('hidden');

    const totalItems = filtered.length;
    const totalPages = isTopFeedBoard ? 1 : Math.max(1, Math.ceil(totalItems / FORUM_FEED_PAGE_SIZE));
    if (isTopFeedBoard) forumCurrentPage = 1;
    if (forumCurrentPage > totalPages) forumCurrentPage = totalPages;
    if (forumCurrentPage < 1) forumCurrentPage = 1;
    const startIdx = isTopFeedBoard ? 0 : (forumCurrentPage - 1) * FORUM_FEED_PAGE_SIZE;
    const visible = filtered.slice(startIdx, startIdx + FORUM_FEED_PAGE_SIZE);
    listWrap.innerHTML = visible.map((p) => {
      const safeId = escapeAttrJs(p.id);
      const boardName = normalizeBoardName(p.board);
      const avatarTxt = String(p.authorName || 'U').slice(0, 1).toUpperCase();
      const cover = getPostCoverThumb(p);
      const imgCount = getPostImageCount(p);
      const extraImgCount = imgCount > 1 ? imgCount - 1 : 0;
      const liked = state.forumLikedPosts.has(p.id);
      const saved = state.forumSavedPosts.has(p.id);
      const cmtCount = getPostCommentCount(p);

      return `
        <article class="forum-post-item p-4 hover:bg-[#FAF3FB]/55 transition cursor-pointer" onclick="openPostModal('${safeId}')">
          <div class="flex items-start gap-3">
            <div class="flex-1 min-w-0 space-y-1.5">
              <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span class="w-5 h-5 rounded-full text-white text-[10px] font-bold flex items-center justify-center shrink-0" style="background-color: var(--primary);">${escapeHtml(avatarTxt)}</span>
                <span class="font-semibold truncate" style="color: var(--text-main);">${escapeHtml(p.authorName || '匿名 UAENA')}</span>
                <span style="color: var(--text-muted);">·</span>
                <span class="px-1.5 py-0.5 rounded-md font-semibold theme-soft" style="color: var(--primary);">${escapeHtml(boardName)}</span>
                ${p.session ? `<span class="px-1.5 py-0.5 rounded-md font-medium bg-gray-100 text-gray-700">${escapeHtml(p.session)}</span>` : ''}
                ${p.pinned ? `<span class="pin-badge px-1.5 py-0.5 rounded-md font-bold">置頂</span>` : ''}
                <span class="text-[11px] shrink-0" style="color: var(--text-muted);">${formatRelativeTime(p.createdAtMs)}</span>
              </div>
              <h3 class="font-serif-tc font-bold text-sm sm:text-base leading-snug line-clamp-2" style="color: var(--secondary);">${escapeHtml(p.title || '未命名文章')}</h3>
              <p class="text-xs leading-relaxed line-clamp-2 break-words" style="color: var(--text-muted);">${escapeHtml(p.content || '')}</p>
              <div class="flex items-center gap-4 pt-1 text-[11px]" style="color: var(--text-muted);" onclick="event.stopPropagation()">
                <button type="button" onclick="toggleLikePost('${safeId}')" class="inline-flex items-center gap-1 hover:opacity-80 ${liked ? 'font-bold text-rose-600' : ''}">
                  <i data-lucide="heart" class="w-3.5 h-3.5" ${liked ? 'fill="currentColor"' : ''}></i><span>${Number(p.likes || 0)}</span>
                </button>
                <button type="button" onclick="openPostModal('${safeId}')" class="inline-flex items-center gap-1 hover:opacity-80">
                  <i data-lucide="message-circle" class="w-3.5 h-3.5"></i><span>${cmtCount}</span>
                </button>
                <button type="button" onclick="toggleSavePost('${safeId}')" class="inline-flex items-center gap-1 hover:opacity-80 ml-auto ${saved ? 'font-bold' : ''}" style="${saved ? 'color: var(--primary);' : ''}" title="${saved ? '取消收藏' : '收藏文章'}">
                  <i data-lucide="${saved ? 'bookmark-check' : 'bookmark'}" class="w-3.5 h-3.5"></i>
                </button>
              </div>
            </div>
            ${cover ? `
              <div class="relative w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden shrink-0 border bg-gray-100" style="border-color: var(--border-subtle);">
                <img src="${cover}" alt="" class="w-full h-full object-cover" loading="lazy" decoding="async" />
                ${extraImgCount > 0 ? `<span class="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-md bg-black/65 text-white text-[10px] font-bold leading-none shadow">+${extraImgCount}</span>` : ''}
              </div>
            ` : ''}
          </div>
        </article>
      `;
    }).join('');

    renderForumPagination(totalItems, totalPages, startIdx + 1, startIdx + visible.length, isTopFeedBoard);
    renderForumCloudMoreBar(Boolean(q || state.forumTag));
    refreshIcons();
  }

  // -----------------------------------------------------------------------
  // 多圖上傳與預覽（最多 5 張）
  // -----------------------------------------------------------------------
  function syncComposeImageUI() {
    const wrap = document.getElementById('cp-image-preview-wrap');
    const cntEl = document.getElementById('cp-image-count');
    const clearBtn = document.getElementById('cp-image-clear-btn');
    const pickBtn = document.getElementById('cp-image-pick-btn');
    const count = composeImages.length;

    if (cntEl) cntEl.textContent = `${count} / ${FORUM_MAX_IMAGES}`;
    clearBtn?.classList.toggle('hidden', count === 0);

    if (pickBtn) {
      const full = count >= FORUM_MAX_IMAGES;
      pickBtn.disabled = full || isCompressingComposeImages;
      const span = pickBtn.querySelector('span');
      if (span) {
        if (isCompressingComposeImages) span.textContent = '壓縮處理中...';
        else if (full) span.textContent = '已達上限 5 張';
        else span.textContent = count > 0 ? '新增圖片' : '選擇圖片';
      }
    }

    if (!wrap) return;
    if (count === 0) {
      wrap.innerHTML = '';
      wrap.classList.add('hidden');
      return;
    }

    wrap.classList.remove('hidden');
    wrap.innerHTML = composeImages.map((src, idx) => {
      const safeSrc = safeUrl(src, '');
      return `
        <div class="relative aspect-square rounded-xl border bg-gray-50 overflow-hidden group" style="border-color: var(--border-subtle);">
          <img src="${safeSrc}" alt="附圖 ${idx + 1}" class="w-full h-full object-cover" />
          ${idx === 0
            ? `<span class="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/65 text-white text-[9px] font-bold leading-none">封面</span>`
            : `<span class="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/55 text-white text-[9px] font-bold leading-none">${idx + 1}</span>`}
          <button type="button" onclick="removeForumImageAt(${idx})" class="absolute top-1 right-1 w-5 h-5 rounded-full bg-gray-900/85 hover:bg-red-600 text-white text-xs leading-none flex items-center justify-center shadow transition" aria-label="移除第 ${idx + 1} 張圖片">×</button>
        </div>
      `;
    }).join('');
    refreshIcons(wrap);
  }

  async function handleForumImageUpload(e) {
    const input = e?.target;
    const files = Array.from(input?.files || []);
    if (!files.length) return;

    const remaining = FORUM_MAX_IMAGES - composeImages.length;
    if (remaining <= 0) {
      showToast(`每篇文章最多只能上傳 ${FORUM_MAX_IMAGES} 張圖片`, 'error');
      if (input) input.value = '';
      return;
    }

    const picked = files.slice(0, remaining);
    if (files.length > remaining) {
      showToast(`最多只能上傳 ${FORUM_MAX_IMAGES} 張圖片，已自動保留前 ${remaining} 張`, 'error');
    }

    const perImageMaxChars = SITE_OPTIONS.USE_STORAGE ? FORUM_IMAGE_MAX_CHARS_STORAGE : FORUM_IMAGE_MAX_CHARS_FIRESTORE;
    const maxWidth = SITE_OPTIONS.USE_STORAGE ? 1200 : 880;
    const quality = SITE_OPTIONS.USE_STORAGE ? 0.82 : 0.72;

    isCompressingComposeImages = true;
    syncComposeImageUI();

    let added = 0;
    try {
      // 逐張壓縮，避免手機同時解碼多張高解析度圖片導致記憶體爆掉
      for (let i = 0; i < picked.length; i += 1) {
        const file = picked[i];
        if (!file.type || !file.type.startsWith('image/')) {
          showToast(`略過非圖片檔案：${file.name || '未知檔案'}`, 'error');
          continue;
        }
        if (file.size > 15 * 1024 * 1024) {
          showToast(`檔案過大（超過 15 MB）：${file.name}`, 'error');
          continue;
        }
        try {
          const dataUrl = await compressImage(file, maxWidth, quality, perImageMaxChars);
          if (!SITE_OPTIONS.USE_STORAGE) {
            const currentBytes = composeImages.reduce((acc, u) => acc + (u.startsWith('data:') ? u.length : 0), 0);
            if (currentBytes + dataUrl.length > FORUM_TOTAL_DATAURL_BUDGET) {
              showToast('總圖片容量接近上限，請移除部分圖片或換較小的圖片', 'error');
              break;
            }
          }
          composeImages.push(dataUrl);
          added += 1;
        } catch (imgErr) {
          console.warn('Forum image compress failed:', imgErr);
          showToast(`圖片處理失敗：${file.name || '請換一張試試'}`, 'error');
        }
      }
      if (added > 0) {
        showToast(`已新增 ${added} 張圖片（目前 ${composeImages.length} / ${FORUM_MAX_IMAGES}）`, 'success');
      }
    } finally {
      isCompressingComposeImages = false;
      if (input) input.value = '';
      syncComposeImageUI();
    }
  }

  function removeForumImageAt(idx) {
    const i = Number(idx);
    if (!Number.isInteger(i) || i < 0 || i >= composeImages.length) return;
    composeImages.splice(i, 1);
    syncComposeImageUI();
  }

  function clearForumImage() {
    composeImages = [];
    const input = document.getElementById('cp-image-input');
    if (input) input.value = '';
    syncComposeImageUI();
  }

  // -----------------------------------------------------------------------
  // 發文與編輯文章（#compose-modal）
  // -----------------------------------------------------------------------
  function openComposeModal() {
    if (!requireMemberLogin('發表討論文章')) return;
    editingPostId = '';
    composeImages = [];

    const titleEl = document.getElementById('cp-modal-title');
    const boardEl = document.getElementById('cp-board');
    const sessionEl = document.getElementById('cp-session');
    const nickEl = document.getElementById('cp-nickname');
    const cpTitle = document.getElementById('cp-title');
    const cpTitleCnt = document.getElementById('cp-title-count');
    const cpContent = document.getElementById('cp-content');
    const pausedEl = document.getElementById('cp-paused-notice');
    const submitBtn = document.getElementById('cp-submit-btn');

    if (titleEl) titleEl.textContent = '發表新文章';
    if (boardEl && state.forumBoard !== 'all' && state.forumBoard !== 'saved') {
      boardEl.value = state.forumBoard;
    }
    if (sessionEl) sessionEl.value = '高雄＋台北全勤';
    if (nickEl) nickEl.value = state.memberProfile?.name || 'UAENA';
    if (cpTitle) cpTitle.value = '';
    if (cpTitleCnt) cpTitleCnt.textContent = '0 / 50';
    if (cpContent) cpContent.value = '';

    const blocked = isUploadsBlocked();
    pausedEl?.classList.toggle('hidden', !blocked);
    if (submitBtn) {
      submitBtn.disabled = blocked;
      submitBtn.textContent = '發布文章至討論區';
    }

    syncComposeImageUI();
    document.getElementById('compose-modal')?.classList.remove('hidden');
    refreshIcons();
  }

  function openEditOwnPost(postId) {
    if (!requireMemberLogin('編輯文章')) return;
    const p = state.forumAllPosts.find((x) => x.id === postId);
    if (!p || !isOwnerOfRecord(p)) {
      showToast('只有作者本人或站長可以編輯此文章', 'error');
      return;
    }

    editingPostId = p.id;
    composeImages = getPostImages(p);
    const needsRemoteImgs = Boolean(p.imagesSplit && getPostImageCount(p) > 0 && !postImagesCache.has(p.id));

    const titleEl = document.getElementById('cp-modal-title');
    const boardEl = document.getElementById('cp-board');
    const sessionEl = document.getElementById('cp-session');
    const nickEl = document.getElementById('cp-nickname');
    const cpTitle = document.getElementById('cp-title');
    const cpTitleCnt = document.getElementById('cp-title-count');
    const cpContent = document.getElementById('cp-content');
    const pausedEl = document.getElementById('cp-paused-notice');
    const submitBtn = document.getElementById('cp-submit-btn');

    if (titleEl) titleEl.textContent = '編輯討論文章';
    if (boardEl) boardEl.value = normalizeBoardName(p.board);
    if (sessionEl && p.session) sessionEl.value = p.session;
    if (nickEl) nickEl.value = state.memberProfile?.name || p.authorName || 'UAENA';
    if (cpTitle) cpTitle.value = String(p.title || '');
    if (cpTitleCnt) cpTitleCnt.textContent = `${String(p.title || '').length} / 50`;
    if (cpContent) cpContent.value = String(p.content || '');
    pausedEl?.classList.add('hidden');
    if (submitBtn) {
      submitBtn.disabled = needsRemoteImgs;
      submitBtn.textContent = needsRemoteImgs ? '載入原圖中...' : '儲存文章修改';
    }

    syncComposeImageUI();
    document.getElementById('compose-modal')?.classList.remove('hidden');
    refreshIcons();

    if (needsRemoteImgs) {
      editingImagesLoading = true;
      ensurePostFullImagesLoaded(p, false).then((fullUrls) => {
        if (editingPostId !== p.id) return;
        composeImages = fullUrls.slice(0, FORUM_MAX_IMAGES);
        syncComposeImageUI();
      }).finally(() => {
        editingImagesLoading = false;
        if (editingPostId === p.id && submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = '儲存文章修改';
        }
      });
    }
  }

  function closeComposeModal() {
    editingPostId = '';
    composeImages = [];
    const input = document.getElementById('cp-image-input');
    if (input) input.value = '';
    syncComposeImageUI();
    document.getElementById('compose-modal')?.classList.add('hidden');
  }

  async function submitNewPost(e) {
    e.preventDefault();
    if (!requireMemberLogin(editingPostId ? '編輯文章' : '發表文章')) return;
    if (isCompressingComposeImages || editingImagesLoading) {
      showToast(editingImagesLoading ? '原圖仍在載入中，請稍候再儲存' : '圖片仍在壓縮處理中，請稍候再送出');
      return;
    }

    const isEditing = Boolean(editingPostId);
    if (!isEditing) {
      if (isUploadsBlocked()) {
        showToast('站長目前已暫停開放發文，請稍後再試', 'error');
        return;
      }
      const cd = checkCooldown('forum_post', SITE_OPTIONS.COOLDOWN_POST_SEC);
      if (!cd.allowed) {
        showToast(`發文太快囉，請等待 ${cd.remaining} 秒後再送出`);
        return;
      }
    }

    const board = (document.getElementById('cp-board')?.value || '應援物討論').trim();
    const session = (document.getElementById('cp-session')?.value || '').trim();
    const title = (document.getElementById('cp-title')?.value || '').trim();
    const content = (document.getElementById('cp-content')?.value || '').trim();
    if (!title || !content) {
      showToast('請填寫文章標題與內文', 'error');
      return;
    }

    const btn = document.getElementById('cp-submit-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = composeImages.length > 0 ? '上傳圖片與儲存中...' : (isEditing ? '儲存中...' : '發布中...');
    }

    try {
      const uploadedUrls = [];
      for (let i = 0; i < composeImages.slice(0, FORUM_MAX_IMAGES).length; i += 1) {
        const rawUrl = composeImages[i];
        const finalUrl = rawUrl.startsWith('data:image/')
          ? await uploadImageIfEnabled(rawUrl, 'posts', `post_${i + 1}`)
          : rawUrl;
        if (finalUrl) uploadedUrls.push(finalUrl);
      }

      if (!SITE_OPTIONS.USE_STORAGE) {
        const dataBytes = uploadedUrls.reduce((acc, u) => acc + (u.startsWith('data:') ? u.length : 0), 0);
        if (dataBytes > 900000) {
          throw new Error('附圖總容量超過單篇上限（1 MiB），請移除 1 張圖片或重新上傳較小的圖');
        }
      }

      const useSplitImages = !SITE_OPTIONS.USE_STORAGE;
      const thumbUrl = uploadedUrls.length > 0
        ? (useSplitImages
          ? await compressDataUrl(uploadedUrls[0], FORUM_THUMB_MAX_WIDTH, FORUM_THUMB_QUALITY, FORUM_THUMB_MAX_CHARS)
          : uploadedUrls[0])
        : '';
      const imagesUpdatedAtMs = Date.now();
      const authorName = state.memberProfile?.name || 'UAENA';
      const origPost = isEditing ? state.forumAllPosts.find((x) => x.id === editingPostId) : null;

      if (isEditing && origPost) {
        const patch = {
          board,
          session,
          authorName: origPost.authorName || authorName,
          isAnonymous: false,
          title,
          content,
          tags: Array.isArray(origPost.tags) ? origPost.tags : [],
          imageUrl: '', // 不再雙寫 imageUrl 與 imageUrls[0]
          imageUrls: useSplitImages ? [] : uploadedUrls,
          thumbUrl,
          imageCount: uploadedUrls.length,
          imagesSplit: useSplitImages && uploadedUrls.length > 0,
          imagesUpdatedAtMs
        };

        if (isCloudPost(editingPostId)) {
          if (useSplitImages && (uploadedUrls.length > 0 || origPost.imagesSplit)) {
            // 先寫入附圖文件再更新文章，確保無殘缺連結
            await savePostImagesDoc(editingPostId, uploadedUrls, {
              memberId: origPost.memberId || state.memberProfile?.id || '',
              imagesUpdatedAtMs,
              isUpdate: Boolean(origPost.imagesSplit)
            });
          }
          await ownerUpdateDoc('posts', editingPostId, patch);
          postImagesCache.set(editingPostId, uploadedUrls.slice());
          const idx = state.forumRemotePosts.findIndex((x) => x.id === editingPostId);
          if (idx >= 0) state.forumRemotePosts[idx] = { ...state.forumRemotePosts[idx], ...patch };
        } else {
          if (useSplitImages) {
            const imgMap = getLS(LS_KEYS.forumFallbackPostImages, {});
            if (uploadedUrls.length > 0) imgMap[editingPostId] = uploadedUrls;
            else delete imgMap[editingPostId];
            if (!setLS(LS_KEYS.forumFallbackPostImages, imgMap)) {
              throw new Error('瀏覽器本地儲存空間已滿，請刪除幾張圖片或清理本地資料');
            }
          }
          postImagesCache.set(editingPostId, uploadedUrls.slice());
          const list = getLS(LS_KEYS.forumFallbackPosts, []);
          const idx = list.findIndex((x) => x.id === editingPostId);
          if (idx >= 0) list[idx] = { ...list[idx], ...patch };
          if (!setLS(LS_KEYS.forumFallbackPosts, list)) {
            throw new Error('瀏覽器本地儲存空間已滿，請刪除幾張圖片或清理本地資料');
          }
          state.forumRemotePosts = list;
        }
        const savedId = editingPostId;
        closeComposeModal();
        refreshForumAll();
        if (state.currentPostId === savedId) renderCurrentPostModal();
        showToast('已更新文章內容與附圖！', 'success');
      } else {
        const createdAtMs = Date.now();
        const payload = {
          board,
          session,
          authorName,
          isAnonymous: false,
          memberId: state.memberProfile?.id || '',
          title,
          content,
          tags: [],
          imageUrl: '', // 不再雙寫 imageUrl 與 imageUrls[0]
          imageUrls: useSplitImages ? [] : uploadedUrls,
          thumbUrl,
          imageCount: uploadedUrls.length,
          imagesSplit: useSplitImages && uploadedUrls.length > 0,
          imagesUpdatedAtMs,
          createdAtMs
        };

        if (state.firebaseReady && !IS_LOCAL_MODE) {
          let createdId = '';
          if (useSplitImages && uploadedUrls.length > 0) {
            const preId = generateDocId('posts');
            // 先寫入附圖文件（若 rules 未發布會直接擋下，避免產生空圖文章）
            await savePostImagesDoc(preId, uploadedUrls, {
              memberId: state.memberProfile?.id || '',
              imagesUpdatedAtMs,
              isUpdate: false
            });
            createdId = await createPostDoc(payload, preId);
          } else {
            createdId = await createPostDoc(payload);
          }
          postImagesCache.set(createdId, uploadedUrls.slice());
          state.forumRemotePosts = [
            {
              id: createdId,
              ...payload,
              pinned: false,
              likes: 0,
              commentsCount: 0,
              reports: 0,
              authorUid: state.currentUser?.uid || 'anon',
              createdAtMs
            },
            ...state.forumRemotePosts
          ];
        } else {
          const localId = `fp-local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          if (useSplitImages && uploadedUrls.length > 0) {
            const imgMap = getLS(LS_KEYS.forumFallbackPostImages, {});
            imgMap[localId] = uploadedUrls;
            if (!setLS(LS_KEYS.forumFallbackPostImages, imgMap)) {
              throw new Error('瀏覽器本地儲存空間已滿，請減少附圖張數或清理本地資料');
            }
          }
          postImagesCache.set(localId, uploadedUrls.slice());
          const localPost = {
            id: localId,
            ...payload,
            pinned: false,
            likes: 0,
            commentsCount: 0,
            reports: 0,
            authorUid: 'local',
            createdAtMs
          };
          const list = getLS(LS_KEYS.forumFallbackPosts, []);
          list.unshift(localPost);
          if (!setLS(LS_KEYS.forumFallbackPosts, list)) {
            throw new Error('瀏覽器本地儲存空間已滿，請減少附圖張數或清理本地資料');
          }
          state.forumRemotePosts = list;
        }

        recordCooldown('forum_post');
        closeComposeModal();
        setForumSort('latest');
        refreshForumAll();
        showToast(state.firebaseReady && !IS_LOCAL_MODE ? '已發布文章！' : '已發布文章！（本地測試）', 'success');
      }
    } catch (err) {
      console.error('Submit forum post failed:', err);
      const msg = err?.code === 'permission-denied'
        ? '雲端權限尚未開放 post_images / 編輯欄位，請站長先發布最新版 firestore.rules'
        : (err?.message || '文章發布失敗，請稍後再試');
      showToast(msg, 'error');
    } finally {
      if (btn) {
        btn.disabled = !isEditing && isUploadsBlocked();
        btn.textContent = isEditing ? '儲存文章修改' : '發布文章至討論區';
      }
    }
  }

  // -----------------------------------------------------------------------
  // 文章詳情燈箱、多圖網格與放大燈箱切換
  // -----------------------------------------------------------------------
  function renderPostDetailImagesHTML(imgs) {
    if (!imgs.length) return '';
    if (imgs.length === 1) {
      return `
        <div class="rounded-2xl overflow-hidden border bg-gray-50 cursor-zoom-in" style="border-color: var(--border-subtle);" onclick="openForumLightbox(0)">
          <img src="${imgs[0]}" alt="文章附圖" class="w-full max-h-[420px] object-contain mx-auto" loading="lazy" decoding="async" />
        </div>
      `;
    }
    if (imgs.length === 2 || imgs.length === 4) {
      return `
        <div class="grid grid-cols-2 gap-2">
          ${imgs.map((u, i) => `
            <button type="button" onclick="openForumLightbox(${i})" class="relative aspect-[4/3] rounded-2xl overflow-hidden border bg-gray-50 cursor-zoom-in hover:opacity-95 transition" style="border-color: var(--border-subtle);" aria-label="放大檢視第 ${i + 1} 張圖片">
              <img src="${u}" alt="文章附圖 ${i + 1}" class="w-full h-full object-cover" loading="lazy" decoding="async" />
            </button>
          `).join('')}
        </div>
      `;
    }
    if (imgs.length === 3) {
      return `
        <div class="grid grid-cols-2 gap-2">
          ${imgs.map((u, i) => `
            <button type="button" onclick="openForumLightbox(${i})" class="relative ${i === 0 ? 'col-span-2 aspect-[16/9]' : 'aspect-[4/3]'} rounded-2xl overflow-hidden border bg-gray-50 cursor-zoom-in hover:opacity-95 transition" style="border-color: var(--border-subtle);" aria-label="放大檢視第 ${i + 1} 張圖片">
              <img src="${u}" alt="文章附圖 ${i + 1}" class="w-full h-full object-cover" loading="lazy" decoding="async" />
            </button>
          `).join('')}
        </div>
      `;
    }
    return `
      <div class="grid grid-cols-2 sm:grid-cols-6 gap-2">
        ${imgs.map((u, i) => {
          const spanCls = i === 0
            ? 'col-span-2 sm:col-span-3 aspect-[16/10] sm:aspect-[4/3]'
            : (i === 1 ? 'col-span-1 sm:col-span-3 aspect-[4/3]' : 'col-span-1 sm:col-span-2 aspect-[4/3]');
          return `
            <button type="button" onclick="openForumLightbox(${i})" class="relative ${spanCls} rounded-2xl overflow-hidden border bg-gray-50 cursor-zoom-in hover:opacity-95 transition" style="border-color: var(--border-subtle);" aria-label="放大檢視第 ${i + 1} 張圖片">
              <img src="${u}" alt="文章附圖 ${i + 1}" class="w-full h-full object-cover" loading="lazy" decoding="async" />
              <span class="sr-only">第 ${i + 1} 張</span>
            </button>
          `;
        }).join('')}
      </div>
    `;
  }

  function updateForumLightboxUI() {
    const lb = document.getElementById('forum-img-lightbox');
    const imgEl = document.getElementById('forum-img-lightbox-src');
    const cntEl = document.getElementById('forum-img-lightbox-counter');
    const prevBtn = document.getElementById('forum-img-lightbox-prev');
    const nextBtn = document.getElementById('forum-img-lightbox-next');
    if (!lb || !imgEl || !lightboxImages.length) return;

    const total = lightboxImages.length;
    lightboxIndex = ((lightboxIndex % total) + total) % total;
    imgEl.src = lightboxImages[lightboxIndex];

    const multi = total > 1;
    if (cntEl) {
      cntEl.textContent = `${lightboxIndex + 1} / ${total}`;
      cntEl.classList.toggle('hidden', !multi);
    }
    prevBtn?.classList.toggle('hidden', !multi);
    nextBtn?.classList.toggle('hidden', !multi);
  }

  function openForumLightbox(index = 0) {
    const p = state.forumAllPosts.find((x) => x.id === state.currentPostId);
    const imgs = getPostImages(p);
    if (!imgs.length) return;
    lightboxImages = imgs;
    lightboxIndex = Math.max(0, Math.min(imgs.length - 1, Number(index || 0)));
    updateForumLightboxUI();
    document.getElementById('forum-img-lightbox')?.classList.remove('hidden');
    refreshIcons();
  }

  function stepForumLightbox(delta) {
    if (lightboxImages.length <= 1) return;
    lightboxIndex += Number(delta || 0);
    updateForumLightboxUI();
  }

  function closeForumLightbox() {
    document.getElementById('forum-img-lightbox')?.classList.add('hidden');
  }

  function openPostModal(postId) {
    const p = state.forumAllPosts.find((x) => x.id === postId);
    if (!p) return;
    state.currentPostId = postId;
    state.currentPostComments = [];
    editingPostCommentId = '';
    postCommentsCurrentPage = 1;

    renderCurrentPostModal();
    document.getElementById('post-detail-modal')?.classList.remove('hidden');
    loadPostComments(postId);
    if (p.imagesSplit && getPostImageCount(p) > 0 && !postImagesCache.has(postId)) {
      ensurePostFullImagesLoaded(p, false).then((urls) => {
        if (state.currentPostId !== postId) return;
        const wrap = document.getElementById('pm-images-container');
        if (wrap && urls.length) {
          wrap.innerHTML = renderPostDetailImagesHTML(urls);
          refreshIcons(wrap);
        }
        const lb = document.getElementById('forum-img-lightbox');
        if (lb && !lb.classList.contains('hidden') && urls.length) {
          lightboxImages = urls;
          updateForumLightboxUI();
        }
      });
    }
    refreshIcons();
  }

  function closePostModal() {
    activePostCommentReqId += 1;
    state.currentPostId = null;
    state.currentPostComments = [];
    editingPostCommentId = '';
    postCommentsCurrentPage = 1;
    document.getElementById('post-detail-modal')?.classList.add('hidden');
  }

  function renderCurrentPostModal() {
    const p = state.forumAllPosts.find((x) => x.id === state.currentPostId);
    const body = document.getElementById('pm-scroll-body');
    const hdrBoard = document.getElementById('pm-header-board');
    if (!p || !body) return;

    const boardName = normalizeBoardName(p.board);
    if (hdrBoard) hdrBoard.textContent = boardName;

    const safeId = escapeAttrJs(p.id);
    const logged = isMemberLoggedIn();
    const canEdit = logged && isOwnerOfRecord(p);
    const canDelete = String(p.id).startsWith('fp-local-') && canEdit;
    const liked = state.forumLikedPosts.has(p.id);
    const saved = state.forumSavedPosts.has(p.id);
    const imgs = getPostImages(p);
    const coverThumb = getPostCoverThumb(p);
    const totalImgCnt = getPostImageCount(p);
    const waitingFullImgs = Boolean(p.imagesSplit && totalImgCnt > 0 && !imgs.length);
    const tags = Array.isArray(p.tags) ? p.tags : [];

    body.innerHTML = `
      <div class="space-y-4">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-9 h-9 rounded-full text-white text-sm font-bold flex items-center justify-center shrink-0" style="background-color: var(--primary);">
              ${escapeHtml(String(p.authorName || 'U').slice(0, 1).toUpperCase())}
            </div>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-1.5 text-sm font-bold" style="color: var(--secondary);">
                <span>${escapeHtml(p.authorName || '匿名 UAENA')}</span>
                ${p.session ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold theme-soft">${escapeHtml(p.session)}</span>` : ''}
              </div>
              <div class="text-xs" style="color: var(--text-muted);">${escapeHtml(boardName)} · ${formatMonthDayTime(p.createdAtMs)}</div>
            </div>
          </div>
          ${p.pinned ? `<span class="pin-badge px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0">置頂</span>` : ''}
        </div>

        <h2 class="font-serif-tc text-xl sm:text-2xl font-bold leading-snug" style="color: var(--secondary);">${escapeHtml(p.title || '未命名文章')}</h2>

        <div class="text-sm leading-relaxed whitespace-pre-line break-words" style="color: var(--text-main);">${escapeHtml(p.content || '')}</div>

        <div id="pm-images-container">
          ${imgs.length
            ? renderPostDetailImagesHTML(imgs)
            : (waitingFullImgs
              ? `<div class="rounded-2xl border p-4 bg-gray-50 flex flex-col items-center gap-2 text-xs" style="border-color: var(--border-subtle); color: var(--text-muted);">
                   ${coverThumb ? `<img src="${coverThumb}" alt="附圖縮圖" class="max-h-48 rounded-xl object-contain opacity-75" />` : ''}
                   <span class="inline-flex items-center gap-1.5 font-semibold"><i data-lucide="refresh-cw" class="w-3.5 h-3.5 animate-spin"></i>載入高清附圖中（共 ${totalImgCnt} 張）...</span>
                 </div>`
              : '')}
        </div>

        ${tags.length ? `
          <div class="flex flex-wrap gap-1.5">
            ${tags.map((t) => `<button type="button" onclick="closePostModal(); filterByForumTag('${escapeAttrJs(t)}')" class="px-2.5 py-1 rounded-full text-xs font-semibold hover:opacity-80" style="background-color: var(--primary-soft); color: var(--primary);">#${escapeHtml(t)}</button>`).join('')}
          </div>` : ''}

        <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t text-xs" style="border-color: var(--border-subtle);">
          <div class="flex items-center gap-3">
            <button type="button" onclick="toggleLikePost('${safeId}')" class="px-3 py-1.5 rounded-full border inline-flex items-center gap-1.5 font-semibold transition ${liked ? 'bg-rose-50 border-rose-200 text-rose-600' : 'bg-white hover:bg-gray-50'}" style="${liked ? '' : 'border-color: var(--border-subtle); color: var(--text-main);'}">
              <i data-lucide="heart" class="w-3.5 h-3.5" ${liked ? 'fill="currentColor"' : ''}></i><span>${Number(p.likes || 0)}</span>
            </button>
            <button type="button" onclick="toggleSavePost('${safeId}')" class="px-3 py-1.5 rounded-full border inline-flex items-center gap-1.5 font-semibold transition ${saved ? 'theme-soft' : 'bg-white hover:bg-gray-50'}" style="${saved ? 'border-color: var(--primary); color: var(--primary);' : 'border-color: var(--border-subtle); color: var(--text-main);'}">
              <i data-lucide="${saved ? 'bookmark-check' : 'bookmark'}" class="w-3.5 h-3.5"></i><span>${saved ? '已收藏' : '收藏'}</span>
            </button>
          </div>
          <div class="flex items-center gap-3">
            ${canEdit ? `<button type="button" onclick="openEditOwnPost('${safeId}')" class="font-bold hover:underline inline-flex items-center gap-1" style="color: var(--primary);"><i data-lucide="pencil" class="w-3.5 h-3.5"></i>編輯</button>` : ''}
            ${canDelete ? `<button type="button" onclick="confirmDeleteOwnPost('${safeId}')" class="font-bold text-red-600 hover:underline inline-flex items-center gap-1"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i>刪除</button>` : ''}
            <button type="button" onclick="openReportModal('post', '${safeId}', '${escapeAttrJs(p.title)}')" class="font-semibold text-amber-700 hover:underline inline-flex items-center gap-1">
              <i data-lucide="flag" class="w-3.5 h-3.5"></i>檢舉
            </button>
          </div>
        </div>
      </div>

      <div class="pt-4 border-t space-y-3" style="border-color: var(--border-subtle);">
        <div id="pm-comments-header" class="flex flex-wrap items-center justify-between gap-2">
          <h4 class="font-serif-tc font-bold text-sm" style="color: var(--secondary);">留言區 (<span id="pm-comments-count">${getPostCommentCount(p)}</span>)</h4>
          <div class="flex items-center gap-2 shrink-0">
            <div class="inline-flex items-center p-0.5 rounded-lg theme-soft" role="group" aria-label="每頁顯示留言則數">
              <button type="button" id="pc-size-btn-5" onclick="setPostCommentsPageSize(5)" aria-pressed="${postCommentsPageSize === 5 ? 'true' : 'false'}" class="px-2 py-0.5 rounded-md text-[11px] font-bold transition ${postCommentsPageSize === 5 ? 'bg-white shadow-sm' : 'opacity-70 hover:opacity-100'}" style="color: ${postCommentsPageSize === 5 ? 'var(--secondary)' : 'var(--text-muted)'};">5 則</button>
              <button type="button" id="pc-size-btn-10" onclick="setPostCommentsPageSize(10)" aria-pressed="${postCommentsPageSize === 10 ? 'true' : 'false'}" class="px-2 py-0.5 rounded-md text-[11px] font-bold transition ${postCommentsPageSize === 10 ? 'bg-white shadow-sm' : 'opacity-70 hover:opacity-100'}" style="color: ${postCommentsPageSize === 10 ? 'var(--secondary)' : 'var(--text-muted)'};">10 則</button>
            </div>
            <button type="button" onclick="loadPostComments('${safeId}', true)" class="inline-flex items-center gap-1 text-[11px] font-semibold hover:underline" style="color: var(--text-muted);" title="重新載入最新留言"><i data-lucide="refresh-cw" class="w-3 h-3"></i><span>更新</span></button>
          </div>
        </div>
        <div id="pm-comments-list" class="space-y-2.5">
          <p class="text-xs py-2" style="color: var(--text-muted);">載入留言中...</p>
        </div>
        <nav id="pm-comments-pagination" aria-label="文章留言分頁" class="hidden pt-1 flex flex-col items-center gap-1.5"></nav>
      </div>
    `;

    if (state.currentPostComments.length) {
      renderPostComments(state.currentPostComments);
    }
    const nickDisp = document.getElementById('cm-nickname-display');
    if (nickDisp) nickDisp.textContent = state.memberProfile?.name || '--';
    refreshIcons(body);
  }

  async function shareCurrentPost() {
    if (!state.currentPostId) return;
    const base = window.location.href.split('#')[0];
    const url = `${base}#post=${encodeURIComponent(state.currentPostId)}`;
    await copyText(url);
    showToast('已複製文章分享連結！', 'success');
  }

  function confirmDeleteOwnPost(postId) {
    if (!requireMemberLogin('刪除文章')) return;
    if (!String(postId).startsWith('fp-local-')) {
      showToast('如需下架雲端文章，請點「檢舉」通知站長協助刪除', 'error');
      return;
    }
    openConfirmModal({
      title: '確定要刪除這篇文章嗎？',
      message: '刪除後將一併移除底下的樓層留言，且無法復原。',
      confirmText: '確認刪除',
      onConfirm: async () => {
        try {
          const next = getLS(LS_KEYS.forumFallbackPosts, []).filter((x) => x.id !== postId);
          setLS(LS_KEYS.forumFallbackPosts, next);
          removeLocalPostComments(postId);
          const imgMap = getLS(LS_KEYS.forumFallbackPostImages, {});
          if (postId in imgMap) { delete imgMap[postId]; setLS(LS_KEYS.forumFallbackPostImages, imgMap); }
          postImagesCache.delete(postId);
          state.forumRemotePosts = state.forumRemotePosts.filter((x) => x.id !== postId);
          closePostModal();
          refreshForumAll();
          showToast('已刪除文章');
        } catch (err) {
          console.error(err);
          showToast('刪除失敗，請稍後再試', 'error');
        }
      }
    });
  }

  // -----------------------------------------------------------------------
  // 按讚與收藏文章
  // -----------------------------------------------------------------------
  function toggleLikePost(postId) {
    if (!requireMemberLogin('按讚文章')) return;
    const p = state.forumAllPosts.find((x) => x.id === postId);
    if (!p) return;
    const adding = !state.forumLikedPosts.has(postId);
    if (adding) state.forumLikedPosts.add(postId);
    else state.forumLikedPosts.delete(postId);
    setLS(LS_KEYS.forumLikedPosts, Array.from(state.forumLikedPosts));

    p.likes = Math.max(0, Number(p.likes || 0) + (adding ? 1 : -1));
    if (isCloudPost(postId)) {
      adjustDocCounter('posts', postId, 'likes', adding ? 1 : -1).catch(() => {});
    } else {
      const list = getLS(LS_KEYS.forumFallbackPosts, []);
      const idx = list.findIndex((x) => x.id === postId);
      if (idx >= 0) { list[idx].likes = p.likes; setLS(LS_KEYS.forumFallbackPosts, list); }
    }
    renderForumFeed();
    if (state.currentPostId === postId) renderCurrentPostModal();
  }

  function toggleSavePost(postId) {
    if (!requireMemberLogin('收藏文章')) return;
    const adding = !state.forumSavedPosts.has(postId);
    if (adding) state.forumSavedPosts.add(postId);
    else state.forumSavedPosts.delete(postId);
    setLS(LS_KEYS.forumSavedPosts, Array.from(state.forumSavedPosts));
    renderForumBoards();
    renderForumFeed();
    if (state.currentPostId === postId) renderCurrentPostModal();
    showToast(adding ? '已收藏文章' : '已取消收藏');
  }

  // -----------------------------------------------------------------------
  // B1/B2 樓層留言（預設最新 5 則／可切換 10 則分頁）
  // -----------------------------------------------------------------------
  function syncPostCommentsPageSizeUI() {
    [5, 10].forEach((sz) => {
      const btn = document.getElementById(`pc-size-btn-${sz}`);
      if (!btn) return;
      const active = postCommentsPageSize === sz;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.className = active
        ? 'px-2 py-0.5 rounded-md text-[11px] font-bold transition bg-white shadow-sm'
        : 'px-2 py-0.5 rounded-md text-[11px] font-bold transition opacity-70 hover:opacity-100';
      btn.style.color = active ? 'var(--secondary)' : 'var(--text-muted)';
    });
  }

  function setPostCommentsPageSize(size) {
    const next = Number(size) === 10 ? 10 : 5;
    if (next === postCommentsPageSize) return;
    postCommentsPageSize = next;
    postCommentsCurrentPage = 1;
    setLS(POST_COMMENTS_PAGE_SIZE_KEY, next);
    renderPostComments(state.currentPostComments);
  }

  function goToPostCommentsPage(page) {
    const next = Number(page);
    if (!Number.isFinite(next)) return;
    const totalPages = Math.max(1, Math.ceil(state.currentPostComments.length / postCommentsPageSize));
    const target = Math.min(totalPages, Math.max(1, Math.floor(next)));
    if (target === postCommentsCurrentPage) return;
    postCommentsCurrentPage = target;
    renderPostComments(state.currentPostComments);
    const hdr = document.getElementById('pm-comments-header');
    if (hdr && typeof hdr.scrollIntoView === 'function') {
      hdr.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function renderPostCommentsPagination(totalItems, totalPages, rangeStart, rangeEnd) {
    const nav = document.getElementById('pm-comments-pagination');
    if (!nav) return;
    if (totalItems <= postCommentsPageSize || totalPages <= 1) {
      nav.innerHTML = '';
      nav.classList.add('hidden');
      return;
    }
    const prevDisabled = postCommentsCurrentPage <= 1;
    const nextDisabled = postCommentsCurrentPage >= totalPages;
    const pages = buildPageNumbers(postCommentsCurrentPage, totalPages);

    const pageBtns = pages.map((p) => {
      if (p === '...') return `<span class="px-1 py-0.5 text-[11px] font-bold select-none" style="color: var(--text-muted);">…</span>`;
      const active = p === postCommentsCurrentPage;
      return `<button type="button" onclick="goToPostCommentsPage(${p})" ${active ? 'aria-current="page"' : ''} class="min-w-[28px] h-7 px-2 rounded-lg text-[11px] font-bold border transition ${active ? 'pill-active shadow-sm' : 'bg-white hover:opacity-85'}" style="${active ? '' : 'border-color: var(--border-subtle); color: var(--secondary);'}">${p}</button>`;
    }).join('');

    const rangeText = rangeStart === rangeEnd ? `顯示第 ${rangeStart} 則` : `顯示第 ${rangeStart}–${rangeEnd} 則`;
    nav.innerHTML = `
      <div class="flex flex-wrap items-center justify-center gap-1">
        <button type="button" onclick="goToPostCommentsPage(${postCommentsCurrentPage - 1})" ${prevDisabled ? 'disabled' : ''} class="h-7 px-2 rounded-lg text-[11px] font-bold border bg-white inline-flex items-center gap-0.5 transition hover:opacity-85 disabled:opacity-40 disabled:cursor-not-allowed" style="border-color: var(--border-subtle); color: var(--secondary);">
          <i data-lucide="chevron-left" class="w-3.5 h-3.5"></i><span>上一頁</span>
        </button>
        ${pageBtns}
        <button type="button" onclick="goToPostCommentsPage(${postCommentsCurrentPage + 1})" ${nextDisabled ? 'disabled' : ''} class="h-7 px-2 rounded-lg text-[11px] font-bold border bg-white inline-flex items-center gap-0.5 transition hover:opacity-85 disabled:opacity-40 disabled:cursor-not-allowed" style="border-color: var(--border-subtle); color: var(--secondary);">
          <span>下一頁</span><i data-lucide="chevron-right" class="w-3.5 h-3.5"></i>
        </button>
      </div>
      <p class="text-[10px]" style="color: var(--text-muted);">第 ${postCommentsCurrentPage} / ${totalPages} 頁・${rangeText}，共 ${totalItems} 則（最新優先）</p>
    `;
    nav.classList.remove('hidden');
  }

  async function loadPostComments(postId, force = false) {
    const listEl = document.getElementById('pm-comments-list');
    if (!listEl) return;
    if (force) postCommentsCurrentPage = 1;
    const reqId = ++activePostCommentReqId;

    if (isCloudPost(postId)) {
      const cached = postCommentsCache.get(postId);
      if (!force && cached && (Date.now() - cached.ts) < POST_COMMENTS_CACHE_TTL_MS) {
        state.postCommentCounts[postId] = cached.items.length;
        const p = state.forumAllPosts.find((x) => x.id === postId);
        if (p) p.commentsCount = cached.items.length;
        renderPostComments(cached.items);
        renderForumFeed();
        return;
      }
      try {
        const items = await fetchPostCommentsOnce(postId);
        postCommentsCache.set(postId, { ts: Date.now(), items });
        if (reqId !== activePostCommentReqId || state.currentPostId !== postId) return;
        state.postCommentCounts[postId] = items.length;
        const p = state.forumAllPosts.find((x) => x.id === postId);
        if (p) p.commentsCount = items.length;
        renderPostComments(items);
        renderForumFeed();
      } catch (err) {
        console.warn('post_comments fetch error:', err);
        if (reqId === activePostCommentReqId && state.currentPostId === postId) {
          renderPostComments(cached ? cached.items : []);
        }
      }
    } else {
      const all = getLS(LS_KEYS.forumFallbackComments, {});
      const arr = Array.isArray(all[postId]) ? all[postId] : [];
      state.postCommentCounts[postId] = arr.length;
      renderPostComments(arr);
    }
  }

  function renderPostComments(comments) {
    const raw = Array.isArray(comments) ? comments.slice() : [];
    raw.sort((a, b) => (Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0)) || (Number(b.floor || 0) - Number(a.floor || 0)));
    state.currentPostComments = raw;
    syncPostCommentsPageSizeUI();

    const listEl = document.getElementById('pm-comments-list');
    const cntEl = document.getElementById('pm-comments-count');
    if (cntEl) cntEl.textContent = String(raw.length);
    if (!listEl) return;

    if (!raw.length) {
      postCommentsCurrentPage = 1;
      editingPostCommentId = '';
      listEl.innerHTML = `<p class="text-xs py-2" style="color: var(--text-muted);">還沒有留言，快來搶 B1 沙發吧！</p>`;
      renderPostCommentsPagination(0, 1, 0, 0);
      return;
    }

    const totalItems = raw.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / postCommentsPageSize));
    if (postCommentsCurrentPage > totalPages) postCommentsCurrentPage = totalPages;
    if (postCommentsCurrentPage < 1) postCommentsCurrentPage = 1;
    const startIdx = (postCommentsCurrentPage - 1) * postCommentsPageSize;
    const pageComments = raw.slice(startIdx, startIdx + postCommentsPageSize);

    if (editingPostCommentId && !pageComments.some((x) => x.id === editingPostCommentId)) {
      editingPostCommentId = '';
    }

    const logged = isMemberLoggedIn();
    const postId = state.currentPostId || '';
    const safePostId = escapeAttrJs(postId);

    listEl.innerHTML = pageComments.map((c) => {
      const cId = escapeAttrJs(c.id);
      const canManage = logged && isOwnerOfRecord(c);
      const isEditing = canManage && editingPostCommentId === c.id;
      const liked = state.forumLikedComments.has(c.id);
      return `
        <div id="post-comment-${escapeHtml(c.id)}" class="rounded-2xl p-3 theme-soft text-xs space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="px-1.5 py-0.5 rounded bg-white border text-[10px] font-bold font-mono-code shrink-0" style="border-color: var(--border-subtle); color: var(--secondary);">B${Number(c.floor || 1)}</span>
              <span class="font-bold truncate" style="color: var(--secondary);">${escapeHtml(c.authorName || '匿名 UAENA')}</span>
              ${c.isOp ? `<span class="op-badge px-1.5 py-0.5 rounded-full text-[9px] font-bold shrink-0">原PO</span>` : ''}
            </div>
            <span class="text-[10px] shrink-0 tabular-nums" style="color: var(--text-muted);"${c.editedAtMs ? ` title="編輯於 ${formatMonthDayTime(c.editedAtMs)}"` : ''}>${formatMonthDayTime(c.createdAtMs)}${c.editedAtMs ? '（已編輯）' : ''}</span>
          </div>
          ${isEditing ? `
            <form onsubmit="saveEditPostComment(event, '${safePostId}', '${cId}')" class="space-y-1.5 pt-0.5">
              <textarea id="edit-post-comment-input" rows="2" required maxlength="600" class="w-full px-2.5 py-1.5 rounded-lg border text-xs outline-none resize-y leading-relaxed max-h-32" style="border-color: var(--primary); background-color: var(--bg-paper); color: var(--text-main);" onkeydown="handleEditPostCommentKeydown(event, '${safePostId}', '${cId}')">${escapeHtml(c.text || '')}</textarea>
              <div class="flex items-center justify-between gap-2">
                <span class="text-[10px]" style="color: var(--text-muted);">Esc 取消・Ctrl/Cmd + Enter 儲存</span>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button type="button" onclick="cancelEditPostComment()" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold border bg-white hover:bg-gray-50" style="border-color: var(--border-subtle); color: var(--text-muted);">取消</button>
                  <button type="submit" id="edit-post-comment-save-btn" class="px-2.5 py-1 rounded-lg text-[11px] font-bold btn-primary disabled:opacity-50">儲存</button>
                </div>
              </div>
            </form>` : `
            <div class="whitespace-pre-line break-words leading-relaxed" style="color: var(--text-main);">${escapeHtml(c.text || '')}</div>
            <div class="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
              <button type="button" onclick="toggleLikeForumComment('${cId}')" class="inline-flex items-center gap-1 hover:opacity-80 ${liked ? 'font-bold text-rose-600' : ''}" style="${liked ? '' : 'color: var(--text-muted);'}">
                <i data-lucide="heart" class="w-3 h-3" ${liked ? 'fill="currentColor"' : ''}></i><span>${Number(c.likes || 0)}</span>
              </button>
              ${canManage ? `
                <div class="flex items-center gap-3">
                  <button type="button" onclick="startEditPostComment('${cId}')" class="font-semibold hover:underline inline-flex items-center gap-0.5" style="color: var(--primary);"><i data-lucide="pencil" class="w-3 h-3"></i><span>編輯</span></button>
                  <button type="button" onclick="confirmDeletePostComment('${safePostId}', '${cId}')" class="font-semibold text-red-600 hover:underline inline-flex items-center gap-0.5"><i data-lucide="trash-2" class="w-3 h-3"></i><span>刪除</span></button>
                </div>` : ''}
            </div>`}
        </div>
      `;
    }).join('');
    renderPostCommentsPagination(totalItems, totalPages, startIdx + 1, startIdx + pageComments.length);
    refreshIcons(listEl);
  }

  async function submitForumComment(e) {
    e.preventDefault();
    if (!requireMemberLogin('留言')) return;
    if (!state.currentPostId) return;
    if (isUploadsBlocked()) {
      showToast('站長目前已暫停新增留言，請稍後再試', 'error');
      return;
    }
    const cd = checkCooldown('forum_comment', SITE_OPTIONS.COOLDOWN_COMMENT_SEC);
    if (!cd.allowed) {
      showToast(`留言太快囉，請等待 ${cd.remaining} 秒後再送出`);
      return;
    }

    const input = document.getElementById('cm-text');
    const text = (input?.value || '').trim();
    if (!text) return;

    const postId = state.currentPostId;
    const post = state.forumAllPosts.find((x) => x.id === postId);
    const authorName = state.memberProfile?.name || 'UAENA';
    const memberId = state.memberProfile?.id || '';
    const isOp = Boolean(post && isOwnerOfRecord(post));
    const maxFloor = state.currentPostComments.reduce((mx, c) => Math.max(mx, Number(c.floor || 0)), 0);
    const floor = maxFloor + 1;

    const btn = document.getElementById('pm-submit-btn');
    if (btn) btn.disabled = true;

    try {
      if (isCloudPost(postId)) {
        const newId = await createPostCommentDoc({
          postId,
          floor,
          authorName,
          isOp,
          session: post?.session || '',
          memberId,
          text
        });
        adjustDocCounter('posts', postId, 'commentsCount', 1).catch(() => {});
        const created = {
          id: newId,
          postId,
          floor,
          authorName,
          isOp,
          session: post?.session || '',
          memberId,
          authorUid: state.currentUser?.uid || 'anon',
          text,
          likes: 0,
          createdAtMs: Date.now()
        };
        const nextArr = [created, ...state.currentPostComments];
        postCommentsCache.set(postId, { ts: Date.now(), items: nextArr });
        state.postCommentCounts[postId] = nextArr.length;
        if (post) post.commentsCount = nextArr.length;
        postCommentsCurrentPage = 1;
        renderPostComments(nextArr);
        renderForumFeed();
        showToast('留言已送出！', 'success');
      } else {
        const created = {
          id: `pc-local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          postId,
          floor,
          authorName,
          isOp,
          session: post?.session || '',
          memberId,
          authorUid: 'local',
          text,
          likes: 0,
          createdAtMs: Date.now()
        };
        const all = getLS(LS_KEYS.forumFallbackComments, {});
        all[postId] = [created, ...(all[postId] || [])];
        if (!setLS(LS_KEYS.forumFallbackComments, all)) {
          throw new Error('瀏覽器本地儲存空間已滿');
        }
        state.postCommentCounts[postId] = all[postId].length;
        const list = getLS(LS_KEYS.forumFallbackPosts, []);
        const idx = list.findIndex((x) => x.id === postId);
        if (idx >= 0) {
          list[idx].commentsCount = all[postId].length;
          setLS(LS_KEYS.forumFallbackPosts, list);
          state.forumRemotePosts = list;
        }
        postCommentsCurrentPage = 1;
        renderPostComments(all[postId]);
        refreshForumAll();
        showToast('留言已送出！（本地測試）', 'success');
      }

      recordCooldown('forum_comment');
      if (input) {
        input.value = '';
        input.style.height = 'auto';
      }
    } catch (err) {
      console.error('Submit forum comment failed:', err);
      showToast(err?.message || '留言送出失敗，請稍後再試', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function toggleLikeForumComment(commentId) {
    if (!requireMemberLogin('按讚留言')) return;
    const c = state.currentPostComments.find((x) => x.id === commentId);
    if (!c) return;
    const adding = !state.forumLikedComments.has(commentId);
    if (adding) state.forumLikedComments.add(commentId);
    else state.forumLikedComments.delete(commentId);
    setLS(LS_KEYS.forumLikedComments, Array.from(state.forumLikedComments));
    c.likes = Math.max(0, Number(c.likes || 0) + (adding ? 1 : -1));
    if (isCloudPostComment(state.currentPostId, commentId)) {
      adjustDocCounter('post_comments', commentId, 'likes', adding ? 1 : -1).catch(() => {});
    } else if (state.currentPostId) {
      const all = getLS(LS_KEYS.forumFallbackComments, {});
      const arr = all[state.currentPostId] || [];
      const target = arr.find((x) => x.id === commentId);
      if (target) { target.likes = c.likes; setLS(LS_KEYS.forumFallbackComments, all); }
    }
    renderPostComments(state.currentPostComments);
  }

  function handleEditPostCommentKeydown(event, postId, commentId) {
    if (!event) return;
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      saveEditPostComment(event, postId, commentId);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancelEditPostComment();
    }
  }

  function startEditPostComment(commentId) {
    if (!requireMemberLogin('編輯留言')) return;
    const c = state.currentPostComments.find((x) => x.id === commentId);
    if (!c || !isOwnerOfRecord(c)) return;
    editingPostCommentId = commentId;
    renderPostComments(state.currentPostComments);
    document.getElementById('edit-post-comment-input')?.focus();
  }

  function cancelEditPostComment() {
    editingPostCommentId = '';
    renderPostComments(state.currentPostComments);
  }

  async function saveEditPostComment(e, postId, commentId) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    if (savingPostCommentEdit) return;
    const c = state.currentPostComments.find((x) => x.id === commentId);
    if (!c || !isOwnerOfRecord(c)) return;
    const input = document.getElementById('edit-post-comment-input');
    const newText = (input?.value || '').trim();
    if (!newText) return;

    savingPostCommentEdit = true;
    const btn = document.getElementById('edit-post-comment-save-btn');
    if (btn) btn.disabled = true;
    const editedAtMs = Date.now();

    try {
      if (isCloudPostComment(postId, commentId)) {
        await ownerUpdateDoc('post_comments', commentId, { text: newText, editedAtMs });
        c.text = newText;
        c.editedAtMs = editedAtMs;
        postCommentsCache.set(postId, { ts: Date.now(), items: state.currentPostComments });
      } else {
        const all = getLS(LS_KEYS.forumFallbackComments, {});
        const arr = all[postId] || [];
        const target = arr.find((x) => x.id === commentId);
        if (target) { target.text = newText; target.editedAtMs = editedAtMs; }
        all[postId] = arr;
        setLS(LS_KEYS.forumFallbackComments, all);
        c.text = newText;
        c.editedAtMs = editedAtMs;
      }
      editingPostCommentId = '';
      renderPostComments(state.currentPostComments);
      showToast('已更新留言！', 'success');
    } catch (err) {
      console.error('Edit post comment failed:', err);
      showToast('修改留言失敗，請稍後再試', 'error');
    } finally {
      savingPostCommentEdit = false;
      if (btn) btn.disabled = false;
    }
  }

  function confirmDeletePostComment(postId, commentId) {
    if (!requireMemberLogin('刪除留言')) return;
    const c = state.currentPostComments.find((x) => x.id === commentId);
    if (!c || !isOwnerOfRecord(c)) return;
    openConfirmModal({
      title: '確定要刪除這則留言嗎？',
      message: '刪除後將無法復原。',
      confirmText: '確認刪除',
      onConfirm: async () => {
        try {
          if (isCloudPostComment(postId, commentId)) {
            await ownerDeleteDoc('post_comments', commentId);
            adjustDocCounter('posts', postId, 'commentsCount', -1).catch(() => {});
            const nextArr = state.currentPostComments.filter((x) => x.id !== commentId);
            postCommentsCache.set(postId, { ts: Date.now(), items: nextArr });
            state.postCommentCounts[postId] = nextArr.length;
            const p = state.forumAllPosts.find((x) => x.id === postId);
            if (p) p.commentsCount = nextArr.length;
            if (editingPostCommentId === commentId) editingPostCommentId = '';
            renderPostComments(nextArr);
            renderForumFeed();
          } else {
            const all = getLS(LS_KEYS.forumFallbackComments, {});
            const nextArr = (all[postId] || []).filter((x) => x.id !== commentId);
            all[postId] = nextArr;
            setLS(LS_KEYS.forumFallbackComments, all);
            state.postCommentCounts[postId] = nextArr.length;
            if (editingPostCommentId === commentId) editingPostCommentId = '';
            renderPostComments(nextArr);
            refreshForumAll();
          }
          showToast('已刪除留言');
        } catch (err) {
          console.error('Delete post comment failed:', err);
          showToast('刪除留言失敗，請稍後再試', 'error');
        }
      }
    });
  }

  // 燈箱左右鍵切換（Escape 已由 main.js 統一處理）
  document.addEventListener('keydown', (e) => {
    const lb = document.getElementById('forum-img-lightbox');
    if (!lb || lb.classList.contains('hidden')) return;
    if (e.key === 'ArrowLeft') stepForumLightbox(-1);
    else if (e.key === 'ArrowRight') stepForumLightbox(1);
  });

  const debouncedRenderForumFeed = debounce(() => {
    forumCurrentPage = 1;
    renderForumFeed();
  }, 180);

  window.setForumBoard = setForumBoard;
  window.setForumSort = setForumSort;
  window.debouncedRenderForumFeed = debouncedRenderForumFeed;
  window.filterByForumTag = filterByForumTag;
  window.resetForumFilters = resetForumFilters;
  window.goToForumPage = goToForumPage;
  window.openComposeModal = openComposeModal;
  window.openEditOwnPost = openEditOwnPost;
  window.closeComposeModal = closeComposeModal;
  window.submitNewPost = submitNewPost;
  window.handleForumImageUpload = handleForumImageUpload;
  window.removeForumImageAt = removeForumImageAt;
  window.clearForumImage = clearForumImage;
  window.openPostModal = openPostModal;
  window.closePostModal = closePostModal;
  window.shareCurrentPost = shareCurrentPost;
  window.confirmDeleteOwnPost = confirmDeleteOwnPost;
  window.toggleLikePost = toggleLikePost;
  window.toggleSavePost = toggleSavePost;
  window.openForumLightbox = openForumLightbox;
  window.stepForumLightbox = stepForumLightbox;
  window.closeForumLightbox = closeForumLightbox;
  window.loadPostComments = loadPostComments;
  window.setPostCommentsPageSize = setPostCommentsPageSize;
  window.goToPostCommentsPage = goToPostCommentsPage;
  window.submitForumComment = submitForumComment;
  window.toggleLikeForumComment = toggleLikeForumComment;
  window.startEditPostComment = startEditPostComment;
  window.cancelEditPostComment = cancelEditPostComment;
  window.saveEditPostComment = saveEditPostComment;
  window.handleEditPostCommentKeydown = handleEditPostCommentKeydown;
  window.confirmDeletePostComment = confirmDeletePostComment;

  _mods.forum = {
    refreshForumAll,
    renderForumBoards,
    renderForumFeed,
    goToForumPage,
    openPostModal,
    closePostModal,
    closeComposeModal,
    renderCurrentPostModal,
    openEditOwnPost,
    openForumLightbox,
    closeForumLightbox,
    stepForumLightbox
  };
})();
