// =========================================================================
// 應援共享牆、卡片、複製編號、按讚、列印清單、詳情彈窗、純原圖直接下載與返圖留言
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const { CATEGORIES, EMPTY_IMAGE_PLACEHOLDER } = _mods.seedData;
  const { state, LS_KEYS, SITE_OPTIONS, getLS, setLS, escapeHtml, escapeAttrJs, safeUrl, safeHttpUrl, isMemberLoggedIn, isOwnerOfRecord, copyText, refreshIcons, debounce, showToast, isExpiredItem, getWorkCommentCount, validateNickname, checkNicknameInput, isUploadsBlocked, checkCooldown, recordCooldown, openConfirmModal, formatRelativeTime, formatMonthDayTime, removeLocalWorkComments } = _mods.state;
  const { adjustDocCounter, fetchWorksOnce, fetchWorkCommentsOnce, createWorkCommentDoc, ownerUpdateDoc, ownerDeleteDoc, uploadImageIfEnabled } = _mods.firebase;
  const { requireMemberLogin } = _mods.member;
  const { compressImage } = _mods.state;

const WORK_COMMENTS_CACHE_TTL_MS = 2 * 60 * 1000;
const workCommentsCache = new Map();
let activeWorkCommentReqId = 0;
const WORK_COMMENTS_PAGE_SIZE_KEY = 'iu_work_comments_page_size_v1';
let workCommentsPageSize = (() => {
  const saved = Number(getLS(WORK_COMMENTS_PAGE_SIZE_KEY, 5));
  return saved === 10 ? 10 : 5;
})();
let workCommentsCurrentPage = 1;
let currentWorkComments = [];
let editingWorkCommentId = '';
let savingWorkCommentEdit = false;
const GALLERY_PAGE_SIZE = 9;
let galleryNeedsRender = false;

function isCloudWorkComment(workId, commentId) {
  return Boolean(
    state.firebaseReady
    && workId
    && !String(workId).startsWith('seed-')
    && !String(workId).startsWith('local-')
    && !String(commentId).startsWith('wc-local-')
  );
}
let galleryCurrentPage = 1;

// =========================================================================
// 第 8 節（補回缺失）：分類膠囊、篩選排序、重設篩選、捲動至應援牆
// =========================================================================
const MINE_CATEGORY = '我的';

function getGalleryPillCategories() {
  const base = Array.isArray(CATEGORIES) ? CATEGORIES : ['全部'];
  const allIdx = base.indexOf('全部');
  if (allIdx >= 0) {
    return [...base.slice(0, allIdx + 1), MINE_CATEGORY, ...base.slice(allIdx + 1)];
  }
  return ['全部', MINE_CATEGORY, ...base];
}

function renderCategoryPills() {
  const wrap = document.getElementById('category-pills');
  if (!wrap) return;
  wrap.innerHTML = getGalleryPillCategories().map((cat) => {
    const active = state.activeCategory === cat;
    const cls = active
      ? 'pill-active font-bold shadow-sm'
      : 'bg-white hover:opacity-85';
    const style = active
      ? ''
      : 'border-color: var(--border-subtle); color: var(--text-main);';
    return `<button type="button" onclick="setCategory('${escapeAttrJs(cat)}')" class="shrink-0 px-3.5 py-1.5 rounded-full text-xs border transition ${cls}" style="${style}">${escapeHtml(cat)}</button>`;
  }).join('');
}

window.setCategory = (cat) => {
  if (cat === MINE_CATEGORY && !state.memberProfile?.id) {
    if (!requireMemberLogin('查看我的應援作品', 'login')) return;
    showToast('請先登入會員帳號以查看自己上傳的作品');
    return;
  }
  state.activeCategory = cat;
  renderCategoryPills();
  applyFilters(true);
};

function applyFilters(resetPage = false) {
  if (resetPage === true) galleryCurrentPage = 1;
  // 若於「我的」篩選狀態下登出會員，自動切回「全部」
  if (state.activeCategory === MINE_CATEGORY && !state.memberProfile?.id) {
    state.activeCategory = '全部';
    renderCategoryPills();
  }
  const q = (document.getElementById('search-input')?.value || '').trim().toLowerCase();
  const sessionFilter = document.getElementById('session-filter')?.value || '全部';
  const sortMode = document.getElementById('sort-select')?.value || 'newest';

  let list = state.allItems.filter((item) => {
    if (state.activeCategory === MINE_CATEGORY) {
      if (!isMyOwnWork(item)) return false;
    } else if (state.activeCategory !== '全部' && item.category !== state.activeCategory) {
      return false;
    }

    if (sessionFilter === 'ibon 無期限') {
      if (!(item.shareMode === 'ibon' && item.expiryMode === 'unlimited')) return false;
    } else if (sessionFilter === '限時列印') {
      if (!(item.shareMode === 'ibon' && item.expiryMode === 'date')) return false;
    } else if (sessionFilter === '僅顯示有效') {
      if (isExpiredItem(item)) return false;
    } else if (sessionFilter !== '全部') {
      const s = String(item.session || '');
      if (sessionFilter === '高雄場') {
        if (!(s.includes('高雄') || s === '全場通用')) return false;
      } else if (sessionFilter === '高雄場 2/13') {
        if (!(s.includes('2/13') || s === '高雄雙日通用' || s === '全場通用')) return false;
      } else if (sessionFilter === '高雄場 2/14') {
        if (!(s.includes('2/14') || s === '高雄雙日通用' || s === '全場通用')) return false;
      } else if (sessionFilter === '台北場') {
        if (!(s.includes('台北') || s.includes('臺北') || s === '全場通用')) return false;
      } else if (sessionFilter === '台北場 4/17') {
        if (!(s.includes('4/17') || s === '台北雙日通用' || s === '台北場' || s === '全場通用')) return false;
      } else if (sessionFilter === '台北場 4/18') {
        if (!(s.includes('4/18') || s === '台北雙日通用' || s === '台北場' || s === '全場通用')) return false;
      } else if (sessionFilter === '全場通用') {
        if (s !== '全場通用') return false;
      } else if (!s.includes(sessionFilter.replace('場', ''))) {
        return false;
      }
    }

    if (q) {
      const hay = [
        item.title,
        item.creator,
        item.handle,
        item.category,
        item.version,
        item.ibonCode,
        item.notes,
        item.session,
        ...(item.settings || [])
      ].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // 置頂優先，其次依選定排序
  list.sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    if (sortMode === 'likes') return (b.likes || 0) - (a.likes || 0);
    if (sortMode === 'copies') return (b.copies || 0) - (a.copies || 0);
    return (b.createdAtMs || 0) - (a.createdAtMs || 0);
  });

  const countEl = document.getElementById('result-count');
  if (countEl) countEl.textContent = String(list.length);

  syncGalleryViewModeUI();

  const grid = document.getElementById('gallery-grid');
  const empty = document.getElementById('gallery-empty');
  if (!grid || !empty) return;

  if (list.length === 0) {
    galleryCurrentPage = 1;
    grid.innerHTML = '';
    grid.classList.add('hidden');
    const emptyTitle = empty.querySelector('h3');
    const emptyDesc = empty.querySelector('p');
    if (state.activeCategory === MINE_CATEGORY && !q && sessionFilter === '全部') {
      if (emptyTitle) emptyTitle.textContent = '你還沒有上傳過應援作品';
      if (emptyDesc) emptyDesc.textContent = '切換至「+ 上傳作品」分享你的第一件應援吧！';
    } else {
      if (emptyTitle) emptyTitle.textContent = '找不到符合條件的應援作品';
      if (emptyDesc) emptyDesc.textContent = '試著清除關鍵字或切換其他分類看看吧！';
    }
    empty.classList.remove('hidden');
    renderGalleryPagination(0, 1, 0, 0);
  } else {
    const totalPages = Math.max(1, Math.ceil(list.length / GALLERY_PAGE_SIZE));
    if (galleryCurrentPage > totalPages) galleryCurrentPage = totalPages;
    if (galleryCurrentPage < 1) galleryCurrentPage = 1;
    const startIdx = (galleryCurrentPage - 1) * GALLERY_PAGE_SIZE;
    const pageItems = list.slice(startIdx, startIdx + GALLERY_PAGE_SIZE);

    grid.classList.remove('hidden');
    empty.classList.add('hidden');
    grid.innerHTML = state.galleryViewMode === 'compact'
      ? pageItems.map((item) => buildCompactCardHTML(item)).join('')
      : pageItems.map((item) => buildCardHTML(item, false)).join('');
    renderGalleryPagination(list.length, totalPages, startIdx + 1, startIdx + pageItems.length);
  }
  refreshIcons();
}

function buildGalleryPageNumbers(current, total) {
  if (total <= 7) {
    const arr = [];
    for (let i = 1; i <= total; i += 1) arr.push(i);
    return arr;
  }
  if (current <= 3) return [1, 2, 3, 4, '...', total];
  if (current >= total - 2) return [1, '...', total - 3, total - 2, total - 1, total];
  return [1, '...', current - 1, current, current + 1, '...', total];
}

function renderGalleryPagination(totalItems, totalPages, rangeStart, rangeEnd) {
  const nav = document.getElementById('gallery-pagination');
  if (!nav) return;
  if (totalItems <= GALLERY_PAGE_SIZE || totalPages <= 1) {
    nav.innerHTML = '';
    nav.classList.add('hidden');
    return;
  }

  const prevDisabled = galleryCurrentPage <= 1;
  const nextDisabled = galleryCurrentPage >= totalPages;
  const pages = buildGalleryPageNumbers(galleryCurrentPage, totalPages);

  const pageBtns = pages.map((p) => {
    if (p === '...') {
      return `<span class="px-1.5 py-1 text-xs font-bold select-none" style="color: var(--text-muted);">…</span>`;
    }
    const active = p === galleryCurrentPage;
    return `<button type="button" onclick="goToGalleryPage(${p})" ${active ? 'aria-current="page"' : ''} class="min-w-[36px] h-9 px-2.5 rounded-xl text-xs font-bold border transition ${active ? 'pill-active shadow-sm' : 'bg-white hover:opacity-85'}" style="${active ? '' : 'border-color: var(--border-subtle); color: var(--secondary);'}">${p}</button>`;
  }).join('');

  const rangeText = rangeStart === rangeEnd
    ? `顯示第 ${rangeStart} 件`
    : `顯示第 ${rangeStart}–${rangeEnd} 件`;

  nav.innerHTML = `
    <div class="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
      <button type="button" onclick="goToGalleryPage(${galleryCurrentPage - 1})" ${prevDisabled ? 'disabled' : ''} class="h-9 px-3 rounded-xl text-xs font-bold border bg-white inline-flex items-center gap-1 transition hover:opacity-85 disabled:opacity-40 disabled:cursor-not-allowed" style="border-color: var(--border-subtle); color: var(--secondary);">
        <i data-lucide="chevron-left" class="w-4 h-4"></i><span>上一頁</span>
      </button>
      ${pageBtns}
      <button type="button" onclick="goToGalleryPage(${galleryCurrentPage + 1})" ${nextDisabled ? 'disabled' : ''} class="h-9 px-3 rounded-xl text-xs font-bold border bg-white inline-flex items-center gap-1 transition hover:opacity-85 disabled:opacity-40 disabled:cursor-not-allowed" style="border-color: var(--border-subtle); color: var(--secondary);">
        <span>下一頁</span><i data-lucide="chevron-right" class="w-4 h-4"></i>
      </button>
    </div>
    <p class="text-[11px]" style="color: var(--text-muted);">第 ${galleryCurrentPage} / ${totalPages} 頁・${rangeText}，共 ${totalItems} 件</p>
  `;
  nav.classList.remove('hidden');
}

function goToGalleryPage(page) {
  const next = Number(page);
  if (!Number.isFinite(next)) return;
  const target = Math.max(1, Math.floor(next));
  if (target === galleryCurrentPage) return;
  galleryCurrentPage = target;
  applyFilters(false);
  const el = document.getElementById('wall-anchor');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function syncGalleryViewModeUI() {
  const isCompact = state.galleryViewMode === 'compact';
  const btnNormal = document.getElementById('view-mode-normal');
  const btnCompact = document.getElementById('view-mode-compact');
  if (btnNormal) {
    btnNormal.className = isCompact
      ? 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition opacity-70 hover:opacity-100'
      : 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition bg-white shadow-sm';
    btnNormal.style.color = isCompact ? 'var(--text-muted)' : 'var(--secondary)';
    btnNormal.setAttribute('aria-pressed', String(!isCompact));
  }
  if (btnCompact) {
    btnCompact.className = isCompact
      ? 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition bg-white shadow-sm'
      : 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition opacity-70 hover:opacity-100';
    btnCompact.style.color = isCompact ? 'var(--secondary)' : 'var(--text-muted)';
    btnCompact.setAttribute('aria-pressed', String(isCompact));
  }
  const grid = document.getElementById('gallery-grid');
  if (grid) {
    grid.className = isCompact
      ? 'grid grid-cols-2 gap-3 sm:gap-4'
      : 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6';
  }
}

function setGalleryViewMode(mode) {
  state.galleryViewMode = mode === 'compact' ? 'compact' : 'normal';
  setLS(LS_KEYS.galleryViewMode, state.galleryViewMode);
  syncGalleryViewModeUI();
  applyFilters();
}

// 縮圖模式卡片（只顯示純圖片・2x1 並排，點擊圖片開啟詳情）
function buildCompactCardHTML(item) {
  const expired = isExpiredItem(item);
  const imgSrc = safeUrl(item.imageUrl, EMPTY_IMAGE_PLACEHOLDER);
  const safeId = escapeAttrJs(item.id);
  return `
    <article onclick="openDetailModal('${safeId}')" title="${escapeHtml(item.title || '查看應援作品詳情')}" class="work-card-item theme-surface rounded-xl sm:rounded-2xl overflow-hidden card-hover cursor-pointer ${expired ? 'card-expired' : ''}">
      <div class="relative aspect-[10/7] bg-gray-100 overflow-hidden">
        <img src="${imgSrc}" alt="${escapeHtml(item.title || '應援作品')}" class="w-full h-full object-cover" loading="lazy" decoding="async" />
      </div>
    </article>
  `;
}

function resetFilters() {
  state.activeCategory = '全部';
  const si = document.getElementById('search-input');
  const sf = document.getElementById('session-filter');
  const ss = document.getElementById('sort-select');
  if (si) si.value = '';
  if (sf) sf.value = '全部';
  if (ss) ss.value = 'newest';
  renderCategoryPills();
  applyFilters(true);
}

function scrollToWall() {
  if (state.currentTab !== 'gallery' && typeof window.switchTab === 'function') {
    window.switchTab('gallery');
  }
  const el = document.getElementById('wall-anchor');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function jumpToSession(sessionVal) {
  if (state.currentTab !== 'gallery' && typeof window.switchTab === 'function') {
    window.switchTab('gallery');
  }
  const sf = document.getElementById('session-filter');
  if (sf && [...sf.options].some((o) => o.value === sessionVal)) {
    sf.value = sessionVal;
  }
  applyFilters(true);
  const el = document.getElementById('wall-anchor');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function mergeAndRender() {
  state.allItems = [...state.remoteItems];
  const tabEl = document.getElementById('tab-gallery');
  const isGalleryVisible = state.currentTab === 'gallery' && (!tabEl || !tabEl.classList.contains('hidden'));
  if (isGalleryVisible) {
    galleryNeedsRender = false;
    applyFilters();
  } else {
    galleryNeedsRender = true;
  }
  updateQueueUI();
  syncNotifBadge();
}

function flushPendingGalleryRender() {
  if (!galleryNeedsRender) return;
  galleryNeedsRender = false;
  applyFilters();
}

// =========================================================================
// 卡片 HTML 建構（同時供即時預覽使用）
// =========================================================================
function buildSessionTagHTML(session, isModal = false) {
  const label = String(session || '').trim() || '全場通用';
  let style = 'background-color: var(--bg-soft); color: var(--secondary); border: 1px solid var(--border-subtle);';
  if (label.includes('高雄') && !label.includes('台北') && !label.includes('臺北')) {
    style = 'background-color: var(--primary-soft); color: var(--primary);';
  } else if ((label.includes('台北') || label.includes('臺北')) && !label.includes('高雄')) {
    style = 'background-color: rgba(75, 49, 84, 0.11); color: var(--secondary);';
  }
  const sizeCls = isModal ? 'px-2.5 py-0.5 text-[11px]' : 'px-2 py-0.5 text-[10px]';
  return `<span class="inline-flex items-center ${sizeCls} rounded-full font-bold shrink-0" style="${style}">${escapeHtml(label)}</span>`;
}

function buildCardHTML(item, isPreview = false) {
  const liked = state.likedIds.has(item.id);
  const inQueue = state.printQueue.some((q) => q.id === item.id);
  const expired = isExpiredItem(item);
  const imgSrc = safeUrl(item.imageUrl, EMPTY_IMAGE_PLACEHOLDER);
  const promoHref = safeHttpUrl(item.promoUrl || '');
  const safeId = escapeAttrJs(item.id);
  const safeCode = escapeAttrJs(item.ibonCode || '');

  const expiryBadge = expired
    ? `<span class="expired-badge px-2 py-0.5 rounded-full text-[10px] font-bold shadow-sm">編號已失效/過期</span>`
    : item.shareMode === 'ibon'
      ? (item.expiryMode === 'unlimited'
          ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold text-white shadow-sm" style="background-color: var(--ibon-green);">ibon 無期限</span>`
          : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-600 text-white shadow-sm">期限至 ${escapeHtml(item.expiryDate || '限時')}</span>`)
      : '';

  const isTicketCard = (item.category || '票夾') === '票夾';
  const codeBlock = item.shareMode === 'ibon' && item.ibonCode
    ? `<div class="rounded-xl p-2.5 flex items-center justify-between gap-2 border" style="background-color: ${expired ? '#F3F4F6' : 'var(--ibon-soft)'}; border-color: ${expired ? '#D1D5DB' : 'rgba(18,128,80,0.2)'};">
         <div class="min-w-0">
           <div class="text-[10px] font-bold uppercase tracking-wider" style="color: ${expired ? '#6B7280' : 'var(--ibon-green)'};">${expired ? '取件編號（已失效）' : 'ibon 取件編號'}</div>
           <div class="font-mono-code text-sm sm:text-base font-extrabold truncate ${expired ? 'line-through text-gray-500' : ''}" style="${expired ? '' : 'color: #0D5C39;'}">${escapeHtml(item.ibonCode)}</div>
         </div>
         <button type="button" ${isPreview ? 'disabled' : `onclick="event.stopPropagation(); copyIbonCode('${safeId}', '${safeCode}')"`} class="shrink-0 px-3 py-2 rounded-lg text-xs font-bold text-white transition active:scale-95 hover:opacity-90" style="background-color: ${expired ? '#6B7280' : 'var(--ibon-green)'};">
           ${expired ? '仍要複製' : '複製編號'}
         </button>
       </div>`
    : `<div class="rounded-xl p-2.5 flex items-center justify-between gap-2 theme-soft">
         <span class="text-xs font-semibold" style="color: var(--text-muted);">${isTicketCard ? (item.shareMode === 'ibon' ? '未填寫取件編號' : '原圖下載自印') : escapeHtml(item.category || '應援作品')}</span>
         <span class="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white border" style="border-color: var(--border-subtle); color: var(--secondary);">查看詳情</span>
       </div>`;

  return `
    <article ${isPreview ? '' : `data-work-id="${safeId}" onclick="openDetailModal('${safeId}')"`} class="${isPreview ? '' : 'work-card-item '}theme-surface rounded-2xl overflow-hidden flex flex-col ${isPreview ? '' : 'card-hover cursor-pointer'} ${expired ? 'card-expired' : ''}">
      <div class="preview-img-wrap relative aspect-[10/7] bg-gray-100 overflow-hidden">
        <img src="${imgSrc}" alt="${escapeHtml(item.title)}" class="w-full h-full object-cover" loading="lazy" decoding="async" />
        <div class="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5">
          ${item.pinned ? `<span class="pin-badge px-2 py-0.5 rounded-full text-[10px] font-bold shadow-sm inline-flex items-center gap-0.5">📌 置頂</span>` : ''}
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/95 shadow-sm" style="color: var(--secondary);">${escapeHtml(item.category || '應援')}</span>
          ${item.version ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-black/65 text-white">${escapeHtml(item.version)}</span>` : ''}
        </div>
        <div class="absolute top-2.5 right-2.5 flex flex-col items-end gap-1">
          ${expiryBadge}
          ${item.badgeNote ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-300 shadow-sm">${escapeHtml(item.badgeNote)}</span>` : ''}
        </div>
      </div>

      <div class="p-4 flex-1 flex flex-col gap-3">
        <div class="space-y-1">
          <h3 class="font-serif-tc font-bold text-base leading-snug line-clamp-2" style="color: var(--secondary);">${escapeHtml(item.title || '未命名應援作品')}</h3>
          <div class="flex flex-wrap items-center gap-1.5 text-xs" style="color: var(--text-muted);">
            <i data-lucide="user" class="w-3.5 h-3.5 shrink-0"></i>
            <span class="font-medium truncate max-w-[140px]">${escapeHtml(item.creator || '匿名 UAENA')}</span>
            ${item.handle ? `<span class="opacity-70 truncate max-w-[140px]">${escapeHtml(item.handle)}</span>` : ''}
            ${buildSessionTagHTML(item.session, false)}
          </div>
          <p class="text-xs line-clamp-2 leading-relaxed pt-0.5" style="color: var(--text-muted);">${escapeHtml(item.notes || (isTicketCard ? '點擊查看完整列印設定與說明' : '點擊查看作品詳情'))}</p>
        </div>

        ${(item.settings || []).length ? `
          <div class="flex flex-wrap gap-1.5">
            ${(item.settings || []).slice(0, 4).map((s) => `<span class="px-2 py-0.5 rounded-md text-[10px] font-semibold" style="background-color: var(--bg-soft); color: var(--secondary);">${escapeHtml(s)}</span>`).join('')}
          </div>` : ''}

        ${promoHref ? `
          <a href="${escapeHtml(promoHref)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" class="inline-flex items-center gap-1.5 text-[11px] font-bold hover:underline w-fit" style="color: var(--primary);">
            <i data-lucide="external-link" class="w-3.5 h-3.5"></i>宣傳文章連結
          </a>` : ''}
        <div class="mt-auto">${codeBlock}</div>

        <div class="pt-2 border-t flex items-center justify-between text-xs" style="border-color: var(--border-subtle);">
          <div class="flex items-center gap-3">
            <button type="button" data-role="like-btn" ${isPreview ? 'disabled' : `onclick="event.stopPropagation(); toggleLike('${safeId}')"`} class="inline-flex items-center gap-1 font-semibold transition hover:opacity-80 ${liked ? 'text-rose-500' : ''}" style="${liked ? '' : 'color: var(--text-muted);'}">
              <i data-lucide="heart" class="w-4 h-4 ${liked ? 'fill-rose-500' : ''}"></i>
              <span data-role="like-count">${item.likes || 0}</span>
            </button>
            <span class="inline-flex items-center gap-1" style="color: var(--text-muted);" title="留言數">
              <i data-lucide="message-circle" class="w-3.5 h-3.5"></i>
              <span data-role="comment-count">${isPreview ? 0 : getWorkCommentCount(item)}</span>
            </span>
            <span class="inline-flex items-center gap-1" style="color: var(--text-muted);" title="複製列印次數">
              <i data-lucide="copy" class="w-3.5 h-3.5"></i>
              <span data-role="copy-count">${item.copies || 0}</span>
            </span>
          </div>
          <button type="button" data-role="queue-btn" data-in-queue="${inQueue ? '1' : '0'}" ${isPreview ? 'disabled' : `onclick="event.stopPropagation(); toggleQueue('${safeId}')"`} class="inline-flex items-center gap-1 font-semibold px-2.5 py-1 rounded-full transition" style="${inQueue ? 'background-color: var(--primary-soft); color: var(--primary);' : 'color: var(--text-muted);'}">
            <i data-lucide="${inQueue ? 'bookmark-check' : 'bookmark-plus'}" class="w-4 h-4"></i>
            <span data-role="queue-label">${inQueue ? '已加清單' : '列印清單'}</span>
          </button>
        </div>
      </div>
    </article>
  `;
}

// 局部更新單張作品卡片數字與按鈕狀態（避免每次按讚、複製、開彈窗就整牆重繪）
function updateWorkCardUI(id) {
  const item = state.allItems.find((i) => i.id === id);
  if (!item) return;
  const grid = document.getElementById('gallery-grid');
  if (!grid) return;
  const card = [...grid.querySelectorAll('article[data-work-id]')].find((el) => el.dataset.workId === id);
  if (!card) return;

  const liked = state.likedIds.has(id);
  const inQueue = state.printQueue.some((q) => q.id === id);

  const likeBtn = card.querySelector('[data-role="like-btn"]');
  if (likeBtn) {
    likeBtn.classList.toggle('text-rose-500', liked);
    likeBtn.style.color = liked ? '' : 'var(--text-muted)';
    const likeIcon = likeBtn.querySelector('svg, i');
    if (likeIcon) likeIcon.classList.toggle('fill-rose-500', liked);
  }
  const likeCnt = card.querySelector('[data-role="like-count"]');
  if (likeCnt) likeCnt.textContent = String(item.likes || 0);

  const cmtCnt = card.querySelector('[data-role="comment-count"]');
  if (cmtCnt) cmtCnt.textContent = String(getWorkCommentCount(item));

  const copyCnt = card.querySelector('[data-role="copy-count"]');
  if (copyCnt) copyCnt.textContent = String(item.copies || 0);

  const qBtn = card.querySelector('[data-role="queue-btn"]');
  if (qBtn) {
    const wasInQueue = qBtn.dataset.inQueue === '1';
    qBtn.dataset.inQueue = inQueue ? '1' : '0';
    qBtn.style.backgroundColor = inQueue ? 'var(--primary-soft)' : '';
    qBtn.style.color = inQueue ? 'var(--primary)' : 'var(--text-muted)';
    if (wasInQueue !== inQueue) {
      qBtn.innerHTML = `<i data-lucide="${inQueue ? 'bookmark-check' : 'bookmark-plus'}" class="w-4 h-4"></i><span data-role="queue-label">${inQueue ? '已加清單' : '列印清單'}</span>`;
      refreshIcons();
    }
  }
}

// =========================================================================
// 複製編號、按讚、我的列印清單
// =========================================================================
async function copyIbonCode(id, code) {
  if (!requireMemberLogin('複製取件編號')) return;
  await copyText(code);
  showToast(`已複製取件編號：${code}`, 'success');

  const item = state.allItems.find((i) => i.id === id);
  if (item) {
    item.copies = (item.copies || 0) + 1;
    updateWorkCardUI(id);
    if (state.firebaseReady && !item.isSeed && !String(id).startsWith('local-')) {
      try {
        await adjustDocCounter('works', id, 'copies', 1);
      } catch (err) {
        console.warn('copy counter update skipped:', err);
      }
    } else if (String(id).startsWith('local-')) {
      const localList = getLS(LS_KEYS.fallbackItems, []);
      const target = localList.find((x) => x.id === id);
      if (target) {
        target.copies = item.copies;
        setLS(LS_KEYS.fallbackItems, localList);
        state.remoteItems = localList;
      }
    }
  }
}

async function toggleLike(id) {
  if (!requireMemberLogin('按讚作品')) return;
  const item = state.allItems.find((i) => i.id === id);
  if (!item) return;
  const already = state.likedIds.has(id);
  if (already) {
    state.likedIds.delete(id);
    item.likes = Math.max(0, (item.likes || 0) - 1);
  } else {
    state.likedIds.add(id);
    item.likes = (item.likes || 0) + 1;
  }
  setLS(LS_KEYS.likes, [...state.likedIds]);
  updateWorkCardUI(id);

  if (state.firebaseReady && !item.isSeed && !String(id).startsWith('local-')) {
    try {
      await adjustDocCounter('works', id, 'likes', already ? -1 : 1);
    } catch (err) {
      console.warn('like counter update skipped:', err);
    }
  } else if (String(id).startsWith('local-')) {
    const localList = getLS(LS_KEYS.fallbackItems, []);
    const target = localList.find((x) => x.id === id);
    if (target) {
      target.likes = item.likes;
      setLS(LS_KEYS.fallbackItems, localList);
      state.remoteItems = localList;
    }
  }
}

function toggleQueue(id) {
  if (!requireMemberLogin('加入列印清單')) return;
  const item = state.allItems.find((i) => i.id === id);
  if (!item) return;
  const idx = state.printQueue.findIndex((q) => q.id === id);
  if (idx >= 0) {
    state.printQueue.splice(idx, 1);
    showToast('已從列印清單移除');
  } else {
    state.printQueue.unshift({
      id: item.id,
      title: item.title,
      ibonCode: item.ibonCode || '',
      settings: item.settings || [],
      done: false
    });
    showToast('已加入「我的列印清單」', 'success');
  }
  setLS(LS_KEYS.queue, state.printQueue);
  updateQueueUI();
  updateWorkCardUI(id);
}

function toggleQueueDone(id) {
  const q = state.printQueue.find((x) => x.id === id);
  if (q) {
    q.done = !q.done;
    setLS(LS_KEYS.queue, state.printQueue);
    updateQueueUI();
  }
}

function clearCompletedQueue() {
  const removedIds = state.printQueue.filter((q) => q.done).map((q) => q.id);
  state.printQueue = state.printQueue.filter((q) => !q.done);
  setLS(LS_KEYS.queue, state.printQueue);
  updateQueueUI();
  removedIds.forEach((rid) => updateWorkCardUI(rid));
}

function updateQueueUI() {
  const total = state.printQueue.length;
  const doneCount = state.printQueue.filter((q) => q.done).length;
  const b1 = document.getElementById('queue-count-badge');
  const b2 = document.getElementById('mob-queue-badge');
  const pt = document.getElementById('queue-progress-text');
  const pb = document.getElementById('queue-progress-bar');
  if (b1) b1.textContent = String(total);
  if (b2) b2.textContent = String(total);
  if (pt) pt.textContent = `已完成 ${doneCount} / ${total} 件`;
  if (pb) pb.style.width = total > 0 ? `${Math.round((doneCount / total) * 100)}%` : '0%';

  const drawer = document.getElementById('queue-drawer');
  if (drawer && drawer.classList.contains('translate-x-full')) return;
  const container = document.getElementById('queue-list-container');
  if (!container) return;

  if (total === 0) {
    container.innerHTML = `
      <div class="text-center py-12 px-4 space-y-2">
        <div class="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center bg-white border" style="border-color: var(--border-subtle); color: var(--text-muted);">
          <i data-lucide="bookmark" class="w-6 h-6"></i>
        </div>
        <p class="text-sm font-bold">清單目前是空的</p>
        <p class="text-xs" style="color: var(--text-muted);">在應援牆點擊「列印清單」收藏想印的票夾與小卡，去 7-11 時就能一次核對！</p>
      </div>`;
  } else {
    container.innerHTML = state.printQueue.map((q) => {
      const qId = escapeAttrJs(q.id);
      const qCode = escapeAttrJs(q.ibonCode || '');
      const liveItem = state.allItems.find((x) => x.id === q.id);
      const qImg = safeUrl(liveItem?.imageUrl || q.imageUrl, EMPTY_IMAGE_PLACEHOLDER);
      return `
        <div class="bg-white rounded-2xl p-3 border flex gap-3 items-start ${q.done ? 'opacity-65' : ''}" style="border-color: var(--border-subtle);">
          <input type="checkbox" ${q.done ? 'checked' : ''} onchange="toggleQueueDone('${qId}')" class="w-4 h-4 mt-1 rounded accent-[#128050] cursor-pointer" />
          <img src="${qImg}" alt="" class="w-14 h-14 rounded-xl object-cover shrink-0 bg-gray-100" loading="lazy" decoding="async" />
          <div class="flex-1 min-w-0 space-y-1">
            <div class="text-xs font-bold truncate ${q.done ? 'line-through' : ''}" style="color: var(--secondary);">${escapeHtml(q.title)}</div>
            ${q.ibonCode ? `
              <div class="flex items-center justify-between gap-2 bg-[#128050]/10 px-2 py-1 rounded-lg">
                <span class="font-mono-code text-xs font-extrabold text-[#0D5C39] truncate">${escapeHtml(q.ibonCode)}</span>
                <button type="button" onclick="copyIbonCode('${qId}', '${qCode}')" class="text-[10px] font-bold text-white bg-[#128050] px-2 py-0.5 rounded">複製</button>
              </div>` : `<div class="text-[10px]" style="color: var(--text-muted);">原圖下載自印</div>`}
            <div class="flex flex-wrap gap-1">
              ${(q.settings || []).slice(0, 3).map((s) => `<span class="text-[9px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">${escapeHtml(s)}</span>`).join('')}
            </div>
          </div>
          <button type="button" onclick="toggleQueue('${qId}')" class="text-gray-400 hover:text-red-500 p-1" title="移出清單">
            <i data-lucide="trash-2" class="w-4 h-4"></i>
          </button>
        </div>
      `;
    }).join('');
  }
  refreshIcons();
}

function openQueueDrawer() {
  if (!requireMemberLogin('查看列印清單')) return;
  document.getElementById('queue-drawer-backdrop')?.classList.remove('hidden');
  document.getElementById('queue-drawer')?.classList.remove('translate-x-full');
  updateQueueUI();
}

function closeQueueDrawer() {
  document.getElementById('queue-drawer-backdrop')?.classList.add('hidden');
  document.getElementById('queue-drawer')?.classList.add('translate-x-full');
}

// =========================================================================
// 詳情彈窗 + QR 燈箱 + 純原圖直接下載 + 返圖留言（work_comments）
// =========================================================================
function openDetailModal(id) {
  const item = state.allItems.find((i) => i.id === id);
  if (!item) return;
  state.currentDetailItemId = id;
  currentWorkComments = [];
  workCommentsCurrentPage = 1;
  editingWorkCommentId = '';
  const expired = isExpiredItem(item);
  const loggedIn = isMemberLoggedIn();
  const canEdit = !item.isSeed && loggedIn && isOwnerOfRecord(item);
  const canDelete = !item.isSeed && loggedIn && isOwnerOfRecord(item) && String(id).startsWith('local-');
  const isTicketWork = (item.category || '票夾') === '票夾';
  const rawImgSrc = safeUrl(item.imageUrl, '');
  const imgSrc = rawImgSrc || EMPTY_IMAGE_PLACEHOLDER;
  const qrSrc = safeUrl(item.qrUrl, '');
  const promoHref = safeHttpUrl(item.promoUrl || '');
  const safeId = escapeAttrJs(item.id);
  const safeCode = escapeAttrJs(item.ibonCode || '');
  const safeQrAttr = escapeAttrJs(qrSrc);

  const body = document.getElementById('detail-modal-body');
  if (!body) return;

  body.innerHTML = `
    <div class="grid md:grid-cols-12 gap-6 items-start">
      <div class="md:col-span-6 space-y-3">
        ${qrSrc ? `
          <div class="flex gap-2 p-1 rounded-xl theme-soft">
            <button type="button" onclick="switchModalMedia('preview')" id="mm-btn-preview" class="flex-1 py-1.5 rounded-lg text-xs font-bold bg-white shadow-sm">預覽圖</button>
            <button type="button" onclick="switchModalMedia('qr')" id="mm-btn-qr" class="flex-1 py-1.5 rounded-lg text-xs font-bold opacity-70">QR Code</button>
          </div>` : ''}
        <div class="rounded-2xl overflow-hidden bg-gray-100 border" style="border-color: var(--border-subtle);">
          <img id="modal-media-preview" src="${imgSrc}" alt="${escapeHtml(item.title)}" class="w-full h-auto max-h-[420px] object-contain mx-auto" decoding="async" />
          ${qrSrc ? `
            <div id="modal-media-qr" class="hidden p-6 bg-white text-center space-y-3">
              <img src="${qrSrc}" alt="QR Code" onclick="openQrLightbox('${safeQrAttr}', '${safeCode}')" class="max-h-64 mx-auto cursor-zoom-in border rounded-xl p-2" />
              <p class="text-xs font-semibold text-[#128050]">點擊 QR Code 截圖可全螢幕放大掃描</p>
              <button type="button" onclick="downloadUploadedImage('${safeId}', 'qr')" class="w-full py-2.5 px-4 rounded-xl text-xs font-bold btn-secondary inline-flex items-center justify-center gap-1.5">
                <i data-lucide="download" class="w-4 h-4"></i>下載 QR Code 圖片
              </button>
            </div>` : ''}
        </div>
        ${(isTicketWork && rawImgSrc) ? `
          <div id="modal-main-download-wrap" class="flex flex-wrap gap-2">
            <button type="button" onclick="downloadUploadedImage('${safeId}', 'main')" class="w-full py-2.5 px-4 rounded-xl text-xs font-bold btn-secondary inline-flex items-center justify-center gap-1.5">
              <i data-lucide="download" class="w-4 h-4"></i>下載圖片
            </button>
          </div>` : ''}
      </div>

      <div class="md:col-span-6 space-y-4">
        <div class="flex flex-wrap gap-1.5">
          ${item.pinned ? `<span class="pin-badge px-2.5 py-0.5 rounded-full text-xs font-bold">📌 置頂</span>` : ''}
          ${expired ? `<span class="expired-badge px-2.5 py-0.5 rounded-full text-xs font-bold">已標記失效／過期</span>` : ''}
          <span class="px-2.5 py-0.5 rounded-full text-xs font-bold" style="background-color: var(--primary-soft); color: var(--primary);">${escapeHtml(item.category)}</span>
          ${item.version ? `<span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-gray-100">${escapeHtml(item.version)}</span>` : ''}
          ${item.badgeNote ? `<span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">${escapeHtml(item.badgeNote)}</span>` : ''}
        </div>

        <div>
          <h2 class="font-serif-tc text-xl sm:text-2xl font-bold leading-snug" style="color: var(--secondary);">${escapeHtml(item.title || '未命名應援作品')}</h2>
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs mt-1.5" style="color: var(--text-muted);">
            <span>創作者：<strong>${escapeHtml(item.creator || '匿名 UAENA')}</strong>${item.handle ? ` <span class="opacity-80">(${escapeHtml(item.handle)})</span>` : ''}</span>
            ${buildSessionTagHTML(item.session, true)}
          </div>
        </div>

        ${item.shareMode === 'ibon' && item.ibonCode ? `
          <div class="rounded-2xl p-4 border-2 space-y-2" style="background-color: ${expired ? '#F3F4F6' : 'var(--ibon-soft)'}; border-color: ${expired ? '#9CA3AF' : 'var(--ibon-green)'};">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-bold" style="color: ${expired ? '#4B5563' : '#128050'};">7-ELEVEN ibon 取件編號</span>
              <span class="text-[11px] font-bold text-white px-2 py-0.5 rounded-full" style="background-color: ${expired ? '#7C2D12' : '#128050'};">${expired ? '已失效/過期' : (item.expiryMode === 'unlimited' ? '無期限' : `期限 ${escapeHtml(item.expiryDate)}`)}</span>
            </div>
            <div class="font-mono-code text-2xl sm:text-3xl font-extrabold break-all ${expired ? 'line-through text-gray-500' : 'text-[#0D5C39]'}">${escapeHtml(item.ibonCode)}</div>
            ${item.fileName ? `<div class="text-[11px] text-gray-600">檔案資訊：${escapeHtml(item.fileName)}</div>` : ''}
            <button type="button" onclick="copyIbonCode('${safeId}', '${safeCode}')" class="w-full py-2.5 rounded-xl text-sm font-bold text-white hover:opacity-95 transition" style="background-color: ${expired ? '#6B7280' : '#128050'};">
              一鍵複製取件編號
            </button>
          </div>` : ''}

        ${(item.settings || []).length ? `
          <div class="rounded-2xl p-4 bg-amber-50 border border-amber-200 space-y-2">
            <div class="text-xs font-bold text-amber-900 flex items-center gap-1.5">
              <i data-lucide="alert-circle" class="w-4 h-4"></i>重要！建議列印設定
            </div>
            <div class="flex flex-wrap gap-1.5">
              ${(item.settings || []).map((s) => `<span class="px-2.5 py-1 rounded-lg bg-white border border-amber-200 text-xs font-bold text-amber-900">${escapeHtml(s)}</span>`).join('')}
            </div>
            ${item.notes ? `<p class="text-xs leading-relaxed text-amber-950/85 whitespace-pre-line pt-1">${escapeHtml(item.notes)}</p>` : ''}
          </div>` : (item.notes ? `
          <div class="rounded-2xl p-4 theme-soft space-y-1.5">
            <div class="text-xs font-bold flex items-center gap-1.5" style="color: var(--secondary);">
              <i data-lucide="file-text" class="w-4 h-4" style="color: var(--primary);"></i>作品說明／提醒
            </div>
            <p class="text-xs leading-relaxed whitespace-pre-line" style="color: var(--text-main);">${escapeHtml(item.notes)}</p>
          </div>` : '')}

        ${promoHref ? `
          <a href="${escapeHtml(promoHref)}" target="_blank" rel="noopener noreferrer" class="flex items-center justify-between gap-2 p-3 rounded-2xl border hover:opacity-90 transition" style="background-color: var(--primary-soft); border-color: rgba(147,91,144,0.28); color: var(--primary);">
            <div class="min-w-0">
              <div class="text-[11px] font-bold">宣傳文章連結</div>
              <div class="text-xs truncate opacity-85">${escapeHtml(promoHref)}</div>
            </div>
            <i data-lucide="external-link" class="w-4 h-4 shrink-0"></i>
          </a>` : ''}

        <div class="flex flex-wrap items-center gap-3 text-xs">
          ${canEdit ? `
            <button type="button" onclick="openUserEditWorkModal('${safeId}')" class="font-bold hover:underline inline-flex items-center gap-1" style="color: var(--primary);">
              <i data-lucide="pencil" class="w-3.5 h-3.5"></i>編輯作品
            </button>` : ''}
          ${!item.isSeed ? `
            <button type="button" onclick="openReportModal('work', '${safeId}', '${escapeAttrJs(item.title)}')" class="font-semibold text-amber-700 hover:underline inline-flex items-center gap-1">
              <i data-lucide="flag" class="w-3.5 h-3.5"></i>回報編號失效 / 檢舉
            </button>` : ''}
          ${canDelete ? `
            <button type="button" onclick="confirmDeleteWork('${safeId}')" class="font-bold text-red-600 hover:underline inline-flex items-center gap-1">
              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>刪除作品
            </button>` : ''}
        </div>

        <div class="pt-4 border-t space-y-3" style="border-color: var(--border-subtle);">
          <div id="modal-comments-header" class="flex flex-wrap items-center justify-between gap-2">
            <h4 class="font-serif-tc font-bold text-sm" style="color: var(--secondary);">留言區 (<span id="modal-comments-count">${getWorkCommentCount(item)}</span>)</h4>
            <div class="flex items-center gap-2 shrink-0">
              <div class="inline-flex items-center p-0.5 rounded-lg theme-soft" role="group" aria-label="每頁顯示留言則數">
                <button type="button" id="wc-size-btn-5" onclick="setWorkCommentsPageSize(5)" aria-pressed="${workCommentsPageSize === 5 ? 'true' : 'false'}" class="px-2 py-0.5 rounded-md text-[11px] font-bold transition ${workCommentsPageSize === 5 ? 'bg-white shadow-sm' : 'opacity-70 hover:opacity-100'}" style="color: ${workCommentsPageSize === 5 ? 'var(--secondary)' : 'var(--text-muted)'};">5 則</button>
                <button type="button" id="wc-size-btn-10" onclick="setWorkCommentsPageSize(10)" aria-pressed="${workCommentsPageSize === 10 ? 'true' : 'false'}" class="px-2 py-0.5 rounded-md text-[11px] font-bold transition ${workCommentsPageSize === 10 ? 'bg-white shadow-sm' : 'opacity-70 hover:opacity-100'}" style="color: ${workCommentsPageSize === 10 ? 'var(--secondary)' : 'var(--text-muted)'};">10 則</button>
              </div>
              <button type="button" onclick="loadComments('${safeId}', true)" class="inline-flex items-center gap-1 text-[11px] font-semibold hover:underline" style="color: var(--text-muted);" title="重新載入最新留言"><i data-lucide="refresh-cw" class="w-3 h-3"></i><span>更新</span></button>
            </div>
          </div>
          <div id="modal-comments-list" class="space-y-2 ${workCommentsPageSize === 10 ? 'max-h-[34rem]' : 'max-h-[28rem]'} overflow-y-auto pr-1">
            <p class="text-xs" style="color: var(--text-muted);">載入留言中...</p>
          </div>
          <nav id="modal-comments-pagination" aria-label="留言區分頁" class="hidden pt-1 flex flex-col items-center gap-1.5"></nav>
          ${loggedIn ? `
            <form onsubmit="submitComment(event, '${safeId}')" class="flex gap-2">
              <input id="comment-input" type="text" required maxlength="300" placeholder="${isUploadsBlocked() ? '目前暫停新增留言' : '請輸入'}" ${isUploadsBlocked() ? 'disabled' : ''} class="flex-1 px-3 py-2 rounded-xl text-xs border outline-none disabled:opacity-60" style="background-color: var(--bg-paper); border-color: var(--border-subtle);" />
              <button type="submit" ${isUploadsBlocked() ? 'disabled' : ''} class="btn-primary px-4 py-2 rounded-xl text-xs font-bold shrink-0 disabled:opacity-50">送出</button>
            </form>` : `
            <div class="rounded-xl p-3 theme-soft flex items-center justify-between gap-2 text-xs">
              <span style="color: var(--text-muted);">目前為訪客模式，登入後即可留言</span>
              <button type="button" onclick="openMemberAuthModal('register')" class="shrink-0 btn-primary px-3 py-1.5 rounded-lg font-bold">登入 / 註冊</button>
            </div>` }
        </div>
      </div>
    </div>
  `;

  document.getElementById('detail-modal')?.classList.remove('hidden');
  refreshIcons();
  loadComments(id);
}

function closeDetailModal() {
  activeWorkCommentReqId += 1;
  document.getElementById('detail-modal')?.classList.add('hidden');
  currentWorkComments = [];
  workCommentsCurrentPage = 1;
  editingWorkCommentId = '';
  state.currentDetailItemId = null;
}

function switchModalMedia(mode) {
  const p = document.getElementById('modal-media-preview');
  const q = document.getElementById('modal-media-qr');
  const bp = document.getElementById('mm-btn-preview');
  const bq = document.getElementById('mm-btn-qr');
  const dlMain = document.getElementById('modal-main-download-wrap');
  if (!p || !q || !bp || !bq) return;
  if (mode === 'qr') {
    p.classList.add('hidden'); q.classList.remove('hidden');
    dlMain?.classList.add('hidden');
    bq.classList.add('bg-white', 'shadow-sm'); bq.classList.remove('opacity-70');
    bp.classList.remove('bg-white', 'shadow-sm'); bp.classList.add('opacity-70');
  } else {
    q.classList.add('hidden'); p.classList.remove('hidden');
    dlMain?.classList.remove('hidden');
    bp.classList.add('bg-white', 'shadow-sm'); bp.classList.remove('opacity-70');
    bq.classList.remove('bg-white', 'shadow-sm'); bq.classList.add('opacity-70');
  }
}

function openQrLightbox(url, code) {
  const img = document.getElementById('qr-lightbox-img');
  const cd = document.getElementById('qr-lightbox-code');
  if (img) img.src = safeUrl(url, '');
  if (cd) cd.textContent = code || '';
  document.getElementById('qr-lightbox')?.classList.remove('hidden');
}

function closeQrLightbox() {
  document.getElementById('qr-lightbox')?.classList.add('hidden');
}

// 直接下載上傳的原始圖片（不重繪 Canvas、不添加任何邊框或文字資訊）
function getImageExt(url, mime = '') {
  const m = String(mime || '').toLowerCase();
  if (m.includes('png')) return '.png';
  if (m.includes('webp')) return '.webp';
  if (m.includes('gif')) return '.gif';
  if (m.includes('jpeg') || m.includes('jpg')) return '.jpg';

  const s = String(url || '');
  const dataMatch = s.match(/^data:image\/([a-z0-9+]+);/i);
  if (dataMatch) {
    const sub = dataMatch[1].toLowerCase();
    if (sub === 'jpeg' || sub === 'jpg') return '.jpg';
    if (sub === 'svg+xml') return '.svg';
    return `.${sub}`;
  }
  try {
    const pathname = /^https?:/i.test(window.location.href)
      ? new URL(s, window.location.href).pathname
      : new URL(s).pathname;
    const extMatch = pathname.match(/\.(jpg|jpeg|png|webp|gif)$/i);
    if (extMatch) return extMatch[0].toLowerCase() === '.jpeg' ? '.jpg' : extMatch[0].toLowerCase();
  } catch {}
  return '.jpg';
}

function buildDownloadFilename(item, url, kind = 'main', mime = '') {
  const fallbackBase = kind === 'qr' ? 'ibon-qr' : 'iu-image';
  const rawBase = kind === 'qr'
    ? (item.ibonCode ? `${item.ibonCode}-qr` : fallbackBase)
    : (item.fileName || item.title || fallbackBase);
  const cleaned = String(rawBase)
    .replace(/\.(pdf|jpe?g|png|webp|gif|svg)$/i, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim();
  const ext = getImageExt(url, mime);
  return `${cleaned || fallbackBase}${ext}`;
}

async function downloadUploadedImage(id, kind = 'main') {
  if (!requireMemberLogin('下載圖片')) return;
  const item = state.allItems.find((i) => i.id === id);
  if (!item) return;
  if (kind === 'main' && (item.category || '票夾') !== '票夾') {
    showToast('僅「票夾」分類提供下載圖片功能');
    return;
  }
  const rawUrl = kind === 'qr' ? safeUrl(item.qrUrl, '') : safeUrl(item.imageUrl, '');
  if (!rawUrl) {
    showToast(kind === 'qr' ? '此作品未上傳 QR Code 圖片' : '此作品未上傳圖片');
    return;
  }

  if (rawUrl.startsWith('data:image/')) {
    const link = document.createElement('a');
    link.href = rawUrl;
    link.download = buildDownloadFilename(item, rawUrl, kind);
    document.body.appendChild(link);
    link.click();
    link.remove();
    showToast('已開始下載圖片！', 'success');
    return;
  }

  // 遠端圖片（如 Firebase Storage URL）優先轉 Blob 下載以保留原圖與檔名
  try {
    const resp = await fetch(rawUrl);
    if (!resp.ok) throw new Error('fetch failed');
    const blob = await resp.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = buildDownloadFilename(item, rawUrl, kind, blob.type);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    showToast('已開始下載圖片！', 'success');
  } catch {
    window.open(rawUrl, '_blank', 'noopener,noreferrer');
    showToast('已於新分頁開啟圖片，請另存新檔');
  }
}

async function loadComments(workId, force = false) {
  const listEl = document.getElementById('modal-comments-list');
  if (!listEl) return;
  if (force) workCommentsCurrentPage = 1;
  const reqId = ++activeWorkCommentReqId;

  if (state.firebaseReady && !String(workId).startsWith('seed-') && !String(workId).startsWith('local-')) {
    const cached = workCommentsCache.get(workId);
    if (!force && cached && (Date.now() - cached.ts) < WORK_COMMENTS_CACHE_TTL_MS) {
      state.workCommentCounts[workId] = cached.items.length;
      const w = state.allItems.find((x) => x.id === workId);
      if (w) w.commentsCount = cached.items.length;
      updateWorkCardUI(workId);
      markWorkCommentsSeen(workId, cached.items);
      renderComments(cached.items);
      return;
    }
    try {
      const items = await fetchWorkCommentsOnce(workId);
      workCommentsCache.set(workId, { ts: Date.now(), items });
      if (reqId !== activeWorkCommentReqId || state.currentDetailItemId !== workId) return;
      state.workCommentCounts[workId] = items.length;
      const w = state.allItems.find((x) => x.id === workId);
      if (w) w.commentsCount = items.length;
      updateWorkCardUI(workId);
      markWorkCommentsSeen(workId, items);
      renderComments(items);
    } catch (err) {
      console.warn('work_comments fetch error:', err);
      if (reqId === activeWorkCommentReqId && state.currentDetailItemId === workId) {
        renderComments(cached ? cached.items : []);
      }
    }
  } else {
    const all = getLS(LS_KEYS.fallbackComments, {});
    const arr = all[workId] || [];
    state.workCommentCounts[workId] = arr.length;
    const w = state.allItems.find((x) => x.id === workId);
    if (w) w.commentsCount = arr.length;
    updateWorkCardUI(workId);
    markWorkCommentsSeen(workId, arr);
    renderComments(arr);
  }
}

function syncWorkCommentsPageSizeUI() {
  [5, 10].forEach((sz) => {
    const btn = document.getElementById(`wc-size-btn-${sz}`);
    if (!btn) return;
    const active = workCommentsPageSize === sz;
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.className = active
      ? 'px-2 py-0.5 rounded-md text-[11px] font-bold transition bg-white shadow-sm'
      : 'px-2 py-0.5 rounded-md text-[11px] font-bold transition opacity-70 hover:opacity-100';
    btn.style.color = active ? 'var(--secondary)' : 'var(--text-muted)';
  });
  const list = document.getElementById('modal-comments-list');
  if (list) {
    list.classList.toggle('max-h-[28rem]', workCommentsPageSize !== 10);
    list.classList.toggle('max-h-[34rem]', workCommentsPageSize === 10);
  }
}

function renderWorkCommentsPagination(totalItems, totalPages, rangeStart, rangeEnd) {
  const nav = document.getElementById('modal-comments-pagination');
  if (!nav) return;
  if (totalItems <= workCommentsPageSize || totalPages <= 1) {
    nav.innerHTML = '';
    nav.classList.add('hidden');
    return;
  }
  const prevDisabled = workCommentsCurrentPage <= 1;
  const nextDisabled = workCommentsCurrentPage >= totalPages;
  const pages = buildGalleryPageNumbers(workCommentsCurrentPage, totalPages);

  const pageBtns = pages.map((p) => {
    if (p === '...') {
      return `<span class="px-1 py-0.5 text-[11px] font-bold select-none" style="color: var(--text-muted);">…</span>`;
    }
    const active = p === workCommentsCurrentPage;
    return `<button type="button" onclick="goToWorkCommentsPage(${p})" ${active ? 'aria-current="page"' : ''} class="min-w-[28px] h-7 px-2 rounded-lg text-[11px] font-bold border transition ${active ? 'pill-active shadow-sm' : 'bg-white hover:opacity-85'}" style="${active ? '' : 'border-color: var(--border-subtle); color: var(--secondary);'}">${p}</button>`;
  }).join('');

  const rangeText = rangeStart === rangeEnd
    ? `顯示第 ${rangeStart} 則`
    : `顯示第 ${rangeStart}–${rangeEnd} 則`;

  nav.innerHTML = `
    <div class="flex flex-wrap items-center justify-center gap-1">
      <button type="button" onclick="goToWorkCommentsPage(${workCommentsCurrentPage - 1})" ${prevDisabled ? 'disabled' : ''} class="h-7 px-2 rounded-lg text-[11px] font-bold border bg-white inline-flex items-center gap-0.5 transition hover:opacity-85 disabled:opacity-40 disabled:cursor-not-allowed" style="border-color: var(--border-subtle); color: var(--secondary);">
        <i data-lucide="chevron-left" class="w-3.5 h-3.5"></i><span>上一頁</span>
      </button>
      ${pageBtns}
      <button type="button" onclick="goToWorkCommentsPage(${workCommentsCurrentPage + 1})" ${nextDisabled ? 'disabled' : ''} class="h-7 px-2 rounded-lg text-[11px] font-bold border bg-white inline-flex items-center gap-0.5 transition hover:opacity-85 disabled:opacity-40 disabled:cursor-not-allowed" style="border-color: var(--border-subtle); color: var(--secondary);">
        <span>下一頁</span><i data-lucide="chevron-right" class="w-3.5 h-3.5"></i>
      </button>
    </div>
    <p class="text-[10px]" style="color: var(--text-muted);">第 ${workCommentsCurrentPage} / ${totalPages} 頁・${rangeText}，共 ${totalItems} 則（最新優先）</p>
  `;
  nav.classList.remove('hidden');
}

function setWorkCommentsPageSize(size) {
  const next = Number(size) === 10 ? 10 : 5;
  if (next === workCommentsPageSize) return;
  workCommentsPageSize = next;
  workCommentsCurrentPage = 1;
  setLS(WORK_COMMENTS_PAGE_SIZE_KEY, next);
  renderComments(currentWorkComments);
}

function goToWorkCommentsPage(page) {
  const next = Number(page);
  if (!Number.isFinite(next)) return;
  const totalPages = Math.max(1, Math.ceil(currentWorkComments.length / workCommentsPageSize));
  const target = Math.min(totalPages, Math.max(1, Math.floor(next)));
  if (target === workCommentsCurrentPage) return;
  workCommentsCurrentPage = target;
  renderComments(currentWorkComments);
  const list = document.getElementById('modal-comments-list');
  if (list) list.scrollTop = 0;
  const hdr = document.getElementById('modal-comments-header');
  if (hdr && typeof hdr.scrollIntoView === 'function') {
    hdr.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function renderComments(comments) {
  currentWorkComments = sortCommentsNewestFirst(Array.isArray(comments) ? comments : []);
  syncWorkCommentsPageSizeUI();
  const list = document.getElementById('modal-comments-list');
  const cntEl = document.getElementById('modal-comments-count');
  if (cntEl) cntEl.textContent = String(currentWorkComments.length);
  if (!list) return;
  if (!currentWorkComments.length) {
    workCommentsCurrentPage = 1;
    editingWorkCommentId = '';
    list.innerHTML = `<p class="text-xs py-2" style="color: var(--text-muted);">還沒有留言，快來留下一句感謝給創作者吧！</p>`;
    renderWorkCommentsPagination(0, 1, 0, 0);
    return;
  }

  const totalItems = currentWorkComments.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / workCommentsPageSize));
  if (workCommentsCurrentPage > totalPages) workCommentsCurrentPage = totalPages;
  if (workCommentsCurrentPage < 1) workCommentsCurrentPage = 1;
  const startIdx = (workCommentsCurrentPage - 1) * workCommentsPageSize;
  const pageComments = currentWorkComments.slice(startIdx, startIdx + workCommentsPageSize);

  // 若正在編輯留言且即時監聽重新渲染，保留使用者輸入中的草稿與游標位置
  const existingEditEl = editingWorkCommentId ? document.getElementById('edit-work-comment-input') : null;
  const preservedDraft = existingEditEl ? existingEditEl.value : null;
  const wasEditFocused = Boolean(existingEditEl && document.activeElement === existingEditEl);
  const selStart = existingEditEl ? existingEditEl.selectionStart : null;
  const selEnd = existingEditEl ? existingEditEl.selectionEnd : null;

  if (editingWorkCommentId && !pageComments.some((x) => x.id === editingWorkCommentId)) {
    editingWorkCommentId = '';
  }

  const loggedIn = isMemberLoggedIn();
  const workId = state.currentDetailItemId || '';
  const safeWorkId = escapeAttrJs(workId);

  list.innerHTML = pageComments.map((c) => {
    const cId = escapeAttrJs(c.id);
    const canManage = !c.isSeed && loggedIn && isOwnerOfRecord(c);
    const isEditing = canManage && editingWorkCommentId === c.id;
    return `
      <div id="work-comment-${escapeHtml(c.id)}" class="rounded-xl px-3 py-2 theme-soft text-xs space-y-1">
        <div class="flex items-center justify-between gap-2">
          <span class="font-bold truncate" style="color: var(--secondary);">${escapeHtml(c.author || 'UAENA')}</span>
          <span class="text-[10px] shrink-0 tabular-nums" style="color: var(--text-muted);"${c.editedAtMs ? ` title="編輯於 ${formatMonthDayTime(c.editedAtMs)}"` : ''}>${formatMonthDayTime(c.createdAtMs)}${c.editedAtMs ? '（已編輯）' : ''}</span>
        </div>
        ${isEditing ? `
          <form onsubmit="saveEditWorkComment(event, '${safeWorkId}', '${cId}')" class="space-y-1.5 pt-0.5">
            <textarea id="edit-work-comment-input" rows="2" required maxlength="300" placeholder="輸入修改後的留言內容..." class="w-full px-2.5 py-1.5 rounded-lg border text-xs outline-none resize-y leading-relaxed max-h-32" style="border-color: var(--primary); background-color: var(--bg-paper); color: var(--text-main);" onkeydown="handleEditWorkCommentKeydown(event, '${safeWorkId}', '${cId}')">${escapeHtml(c.text || '')}</textarea>
            <div class="flex items-center justify-between gap-2">
              <span class="text-[10px]" style="color: var(--text-muted);">Esc 取消・Ctrl/Cmd + Enter 儲存</span>
              <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" onclick="cancelEditWorkComment()" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold border bg-white hover:bg-gray-50" style="border-color: var(--border-subtle); color: var(--text-muted);">取消</button>
                <button type="submit" id="edit-work-comment-save-btn" class="px-2.5 py-1 rounded-lg text-[11px] font-bold btn-primary disabled:opacity-50">儲存</button>
              </div>
            </div>
          </form>` : `
          <div class="whitespace-pre-line break-words leading-relaxed" style="color: var(--text-main);">${escapeHtml(c.text)}</div>
          ${canManage ? `
            <div class="flex items-center justify-end gap-3 pt-0.5 text-[11px]">
              <button type="button" onclick="startEditWorkComment('${cId}')" class="font-semibold hover:underline inline-flex items-center gap-0.5" style="color: var(--primary);">
                <i data-lucide="pencil" class="w-3 h-3"></i><span>編輯</span>
              </button>
              <button type="button" onclick="confirmDeleteWorkComment('${safeWorkId}', '${cId}')" class="font-semibold text-red-600 hover:underline inline-flex items-center gap-0.5">
                <i data-lucide="trash-2" class="w-3 h-3"></i><span>刪除</span>
              </button>
            </div>` : ''}`}
      </div>
    `;
  }).join('');
  renderWorkCommentsPagination(totalItems, totalPages, startIdx + 1, startIdx + pageComments.length);
  refreshIcons();

  if (editingWorkCommentId && preservedDraft !== null) {
    const newEditEl = document.getElementById('edit-work-comment-input');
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

function handleEditWorkCommentKeydown(event, workId, commentId) {
  if (!event) return;
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    saveEditWorkComment(event, workId, commentId);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    cancelEditWorkComment();
  }
}

function startEditWorkComment(commentId) {
  if (!requireMemberLogin('編輯留言')) return;
  const c = currentWorkComments.find((x) => x.id === commentId);
  if (!c || c.isSeed || !isOwnerOfRecord(c)) {
    showToast('只有留言者本人或站長可以編輯', 'error');
    return;
  }
  editingWorkCommentId = commentId;
  renderComments(currentWorkComments);
  const input = document.getElementById('edit-work-comment-input');
  if (input) {
    input.focus();
    const endPos = input.value.length;
    try { input.setSelectionRange(endPos, endPos); } catch {}
    input.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function cancelEditWorkComment() {
  editingWorkCommentId = '';
  renderComments(currentWorkComments);
}

async function saveEditWorkComment(e, workId, commentId) {
  if (e && typeof e.preventDefault === 'function') e.preventDefault();
  if (savingWorkCommentEdit) return;
  if (!requireMemberLogin('編輯留言')) return;
  const targetWorkId = workId || state.currentDetailItemId;
  if (!targetWorkId) return;

  const c = currentWorkComments.find((x) => x.id === commentId);
  if (!c || c.isSeed || !isOwnerOfRecord(c)) {
    showToast('無權限編輯這則留言', 'error');
    return;
  }

  const input = document.getElementById('edit-work-comment-input');
  const newText = (input?.value || '').trim();
  if (!newText) {
    showToast('留言內容不能為空白', 'error');
    input?.focus();
    return;
  }
  if (newText.length > 300) {
    showToast('留言內容上限 300 字', 'error');
    input?.focus();
    return;
  }
  if (newText === String(c.text || '').trim()) {
    cancelEditWorkComment();
    return;
  }

  const saveBtn = document.getElementById('edit-work-comment-save-btn');
  savingWorkCommentEdit = true;
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = '儲存中...';
  }

  try {
    const editedAtMs = Date.now();
    if (isCloudWorkComment(targetWorkId, commentId)) {
      await ownerUpdateDoc('work_comments', commentId, { text: newText, editedAtMs });
      c.text = newText;
      c.editedAtMs = editedAtMs;
      workCommentsCache.set(targetWorkId, { ts: Date.now(), items: currentWorkComments });
    } else {
      const all = getLS(LS_KEYS.fallbackComments, {});
      const arr = all[targetWorkId] || [];
      const target = arr.find((x) => x.id === commentId);
      if (!target) throw new Error('找不到該則本地留言，可能已被刪除');
      target.text = newText;
      target.editedAtMs = editedAtMs;
      if (!setLS(LS_KEYS.fallbackComments, all)) {
        throw new Error('瀏覽器本地儲存空間已滿，無法儲存修改');
      }
      c.text = newText;
      c.editedAtMs = editedAtMs;
    }

    if (state.currentDetailItemId === targetWorkId) {
      editingWorkCommentId = '';
      renderComments(currentWorkComments);
    }
    showToast('已更新留言內容！', 'success');
  } catch (err) {
    console.error('Edit work comment failed:', err);
    const msg = err?.code === 'permission-denied'
      ? '雲端權限尚未開放作者編輯留言，請站長更新 firestore.rules'
      : (err?.message || '更新留言失敗，請稍後再試');
    showToast(msg, 'error');
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = '儲存';
    }
  } finally {
    savingWorkCommentEdit = false;
  }
}

function confirmDeleteWorkComment(workId, commentId) {
  if (!requireMemberLogin('刪除留言')) return;
  const targetWorkId = workId || state.currentDetailItemId;
  if (!targetWorkId) return;
  const c = currentWorkComments.find((x) => x.id === commentId);
  if (!c || c.isSeed || !isOwnerOfRecord(c)) {
    showToast('只有留言者本人或站長可以刪除', 'error');
    return;
  }

  openConfirmModal({
    title: '確定要刪除這則留言嗎？',
    message: '刪除後將無法復原。',
    confirmText: '確認刪除',
    onConfirm: async () => {
      try {
        if (isCloudWorkComment(targetWorkId, commentId)) {
          if (typeof ownerDeleteDoc !== 'function') {
            showToast('雲端尚未啟用作者刪除留言（請先更新 js/firebase.js 與 firestore.rules）', 'error');
            return;
          }
          await ownerDeleteDoc('work_comments', commentId);
          try {
            await adjustDocCounter('works', targetWorkId, 'commentsCount', -1);
          } catch (cntErr) {
            console.warn('work commentsCount decrement skipped:', cntErr);
          }
          const nextArr = currentWorkComments.filter((x) => x.id !== commentId);
          workCommentsCache.set(targetWorkId, { ts: Date.now(), items: nextArr });
          state.workCommentCounts[targetWorkId] = nextArr.length;
          const w = state.allItems.find((x) => x.id === targetWorkId);
          if (w) w.commentsCount = nextArr.length;
          pruneDeletedCommentFromNotif(targetWorkId, commentId, nextArr.length);
          updateWorkCardUI(targetWorkId);
          if (state.currentDetailItemId === targetWorkId) {
            if (editingWorkCommentId === commentId) editingWorkCommentId = '';
            renderComments(nextArr);
          }
        } else {
          const all = getLS(LS_KEYS.fallbackComments, {});
          const nextArr = (all[targetWorkId] || []).filter((x) => x.id !== commentId);
          all[targetWorkId] = nextArr;
          if (!setLS(LS_KEYS.fallbackComments, all)) {
            throw new Error('本地儲存空間不足，無法刪除留言');
          }
          state.workCommentCounts[targetWorkId] = nextArr.length;
          const localList = getLS(LS_KEYS.fallbackItems, []);
          const parentWork = localList.find((w) => w.id === targetWorkId);
          if (parentWork) {
            parentWork.commentsCount = nextArr.length;
            setLS(LS_KEYS.fallbackItems, localList);
            state.remoteItems = localList;
          }
          pruneDeletedCommentFromNotif(targetWorkId, commentId, nextArr.length);
          mergeAndRender();
          if (state.currentDetailItemId === targetWorkId) {
            if (editingWorkCommentId === commentId) editingWorkCommentId = '';
            renderComments(nextArr);
          }
        }
        showToast('已刪除留言');
      } catch (err) {
        console.error('Delete work comment failed:', err);
        const msg = err?.code === 'permission-denied'
          ? '雲端權限尚未開放作者刪除留言，請站長更新 firestore.rules'
          : (err?.message || '刪除留言失敗，請稍後再試');
        showToast(msg, 'error');
      }
    }
  });
}

async function submitComment(e, workId) {
  e.preventDefault();
  if (!requireMemberLogin('留言')) return;
  if (isUploadsBlocked()) {
    showToast('站長目前已暫停新增留言，請稍後再試', 'error');
    return;
  }
  const cd = checkCooldown('work_comment', SITE_OPTIONS.COOLDOWN_COMMENT_SEC);
  if (!cd.allowed) {
    showToast(`留言太快囉，請等待 ${cd.remaining} 秒後再送出`);
    return;
  }
  const input = document.getElementById('comment-input');
  const text = (input?.value || '').trim();
  if (!text) return;

  const isCloudWork = state.firebaseReady && !String(workId).startsWith('seed-') && !String(workId).startsWith('local-');
  const commentAuthor = state.memberProfile?.name || 'UAENA';
  const payload = {
    id: `wc-local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    workId,
    author: commentAuthor,
    memberId: state.memberProfile?.id || '',
    text,
    likes: 0,
    createdAtMs: Date.now()
  };

  try {
    if (isCloudWork) {
      const newCommentId = await createWorkCommentDoc({ workId, author: commentAuthor, memberId: state.memberProfile?.id || '', text });
      try {
        await adjustDocCounter('works', workId, 'commentsCount', 1);
      } catch (cntErr) {
        console.warn('work commentsCount counter update skipped:', cntErr);
      }
      const createdComment = {
        id: newCommentId,
        workId,
        author: commentAuthor,
        memberId: state.memberProfile?.id || '',
        authorUid: state.currentUser?.uid || 'anon',
        text,
        likes: 0,
        createdAtMs: Date.now(),
        isLocalOptimistic: true
      };
      const nextArr = [createdComment, ...currentWorkComments];
      workCommentsCache.set(workId, { ts: Date.now(), items: nextArr });
      state.workCommentCounts[workId] = nextArr.length;
      const w = state.allItems.find((x) => x.id === workId);
      if (w) w.commentsCount = nextArr.length;
      markWorkCommentsSeen(workId, nextArr);
      updateWorkCardUI(workId);
      recordCooldown('work_comment');
      if (input) input.value = '';
      workCommentsCurrentPage = 1;
      if (state.currentDetailItemId === workId) renderComments(nextArr);
      showToast('留言已送出！', 'success');
    } else {
      const all = getLS(LS_KEYS.fallbackComments, {});
      all[workId] = [payload, ...(all[workId] || [])];
      setLS(LS_KEYS.fallbackComments, all);
      state.workCommentCounts[workId] = all[workId].length;
      const localList = getLS(LS_KEYS.fallbackItems, []);
      const parentWork = localList.find((w) => w.id === workId);
      if (parentWork) {
        parentWork.commentsCount = all[workId].length;
        setLS(LS_KEYS.fallbackItems, localList);
        state.remoteItems = localList;
      }
      markWorkCommentsSeen(workId, all[workId]);
      mergeAndRender();
      recordCooldown('work_comment');
      if (input) input.value = '';
      workCommentsCurrentPage = 1;
      renderComments(all[workId]);
      showToast('留言已送出！（本地測試）', 'success');
    }
  } catch (err) {
    console.error(err);
    showToast('留言送出失敗，請確認是否已暫停開放或稍後再試', 'error');
  }
}

function confirmDeleteWork(id) {
  if (!requireMemberLogin('刪除作品')) return;
  openConfirmModal({
    title: '確定要刪除這件作品嗎？',
    message: '刪除後將一併移除底下的留言，且無法復原。',
    confirmText: '確認刪除',
    onConfirm: async () => {
      try {
        if (!String(id).startsWith('local-')) {
          showToast('如需下架雲端作品，請使用「回報編號失效 / 檢舉」通知站長處理', 'error');
          return;
        }
        const next = getLS(LS_KEYS.fallbackItems, []).filter((x) => x.id !== id);
        setLS(LS_KEYS.fallbackItems, next);
        removeLocalWorkComments(id);
        state.printQueue = state.printQueue.filter((q) => q.id !== id);
        setLS(LS_KEYS.queue, state.printQueue);
        state.remoteItems = next;
        mergeAndRender();
        closeDetailModal();
        showToast('已刪除作品');
      } catch (err) {
        console.error(err);
        showToast('刪除失敗，請稍後再試', 'error');
      }
    }
  });
}

// 綁定至 window（支援 HTML inline event）
window.renderCategoryPills = renderCategoryPills;
const debouncedApplyFilters = debounce(() => applyFilters(true), 180);
window.applyFilters = applyFilters;
window.debouncedApplyFilters = debouncedApplyFilters;
window.goToGalleryPage = goToGalleryPage;
window.setGalleryViewMode = setGalleryViewMode;
window.syncGalleryViewModeUI = syncGalleryViewModeUI;
window.resetFilters = resetFilters;
window.scrollToWall = scrollToWall;
window.jumpToSession = jumpToSession;
window.copyIbonCode = copyIbonCode;
window.toggleLike = toggleLike;
window.toggleQueue = toggleQueue;
window.toggleQueueDone = toggleQueueDone;
window.clearCompletedQueue = clearCompletedQueue;
window.openQueueDrawer = openQueueDrawer;
window.closeQueueDrawer = closeQueueDrawer;
window.openDetailModal = openDetailModal;
window.closeDetailModal = closeDetailModal;
window.switchModalMedia = switchModalMedia;
window.openQrLightbox = openQrLightbox;
window.closeQrLightbox = closeQrLightbox;
window.downloadUploadedImage = downloadUploadedImage;
window.loadComments = loadComments;
window.setWorkCommentsPageSize = setWorkCommentsPageSize;
window.goToWorkCommentsPage = goToWorkCommentsPage;
window.submitComment = submitComment;
window.startEditWorkComment = startEditWorkComment;
window.cancelEditWorkComment = cancelEditWorkComment;
window.saveEditWorkComment = saveEditWorkComment;
window.handleEditWorkCommentKeydown = handleEditWorkCommentKeydown;
window.confirmDeleteWorkComment = confirmDeleteWorkComment;
// =========================================================================
// 前台作者編輯自己的應援作品（#user-edit-work-modal）
// =========================================================================
let uewImageData = '';
let uewImageCleared = false;
let uewQrData = '';
let uewQrCleared = false;
const UES_PRESET = ['彩色', '黑白', '單面印列', '雙面印列', 'A4 特殊用紙', 'A4 一般用紙', '4x6 明信片/相片紙', 'A3 特殊用紙', '貼紙用紙'];

function openUserEditWorkModal(id) {
  if (!requireMemberLogin('編輯作品')) return;
  const w = state.allItems.find((x) => x.id === id);
  if (!w || !isOwnerOfRecord(w)) {
    showToast('只有作品作者本人或站長可以編輯', 'error');
    return;
  }
  uewImageData = '';
  uewImageCleared = false;
  uewQrData = '';
  uewQrCleared = false;

  document.getElementById('uew-id').value = w.id;
  document.getElementById('uew-title').value = w.title || '';
  document.getElementById('uew-creator').value = w.creator || '';
  document.getElementById('uew-handle').value = w.handle || '';
  document.getElementById('uew-category').value = w.category || '票夾';
  const uewSessionEl = document.getElementById('uew-session');
  if (uewSessionEl) {
    const rawSess = w.session === '台北場' ? '台北雙日通用' : (w.session || '全場通用');
    if (![...uewSessionEl.options].some((o) => o.value === rawSess)) {
      const opt = document.createElement('option');
      opt.value = rawSess;
      opt.textContent = rawSess;
      uewSessionEl.appendChild(opt);
    }
    uewSessionEl.value = rawSess;
  }
  document.getElementById('uew-version').value = w.version || '';
  document.getElementById('uew-promo-url').value = w.promoUrl || '';
  document.getElementById('uew-share-mode').value = w.shareMode || 'ibon';
  document.getElementById('uew-ibon-code').value = w.ibonCode || '';
  document.getElementById('uew-filename').value = w.fileName || '';
  document.getElementById('uew-expiry-mode').value = w.expiryMode || 'unlimited';
  document.getElementById('uew-expiry-date').value = w.expiryDate || '';
  document.getElementById('uew-notes').value = w.notes || '';

  const imgPrev = document.getElementById('uew-image-preview');
  const imgWrap = document.getElementById('uew-image-preview-wrap');
  const rawImg = safeUrl(w.imageUrl, '');
  if (imgPrev && imgWrap) {
    if (rawImg) {
      imgPrev.src = rawImg;
      imgWrap.classList.remove('hidden');
    } else {
      imgPrev.src = '';
      imgWrap.classList.add('hidden');
    }
  }
  const qrStatus = document.getElementById('uew-qr-status');
  const qrClearBtn = document.getElementById('uew-qr-clear-btn');
  const hasQr = Boolean(safeUrl(w.qrUrl, ''));
  if (qrStatus) qrStatus.textContent = hasQr ? '目前已上傳 QR Code（上傳新圖可取代）' : '尚未上傳';
  qrClearBtn?.classList.toggle('hidden', !hasQr);

  const settings = Array.isArray(w.settings) ? w.settings : [];
  document.querySelectorAll('.uew-setting-cb').forEach((cb) => {
    cb.checked = settings.includes(cb.value);
  });
  const extrasEl = document.getElementById('uew-extra-settings');
  if (extrasEl) extrasEl.value = settings.filter((s) => !UES_PRESET.includes(s)).join(', ');

  const fi1 = document.getElementById('uew-image-input');
  if (fi1) fi1.value = '';
  const fi2 = document.getElementById('uew-qr-input');
  if (fi2) fi2.value = '';

  toggleUserEditCategoryFields();
  checkNicknameInput('uew-creator', 'uew-creator-hint');
  document.getElementById('user-edit-work-modal')?.classList.remove('hidden');
  refreshIcons();
}

function closeUserEditWorkModal() {
  document.getElementById('user-edit-work-modal')?.classList.add('hidden');
}

function toggleUserEditCategoryFields() {
  const category = document.getElementById('uew-category')?.value || '票夾';
  const isTicket = category === '票夾';
  document.getElementById('uew-share-section')?.classList.toggle('hidden', !isTicket);
  document.getElementById('uew-print-settings-section')?.classList.toggle('hidden', !isTicket);
  const hint = document.getElementById('uew-category-hint');
  if (hint) {
    hint.textContent = isTicket
      ? '目前為「票夾」：可選填分享方式與建議列印設定。'
      : `目前為「${category}」：不用填寫分享方式與建議列印設定。`;
  }
  if (isTicket) {
    toggleUserEditShareMode();
    toggleUserEditExpiryMode();
  }
}

function toggleUserEditShareMode() {
  const mode = document.getElementById('uew-share-mode')?.value || 'ibon';
  document.getElementById('uew-ibon-box')?.classList.toggle('hidden', mode !== 'ibon');
}

function toggleUserEditExpiryMode() {
  const mode = document.getElementById('uew-expiry-mode')?.value || 'unlimited';
  document.getElementById('uew-expiry-date-wrap')?.classList.toggle('hidden', mode !== 'date');
}

async function handleUserEditImage(event, type) {
  const file = event.target?.files?.[0];
  if (!file) return;
  try {
    const maxW = type === 'main' ? 800 : 480;
    const maxChars = type === 'main' ? 300000 : 150000;
    const quality = type === 'main' ? 0.72 : 0.75;
    const dataUrl = await compressImage(file, maxW, quality, maxChars);
    if (type === 'main') {
      uewImageData = dataUrl;
      uewImageCleared = false;
      const imgPrev = document.getElementById('uew-image-preview');
      if (imgPrev) imgPrev.src = dataUrl;
      document.getElementById('uew-image-preview-wrap')?.classList.remove('hidden');
    } else {
      uewQrData = dataUrl;
      uewQrCleared = false;
      const qrStatus = document.getElementById('uew-qr-status');
      if (qrStatus) qrStatus.textContent = `已選取新 QR：${file.name}`;
      document.getElementById('uew-qr-clear-btn')?.classList.remove('hidden');
    }
    showToast('圖片處理完成！', 'success');
  } catch {
    showToast('圖片讀取失敗，請更換其他 JPG/PNG/WebP 檔案', 'error');
  }
}

function clearUserEditImage(type) {
  if (type === 'main') {
    uewImageData = '';
    uewImageCleared = true;
    const fi = document.getElementById('uew-image-input');
    if (fi) fi.value = '';
    document.getElementById('uew-image-preview-wrap')?.classList.add('hidden');
  } else {
    uewQrData = '';
    uewQrCleared = true;
    const fi = document.getElementById('uew-qr-input');
    if (fi) fi.value = '';
    const qrStatus = document.getElementById('uew-qr-status');
    if (qrStatus) qrStatus.textContent = '已移除（儲存後生效）';
    document.getElementById('uew-qr-clear-btn')?.classList.add('hidden');
  }
}

async function submitUserEditWork(e) {
  e.preventDefault();
  if (!requireMemberLogin('儲存編輯')) return;
  const id = document.getElementById('uew-id').value;
  const orig = state.allItems.find((x) => x.id === id);
  if (!orig || !isOwnerOfRecord(orig)) {
    showToast('無權限編輯此作品', 'error');
    return;
  }

  const creatorCheck = validateNickname(document.getElementById('uew-creator')?.value || '', { required: false, label: '創作者暱稱' });
  if (!creatorCheck.ok) {
    showToast(creatorCheck.message, 'error');
    checkNicknameInput('uew-creator', 'uew-creator-hint');
    document.getElementById('uew-creator')?.focus();
    return;
  }

  const btn = document.getElementById('uew-submit-btn');
  if (btn) { btn.disabled = true; btn.textContent = '儲存中...'; }

  try {
    const category = document.getElementById('uew-category')?.value || '票夾';
    const isTicket = category === '票夾';
    const shareMode = isTicket ? (document.getElementById('uew-share-mode').value || 'ibon') : 'download';
    const expiryMode = (isTicket && shareMode === 'ibon') ? (document.getElementById('uew-expiry-mode').value || 'unlimited') : 'unlimited';
    const checked = [...document.querySelectorAll('.uew-setting-cb:checked')].map((el) => el.value);
    const extras = String(document.getElementById('uew-extra-settings')?.value || '')
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const settings = isTicket ? [...new Set([...checked, ...extras])] : [];

    let nextImageUrl = orig.imageUrl || '';
    if (uewImageData) nextImageUrl = await uploadImageIfEnabled(uewImageData, 'works', 'work');
    else if (uewImageCleared) nextImageUrl = '';

    let nextQrUrl = orig.qrUrl || '';
    if (!isTicket || shareMode !== 'ibon') {
      nextQrUrl = '';
    } else if (uewQrData) {
      nextQrUrl = await uploadImageIfEnabled(uewQrData, 'qrcodes', 'qr');
    } else if (uewQrCleared) {
      nextQrUrl = '';
    }

    const patch = {
      title: (document.getElementById('uew-title')?.value || '').trim(),
      creator: (document.getElementById('uew-creator')?.value || '').trim(),
      handle: (document.getElementById('uew-handle')?.value || '').trim(),
      category,
      session: document.getElementById('uew-session')?.value || '全場通用',
      version: (document.getElementById('uew-version')?.value || '').trim(),
      promoUrl: safeHttpUrl(document.getElementById('uew-promo-url')?.value || ''),
      shareMode,
      ibonCode: (isTicket && shareMode === 'ibon') ? (document.getElementById('uew-ibon-code')?.value || '').trim().toUpperCase() : '',
      fileName: isTicket ? (document.getElementById('uew-filename')?.value || '').trim() : '',
      expiryMode,
      expiryDate: (isTicket && shareMode === 'ibon' && expiryMode === 'date') ? (document.getElementById('uew-expiry-date')?.value || '') : '',
      settings,
      notes: (document.getElementById('uew-notes')?.value || '').trim(),
      imageUrl: nextImageUrl,
      qrUrl: nextQrUrl,
      allowDownload: true
    };

    if (state.firebaseReady && !String(id).startsWith('local-')) {
      await ownerUpdateDoc('works', id, patch);
      const idx = state.remoteItems.findIndex((x) => x.id === id);
      if (idx >= 0) state.remoteItems[idx] = { ...state.remoteItems[idx], ...patch };
    } else {
      const localList = getLS(LS_KEYS.fallbackItems, []);
      const idx = localList.findIndex((x) => x.id === id);
      if (idx >= 0) localList[idx] = { ...localList[idx], ...patch };
      if (!setLS(LS_KEYS.fallbackItems, localList)) {
        throw new Error('瀏覽器本地儲存空間已滿，請先清空部分資料或更換較小的圖片');
      }
      state.remoteItems = localList;
    }

    // 同步更新列印清單裡的縮圖／標題／編號
    const qIdx = state.printQueue.findIndex((q) => q.id === id);
    if (qIdx >= 0) {
      const { imageUrl: _droppedImg, ...prevQ } = state.printQueue[qIdx];
      state.printQueue[qIdx] = {
        ...prevQ,
        title: patch.title || '未命名應援作品',
        ibonCode: patch.ibonCode || '',
        settings: patch.settings
      };
      setLS(LS_KEYS.queue, state.printQueue);
    }

    mergeAndRender();
    closeUserEditWorkModal();
    if (state.currentDetailItemId === id) openDetailModal(id);
    showToast('已更新作品內容！', 'success');
  } catch (err) {
    console.error('Owner edit work failed:', err);
    const msg = err?.code === 'permission-denied'
      ? '雲端權限尚未開放作者編輯，請站長發布最新版 firestore.rules'
      : (err?.message || '儲存修改失敗，請稍後再試');
    showToast(msg, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '儲存作品修改'; }
  }
}


// =========================================================================
// 作品留言通知（僅保留最新 10 則，超過自動刪除；免改 firestore.rules・零額外首屏讀取）
// =========================================================================
const NOTIF_MAX_ITEMS = 10;
const NOTIF_MAX_SEEN_IDS = 10;
const NOTIF_REFRESH_COOLDOWN_MS = 3000;
let lastNotifEntries = [];
let lastNotifRefreshMs = 0;
let activeNotifReqId = 0;

function isMyOwnWork(w) {
  if (!w || !state.memberProfile) return false;
  if (w.memberId && state.memberProfile.id && w.memberId === state.memberProfile.id) return true;
  if (!w.memberId && w.authorUid && state.currentUser && w.authorUid === state.currentUser.uid) return true;
  return false;
}

function isMyOwnComment(c) {
  if (!c || !state.memberProfile) return false;
  if (c.memberId && state.memberProfile.id && c.memberId === state.memberProfile.id) return true;
  if (!c.memberId && c.authorUid && state.currentUser && c.authorUid === state.currentUser.uid) return true;
  return false;
}

function sortCommentsNewestFirst(comments) {
  return (Array.isArray(comments) ? comments : [])
    .slice()
    .sort((a, b) => (Number(b?.createdAtMs || 0) - Number(a?.createdAtMs || 0)));
}

function getLatestServerCommentMs(comments) {
  let maxMs = 0;
  (Array.isArray(comments) ? comments : []).forEach((c) => {
    if (!c || c.isLocalOptimistic) return;
    const ms = Number(c.createdAtMs || 0);
    if (Number.isFinite(ms) && ms > maxMs) maxMs = ms;
  });
  return maxMs;
}

function isCommentUnread(comment, seenIds, prevMaxMs) {
  const cid = comment && comment.id ? String(comment.id) : '';
  if (!cid) return false;
  if (seenIds.has(cid)) return false;
  const cMs = Number(comment.createdAtMs || 0);
  if (!comment.isLocalOptimistic && prevMaxMs > 0 && cMs > 0 && cMs <= prevMaxMs) return false;
  return true;
}

function loadNotifStore() {
  const all = getLS(LS_KEYS.workNotifState, {});
  return (all && typeof all === 'object' && !Array.isArray(all)) ? all : {};
}

function getMemberNotifBucket() {
  const mid = state.memberProfile?.id;
  if (!mid) return { seenCounts: {}, seenIds: {}, seenMaxMs: {} };
  const all = loadNotifStore();
  const raw = all[mid];
  if (!raw || typeof raw !== 'object') return { seenCounts: {}, seenIds: {}, seenMaxMs: {} };
  return {
    seenCounts: (raw.seenCounts && typeof raw.seenCounts === 'object') ? raw.seenCounts : {},
    seenIds: (raw.seenIds && typeof raw.seenIds === 'object') ? raw.seenIds : {},
    seenMaxMs: (raw.seenMaxMs && typeof raw.seenMaxMs === 'object') ? raw.seenMaxMs : {}
  };
}

function saveMemberNotifBucket(bucket) {
  const mid = state.memberProfile?.id;
  if (!mid) return;
  // 確保每個作品的已讀 ID 陣列嚴格不超過 10 筆，自動刪除舊紀錄
  const cleanIds = {};
  Object.entries(bucket.seenIds || {}).forEach(([wid, arr]) => {
    if (Array.isArray(arr) && arr.length > 0) {
      cleanIds[wid] = arr.length > NOTIF_MAX_SEEN_IDS ? arr.slice(0, NOTIF_MAX_SEEN_IDS) : arr;
    }
  });
  bucket.seenIds = cleanIds;
  const all = loadNotifStore();
  all[mid] = bucket;
  setLS(LS_KEYS.workNotifState, all);
}

function getSeenIdList(bucket, workId) {
  const arr = bucket.seenIds[workId];
  return Array.isArray(arr) ? arr : [];
}

// 依留言時間由新到舊只保留最新 10 筆已讀 ID，超過自動刪除（修正舊版降冪陣列誤留最舊 ID）
function mergeSeenIds(prevList, comments) {
  const arr = Array.isArray(comments) ? comments : [];
  if (arr.length > 0) {
    const out = [];
    const seen = new Set();
    const sorted = sortCommentsNewestFirst(arr);
    for (let i = 0; i < sorted.length && out.length < NOTIF_MAX_SEEN_IDS; i += 1) {
      const c = sorted[i];
      if (!c || !c.id) continue;
      const cid = String(c.id);
      if (!seen.has(cid)) {
        seen.add(cid);
        out.push(cid);
      }
    }
    return out;
  }
  const prev = Array.isArray(prevList) ? prevList : [];
  return prev.length > NOTIF_MAX_SEEN_IDS ? prev.slice(prev.length - NOTIF_MAX_SEEN_IDS) : prev.slice();
}

function updateSeenMaxMs(bucket, workId, comments) {
  const nextMs = getLatestServerCommentMs(comments);
  const prevMs = Number(bucket.seenMaxMs[workId] || 0);
  if (nextMs > prevMs) bucket.seenMaxMs[workId] = nextMs;
}

function setNotifBadgeVisual(unreadCount) {
  const btn = document.getElementById('header-notif-btn');
  const badge = document.getElementById('header-notif-badge');
  const loggedMember = Boolean(state.memberProfile?.id);
  const capped = Math.min(Math.max(0, Number(unreadCount || 0)), NOTIF_MAX_ITEMS);
  if (btn) {
    btn.classList.toggle('hidden', !loggedMember);
    const label = capped > 0 ? `作品留言通知（${capped} 則新留言）` : '作品留言通知';
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }
  if (!badge) return;
  if (!loggedMember || capped <= 0) {
    badge.classList.add('hidden');
    badge.textContent = '0';
  } else {
    badge.classList.remove('hidden');
    badge.textContent = `+${capped}`;
  }
}

function syncNotifBadge() {
  if (!state.memberProfile?.id) {
    setNotifBadgeVisual(0);
    return 0;
  }
  const myWorks = state.allItems.filter(isMyOwnWork);
  const bucket = getMemberNotifBucket();
  let dirty = false;
  let unreadTotal = 0;

  myWorks.forEach((w) => {
    const curCount = getWorkCommentCount(w);
    const hasPrev = Object.prototype.hasOwnProperty.call(bucket.seenCounts, w.id);
    const prevSeen = hasPrev ? Number(bucket.seenCounts[w.id] || 0) : 0;
    if (curCount < prevSeen) {
      bucket.seenCounts[w.id] = curCount;
      dirty = true;
    } else if (curCount > prevSeen) {
      unreadTotal += (curCount - prevSeen);
    }
    if (curCount === 0 && (w.id in bucket.seenIds || w.id in bucket.seenMaxMs)) {
      delete bucket.seenIds[w.id];
      delete bucket.seenMaxMs[w.id];
      dirty = true;
    }
  });

  if (dirty) saveMemberNotifBucket(bucket);
  const capped = Math.min(unreadTotal, NOTIF_MAX_ITEMS);
  setNotifBadgeVisual(capped);
  return capped;
}

function markWorkCommentsSeen(workId, comments) {
  if (!state.memberProfile?.id || !workId) return;
  const work = state.allItems.find((w) => w.id === workId);
  if (!work || !isMyOwnWork(work)) return;
  const arr = Array.isArray(comments) ? comments : [];
  const bucket = getMemberNotifBucket();
  bucket.seenCounts[workId] = arr.length;
  if (arr.length > 0) {
    bucket.seenIds[workId] = mergeSeenIds(getSeenIdList(bucket, workId), arr);
    updateSeenMaxMs(bucket, workId, arr);
  } else {
    delete bucket.seenIds[workId];
    delete bucket.seenMaxMs[workId];
  }
  saveMemberNotifBucket(bucket);
  syncNotifBadge();
}

function pruneDeletedCommentFromNotif(workId, commentId, nextCount) {
  if (!state.memberProfile?.id || !workId) return;
  const work = state.allItems.find((w) => w.id === workId);
  if (!work || !isMyOwnWork(work)) return;
  const bucket = getMemberNotifBucket();
  const prevSeen = Number(bucket.seenCounts[workId] || 0);
  if (nextCount < prevSeen) bucket.seenCounts[workId] = nextCount;
  if (commentId && Array.isArray(bucket.seenIds[workId])) {
    bucket.seenIds[workId] = bucket.seenIds[workId].filter((id) => id !== commentId);
    if (bucket.seenIds[workId].length === 0) delete bucket.seenIds[workId];
  }
  if (nextCount === 0) {
    delete bucket.seenIds[workId];
    delete bucket.seenMaxMs[workId];
  }
  saveMemberNotifBucket(bucket);
  syncNotifBadge();
}

function markWorkNotifRead(workId) {
  if (!state.memberProfile?.id || !workId) return;
  const work = state.allItems.find((w) => w.id === workId);
  if (!work || !isMyOwnWork(work)) return;
  const bucket = getMemberNotifBucket();
  const cached = workCommentsCache.get(workId);
  const localComments = (!state.firebaseReady || String(workId).startsWith('local-'))
    ? (getLS(LS_KEYS.fallbackComments, {})[workId] || [])
    : (cached ? cached.items : []);
  const targetCount = Math.max(getWorkCommentCount(work), localComments.length);
  bucket.seenCounts[workId] = targetCount;
  if (localComments.length) {
    bucket.seenIds[workId] = mergeSeenIds(getSeenIdList(bucket, workId), localComments);
    updateSeenMaxMs(bucket, workId, localComments);
  }
  saveMemberNotifBucket(bucket);
  lastNotifEntries = lastNotifEntries.map((e) => (e.workId === workId ? { ...e, unread: false } : e));
  syncNotifBadge();
}

function markAllNotifsRead() {
  if (!state.memberProfile?.id) return;
  const bucket = getMemberNotifBucket();
  const myWorks = state.allItems.filter(isMyOwnWork);
  myWorks.forEach((w) => {
    const cached = workCommentsCache.get(w.id);
    const localComments = (!state.firebaseReady || String(w.id).startsWith('local-'))
      ? (getLS(LS_KEYS.fallbackComments, {})[w.id] || [])
      : (cached ? cached.items : []);
    bucket.seenCounts[w.id] = Math.max(getWorkCommentCount(w), localComments.length);
    if (localComments.length) {
      bucket.seenIds[w.id] = mergeSeenIds(getSeenIdList(bucket, w.id), localComments);
      updateSeenMaxMs(bucket, w.id, localComments);
    } else if (getWorkCommentCount(w) === 0) {
      delete bucket.seenIds[w.id];
      delete bucket.seenMaxMs[w.id];
    }
  });
  saveMemberNotifBucket(bucket);
  lastNotifEntries = lastNotifEntries.map((e) => ({ ...e, unread: false }));
  renderNotifList(myWorks.length, lastNotifEntries);
  setNotifBadgeVisual(0);
  showToast('已將全部通知標記為已讀', 'success');
}

async function getWorkCommentsForNotif(work, force = false) {
  const workId = work.id;
  if (state.firebaseReady && !String(workId).startsWith('seed-') && !String(workId).startsWith('local-')) {
    const cached = workCommentsCache.get(workId);
    if (!force && cached && (Date.now() - cached.ts) < WORK_COMMENTS_CACHE_TTL_MS) {
      return cached.items;
    }
    const items = await fetchWorkCommentsOnce(workId);
    workCommentsCache.set(workId, { ts: Date.now(), items });
    state.workCommentCounts[workId] = items.length;
    work.commentsCount = items.length;
    updateWorkCardUI(workId);
    return items;
  }
  const all = getLS(LS_KEYS.fallbackComments, {});
  return Array.isArray(all[workId]) ? all[workId] : [];
}

function renderNotifList(myWorksCount, entries) {
  const listEl = document.getElementById('notif-list');
  const sumEl = document.getElementById('notif-summary');
  const markAllBtn = document.getElementById('notif-mark-all-btn');
  if (!listEl) return;

  const unreadCount = entries.filter((e) => e.unread).length;
  if (sumEl) {
    if (myWorksCount === 0) {
      sumEl.textContent = '尚未上傳應援作品';
    } else if (unreadCount > 0) {
      sumEl.textContent = `共有 ${unreadCount} 則新留言（僅保留最新 ${NOTIF_MAX_ITEMS} 則）`;
    } else {
      sumEl.textContent = entries.length > 0
        ? `目前沒有新留言（顯示最新 ${entries.length} / ${NOTIF_MAX_ITEMS} 則）`
        : '目前沒有新留言';
    }
  }
  markAllBtn?.classList.toggle('hidden', unreadCount === 0);

  if (myWorksCount === 0) {
    listEl.innerHTML = `<div class="py-10 px-4 text-center space-y-2">
      <div class="w-11 h-11 rounded-2xl mx-auto flex items-center justify-center theme-soft" style="color: var(--primary);">
        <i data-lucide="bell" class="w-5 h-5"></i>
      </div>
      <p class="text-xs font-semibold" style="color: var(--secondary);">你還沒有上傳過應援作品</p>
      <p class="text-[11px]" style="color: var(--text-muted);">發布作品後，有人在底下留言就會在這裡通知你喔！</p>
    </div>`;
    refreshIcons(listEl);
    return;
  }

  if (entries.length === 0) {
    listEl.innerHTML = `<div class="py-10 px-4 text-center space-y-2">
      <div class="w-11 h-11 rounded-2xl mx-auto flex items-center justify-center theme-soft" style="color: var(--text-muted);">
        <i data-lucide="message-circle" class="w-5 h-5"></i>
      </div>
      <p class="text-xs font-semibold" style="color: var(--secondary);">目前還沒有人在你的作品底下留言喔！</p>
    </div>`;
    refreshIcons(listEl);
    return;
  }

  listEl.innerHTML = entries.map((e) => {
    const safeWid = escapeAttrJs(e.workId);
    const thumb = safeUrl(e.workImage, EMPTY_IMAGE_PLACEHOLDER);
    const bgStyle = e.unread
      ? 'background-color: rgba(147, 91, 144, 0.09); border-color: rgba(147, 91, 144, 0.28);'
      : 'background-color: #FFFFFF; border-color: var(--border-subtle);';
    return `
      <button type="button" onclick="openNotifWork('${safeWid}')" class="w-full text-left p-3 rounded-2xl border flex items-start gap-2.5 transition hover:opacity-90" style="${bgStyle}">
        <img src="${thumb}" alt="" class="w-11 h-11 rounded-xl object-cover shrink-0 bg-gray-100 border" style="border-color: var(--border-subtle);" loading="lazy" decoding="async" />
        <div class="flex-1 min-w-0 space-y-1">
          <div class="flex items-start justify-between gap-2">
            <div class="text-xs leading-snug min-w-0" style="color: var(--text-main);">
              ${e.unread ? '<span class="inline-block w-1.5 h-1.5 rounded-full bg-rose-500 mr-1 align-middle" aria-label="未讀"></span>' : ''}
              <strong class="font-bold" style="color: var(--secondary);">${escapeHtml(e.author || 'UAENA')}</strong>
              <span style="color: var(--text-muted);"> 在「</span><strong class="font-semibold" style="color: var(--secondary);">${escapeHtml(e.workTitle || '未命名應援作品')}</strong><span style="color: var(--text-muted);">」留言</span>
            </div>
            <span class="text-[10px] shrink-0 mt-0.5" style="color: var(--text-muted);">${formatRelativeTime(e.createdAtMs)}</span>
          </div>
          <p class="text-xs line-clamp-2 break-words leading-relaxed" style="color: var(--text-main);">${escapeHtml(e.text || '')}</p>
          ${e.unread ? '<span class="inline-block px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-rose-100 text-rose-700">新留言</span>' : ''}
        </div>
      </button>
    `;
  }).join('');
  refreshIcons(listEl);
}

async function loadNotifList(force = false) {
  const listEl = document.getElementById('notif-list');
  const sumEl = document.getElementById('notif-summary');
  if (!listEl || !state.memberProfile?.id) return;

  const reqId = ++activeNotifReqId;
  const myWorks = state.allItems.filter(isMyOwnWork);
  if (!myWorks.length) {
    lastNotifEntries = [];
    renderNotifList(0, []);
    setNotifBadgeVisual(0);
    return;
  }

  const worksWithComments = myWorks.filter((w) => getWorkCommentCount(w) > 0);
  if (!worksWithComments.length) {
    lastNotifEntries = [];
    renderNotifList(myWorks.length, []);
    setNotifBadgeVisual(0);
    return;
  }

  if (sumEl) sumEl.textContent = '檢查最新留言中...';
  listEl.innerHTML = `<p class="text-xs py-10 text-center" style="color: var(--text-muted);">載入留言通知中...</p>`;

  const results = await Promise.allSettled(worksWithComments.map((w) => getWorkCommentsForNotif(w, force)));
  if (reqId !== activeNotifReqId) return;

  const bucket = getMemberNotifBucket();
  let dirty = false;
  const entries = [];
  const commentsByWork = new Map();

  worksWithComments.forEach((w, idx) => {
    const res = results[idx];
    if (res.status !== 'fulfilled') return;
    const comments = Array.isArray(res.value) ? res.value : [];
    commentsByWork.set(w.id, comments);

    const rawSeenArr = getSeenIdList(bucket, w.id);
    if (rawSeenArr.length > NOTIF_MAX_SEEN_IDS) {
      bucket.seenIds[w.id] = mergeSeenIds(rawSeenArr, comments);
      dirty = true;
    }

    const seenIds = new Set(getSeenIdList(bucket, w.id));
    const prevMaxMs = Number(bucket.seenMaxMs[w.id] || 0);
    const latestOthers = sortCommentsNewestFirst(comments.filter((c) => !isMyOwnComment(c))).slice(0, NOTIF_MAX_ITEMS);

    latestOthers.forEach((c) => {
      entries.push({
        commentId: c.id,
        workId: w.id,
        workTitle: w.title || '未命名應援作品',
        workImage: w.imageUrl || '',
        author: c.author || 'UAENA',
        text: c.text || '',
        createdAtMs: Number(c.createdAtMs || 0),
        unread: isCommentUnread(c, seenIds, prevMaxMs)
      });
    });
  });

  // 先依時間由新到舊只保留最新 10 則通知（超過自動刪除淘汰），再讓未讀排在最前面
  entries.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  const kept = entries.slice(0, NOTIF_MAX_ITEMS);
  const keptUnreadWorkIds = new Set(kept.filter((e) => e.unread).map((e) => e.workId));

  // 若某作品的所有未讀都已超出最新 10 則而被淘汰（或全是自己的回覆），對齊已讀數與最新 10 筆 ID，避免假紅點
  worksWithComments.forEach((w) => {
    if (!commentsByWork.has(w.id)) return;
    const comments = commentsByWork.get(w.id);
    if (!keptUnreadWorkIds.has(w.id)) {
      const prevSeen = Number(bucket.seenCounts[w.id] || 0);
      const nextSeenIds = mergeSeenIds(getSeenIdList(bucket, w.id), comments);
      const prevIds = getSeenIdList(bucket, w.id);
      const idsChanged = nextSeenIds.length !== prevIds.length || nextSeenIds.some((id, i) => id !== prevIds[i]);
      const prevMaxMs = Number(bucket.seenMaxMs[w.id] || 0);
      const nextMaxMs = getLatestServerCommentMs(comments);
      if (prevSeen !== comments.length || idsChanged || nextMaxMs > prevMaxMs) {
        bucket.seenCounts[w.id] = comments.length;
        if (nextSeenIds.length > 0) bucket.seenIds[w.id] = nextSeenIds;
        else delete bucket.seenIds[w.id];
        if (nextMaxMs > prevMaxMs) bucket.seenMaxMs[w.id] = nextMaxMs;
        dirty = true;
      }
    }
  });

  if (dirty) saveMemberNotifBucket(bucket);

  kept.sort((a, b) => (b.unread - a.unread) || ((b.createdAtMs || 0) - (a.createdAtMs || 0)));
  lastNotifEntries = kept;
  renderNotifList(myWorks.length, lastNotifEntries);

  const realUnread = kept.filter((e) => e.unread).length;
  setNotifBadgeVisual(realUnread);
}

function openNotifModal() {
  if (!state.memberProfile?.id) {
    requireMemberLogin('查看通知');
    return;
  }
  document.getElementById('notif-modal')?.classList.remove('hidden');
  refreshIcons();
  loadNotifList(false);
}

function closeNotifModal() {
  activeNotifReqId += 1;
  document.getElementById('notif-modal')?.classList.add('hidden');
}

async function refreshNotifModal() {
  if (!state.memberProfile?.id) return;
  const now = Date.now();
  if (now - lastNotifRefreshMs < NOTIF_REFRESH_COOLDOWN_MS) {
    showToast('剛剛才更新過，請稍候再試');
    return;
  }
  lastNotifRefreshMs = now;
  const btn = document.getElementById('notif-refresh-btn');
  if (btn) btn.disabled = true;
  try {
    if (state.firebaseReady) {
      const items = await fetchWorksOnce(true);
      state.remoteItems = items;
      mergeAndRender();
    } else if (typeof window.refreshGalleryWall === 'function') {
      const localList = getLS(LS_KEYS.fallbackItems, []);
      state.remoteItems = localList;
      mergeAndRender();
    }
    await loadNotifList(true);
    showToast('已更新留言通知！', 'success');
  } catch (err) {
    console.warn('refreshNotifModal failed:', err);
    showToast('更新通知失敗，請稍後再試', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

function openNotifWork(workId) {
  markWorkNotifRead(workId);
  closeNotifModal();
  openDetailModal(workId);
  setTimeout(() => {
    const el = document.getElementById('modal-comments-list');
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, 160);
}

window.openNotifModal = openNotifModal;
window.closeNotifModal = closeNotifModal;
window.refreshNotifModal = refreshNotifModal;
window.markAllNotifsRead = markAllNotifsRead;
window.openNotifWork = openNotifWork;
window.confirmDeleteWork = confirmDeleteWork;
window.openUserEditWorkModal = openUserEditWorkModal;
window.closeUserEditWorkModal = closeUserEditWorkModal;
window.toggleUserEditCategoryFields = toggleUserEditCategoryFields;
window.toggleUserEditShareMode = toggleUserEditShareMode;
window.toggleUserEditExpiryMode = toggleUserEditExpiryMode;
window.handleUserEditImage = handleUserEditImage;
window.clearUserEditImage = clearUserEditImage;
window.submitUserEditWork = submitUserEditWork;

  _mods.gallery = { renderCategoryPills, applyFilters, debouncedApplyFilters, goToGalleryPage, setGalleryViewMode, syncGalleryViewModeUI, resetFilters, scrollToWall, jumpToSession, mergeAndRender, flushPendingGalleryRender, buildCardHTML, buildCompactCardHTML, copyIbonCode, toggleLike, toggleQueue, toggleQueueDone, clearCompletedQueue, updateQueueUI, openQueueDrawer, closeQueueDrawer, openDetailModal, closeDetailModal, switchModalMedia, openQrLightbox, closeQrLightbox, downloadUploadedImage, setWorkCommentsPageSize, goToWorkCommentsPage, submitComment, startEditWorkComment, cancelEditWorkComment, saveEditWorkComment, handleEditWorkCommentKeydown, confirmDeleteWorkComment, confirmDeleteWork, openUserEditWorkModal, closeUserEditWorkModal, syncNotifBadge, openNotifModal, closeNotifModal };
})();
