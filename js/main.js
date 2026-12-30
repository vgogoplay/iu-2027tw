// =========================================================================
// 前台主程式入口：固定配色、分頁路由、會員狀態、Hash 分享連結與啟動
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const { DEFAULT_SITE_CONFIG } = _mods.seedData;
  const { state, LS_KEYS, IS_LOCAL_MODE, getLS, showToast, refreshIcons, applySiteConfigUI, openConfirmModal, closeConfirmModal, clearAllLocalTestData } = _mods.state;
  const { initFirebase, fetchSiteConfigOnce, fetchWorksOnce, fetchPostsOnce } = _mods.firebase;
  const { renderCategoryPills, mergeAndRender, flushPendingGalleryRender, closeDetailModal, closeQrLightbox, closeQueueDrawer, closeUserEditWorkModal, closeNotifModal } = _mods.gallery;
  const { initUploadDropzone, toggleUploadCategoryFields } = _mods.upload;
  const { refreshForumAll, renderForumBoards, renderForumFeed, openPostModal, closePostModal, closeComposeModal } = _mods.forum;
  const { closeReportModal, closeSiteFeedbackModal, syncReportReplyBadge, checkReportRepliesOnLoad } = _mods.report;
  const { loadMemberSession, refreshMemberSessionFromStore, syncMemberUI, closeMemberAuthModal, closeMemberCenterModal } = _mods.member;

function applyDefaultTheme() {
  document.documentElement.setAttribute('data-theme', 'lavender');
}

function switchTab(tab) {
  const allowed = ['gallery', 'forum', 'upload', 'guide'];
  const next = allowed.includes(tab) ? tab : 'gallery';
  state.currentTab = next;
  allowed.forEach((t) => {
    const el = document.getElementById(`tab-${t}`);
    if (el) el.classList.toggle('hidden', t !== next);
  });
  const isGallery = next === 'gallery';
  document.getElementById('hero-section')?.classList.toggle('hidden', !isGallery);
  document.getElementById('header-brand-row')?.classList.toggle('hidden', !isGallery);
  const topHeader = document.getElementById('top-header');
  if (topHeader) {
    topHeader.classList.toggle('hidden', !isGallery);
    topHeader.classList.toggle('md:block', !isGallery);
  }

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const active = btn.dataset.nav === next;
    btn.classList.toggle('bg-white', active);
    btn.classList.toggle('shadow-sm', active);
    btn.style.color = active ? 'var(--secondary)' : 'var(--text-muted)';
    btn.style.fontWeight = active ? '700' : '500';
  });

  document.querySelectorAll('.mob-nav-btn').forEach((btn) => {
    const active = btn.dataset.mobNav === next;
    btn.classList.toggle('mob-nav-active', active);
    btn.style.color = active ? 'var(--primary)' : 'var(--text-muted)';
  });

  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (next === 'gallery') {
    flushPendingGalleryRender();
  }
  if (next === 'upload') {
    syncMemberUI();
    initUploadDropzone();
    toggleUploadCategoryFields();
    applySiteConfigUI();
  }
  if (next === 'forum') {
    renderForumBoards();
    renderForumFeed();
    ensureForumPostsLoaded(false);
  }
  refreshIcons();
}

let forumPostsLoaded = false;
let forumPostsLoadingPromise = null;
let lastGalleryRefreshMs = 0;
let lastForumRefreshMs = 0;
const MANUAL_REFRESH_COOLDOWN_MS = 3000;

async function ensureForumPostsLoaded(force = false) {
  if (IS_LOCAL_MODE || !state.firebaseReady) return state.forumRemotePosts;
  if (forumPostsLoaded && !force) return state.forumRemotePosts;
  if (forumPostsLoadingPromise && !force) return forumPostsLoadingPromise;

  const loader = fetchPostsOnce(force)
    .then((items) => {
      state.forumRemotePosts = items;
      forumPostsLoaded = true;
      refreshForumAll();
      handleInitialHash();
      return items;
    })
    .catch((err) => {
      console.warn('posts fetch error:', err);
      throw err;
    })
    .finally(() => {
      if (forumPostsLoadingPromise === loader) forumPostsLoadingPromise = null;
    });

  forumPostsLoadingPromise = loader;
  return loader;
}

async function refreshGalleryWall() {
  if (IS_LOCAL_MODE || !state.firebaseReady) {
    hydrateLocalData();
    showToast('已重新載入本地資料', 'success');
    return;
  }
  const now = Date.now();
  if (now - lastGalleryRefreshMs < MANUAL_REFRESH_COOLDOWN_MS) {
    showToast('剛剛才更新過，請稍候再試');
    return;
  }
  lastGalleryRefreshMs = now;
  const btn = document.getElementById('gallery-refresh-btn');
  if (btn) btn.disabled = true;
  try {
    const [worksRes, cfgRes] = await Promise.allSettled([
      fetchWorksOnce(true),
      fetchSiteConfigOnce(true)
    ]);
    if (worksRes.status === 'fulfilled') {
      state.remoteItems = worksRes.value;
      mergeAndRender();
    }
    if (cfgRes.status === 'fulfilled' && cfgRes.value) {
      state.siteConfig = { ...DEFAULT_SITE_CONFIG, ...cfgRes.value };
      applySiteConfigUI();
    }
    showToast('已更新最新應援作品！', 'success');
  } catch (err) {
    console.warn('refreshGalleryWall failed:', err);
    showToast('更新失敗，請稍後再試', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function refreshForumWall() {
  if (IS_LOCAL_MODE || !state.firebaseReady) {
    hydrateLocalData();
    showToast('已重新載入本地討論文章', 'success');
    return;
  }
  const now = Date.now();
  if (now - lastForumRefreshMs < MANUAL_REFRESH_COOLDOWN_MS) {
    showToast('剛剛才更新過，請稍候再試');
    return;
  }
  lastForumRefreshMs = now;
  const btn = document.getElementById('forum-refresh-btn');
  if (btn) btn.disabled = true;
  try {
    await ensureForumPostsLoaded(true);
    showToast('已更新最新討論文章！', 'success');
  } catch (err) {
    console.warn('refreshForumWall failed:', err);
    showToast('更新失敗，請稍後再試', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

let hashHandled = false;
function handleInitialHash() {
  if (hashHandled) return;
  const hash = window.location.hash || '';
  if (['#upload', '#forum', '#guide', '#gallery'].includes(hash)) {
    hashHandled = true;
    switchTab(hash.slice(1));
    return;
  }
  const m = hash.match(/^#post=(.+)$/);
  if (!m) return;
  const postId = decodeURIComponent(m[1]);
  const exists = state.forumAllPosts.some((p) => p.id === postId);
  if (exists) {
    hashHandled = true;
    switchTab('forum');
    openPostModal(postId);
  } else if (state.firebaseReady && !forumPostsLoaded) {
    ensureForumPostsLoaded(false).catch(() => {});
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const isVisible = (id) => {
    const el = document.getElementById(id);
    return el && !el.classList.contains('hidden');
  };
  if (isVisible('confirm-action-modal')) closeConfirmModal();
  else if (isVisible('member-auth-modal')) { if (!isVisible('member-codes-view')) closeMemberAuthModal(); }
  else if (isVisible('notif-modal')) closeNotifModal();
  else if (isVisible('member-center-modal')) closeMemberCenterModal();
  else if (isVisible('user-edit-work-modal')) closeUserEditWorkModal();
  else if (isVisible('qr-lightbox')) closeQrLightbox();
  else if (isVisible('forum-img-lightbox')) document.getElementById('forum-img-lightbox')?.classList.add('hidden');
  else if (isVisible('site-feedback-modal')) closeSiteFeedbackModal();
  else if (isVisible('report-modal')) closeReportModal();
  else if (isVisible('compose-modal')) closeComposeModal();
  else if (isVisible('post-detail-modal')) closePostModal();
  else if (isVisible('detail-modal')) closeDetailModal();
  else if (isVisible('queue-drawer-backdrop')) closeQueueDrawer();
});

function confirmResetLocalData() {
  if (!IS_LOCAL_MODE) return;
  openConfirmModal({
    title: '清空所有本地測試資料？',
    message: '這會清除本機瀏覽器內的所有測試作品、文章、留言、回報與會員資料，不會影響正式雲端環境。',
    confirmText: '確認清空',
    onConfirm: () => {
      clearAllLocalTestData();
      state.remoteItems = [];
      state.forumRemotePosts = [];
      state.workCommentCounts = {};
      state.postCommentCounts = {};
      state.reportsList = [];
      state.likedIds = new Set();
      state.printQueue = [];
      state.forumLikedPosts = new Set();
      state.forumSavedPosts = new Set();
      state.forumLikedComments = new Set();
      state.memberProfile = null;
      state.siteConfig = { ...DEFAULT_SITE_CONFIG };
      syncMemberUI();
      applySiteConfigUI();
      mergeAndRender();
      refreshForumAll();
      syncReportReplyBadge();
      showToast('已清空所有本地測試資料與會員帳號', 'success');
    }
  });
}

function hydrateLocalData() {
  state.remoteItems = getLS(LS_KEYS.fallbackItems, []);
  state.forumRemotePosts = getLS(LS_KEYS.forumFallbackPosts, []);
  const wcMap = getLS(LS_KEYS.fallbackComments, {});
  const nextWc = {};
  Object.entries(wcMap).forEach(([wid, arr]) => {
    nextWc[wid] = Array.isArray(arr) ? arr.length : 0;
  });
  state.workCommentCounts = nextWc;
  const pcMap = getLS(LS_KEYS.forumFallbackComments, {});
  const nextPc = {};
  Object.entries(pcMap).forEach(([pid, arr]) => {
    nextPc[pid] = Array.isArray(arr) ? arr.length : 0;
  });
  state.postCommentCounts = nextPc;
  state.reportsList = getLS(LS_KEYS.reportsLocal, []);
  state.siteConfig = { ...DEFAULT_SITE_CONFIG, ...getLS(LS_KEYS.siteConfigLocal, {}) };
  state.printQueue = getLS(LS_KEYS.queue, []);
  state.likedIds = new Set(getLS(LS_KEYS.likes, []));
  state.forumLikedPosts = new Set(getLS(LS_KEYS.forumLikedPosts, []));
  state.forumSavedPosts = new Set(getLS(LS_KEYS.forumSavedPosts, []));
  state.forumLikedComments = new Set(getLS(LS_KEYS.forumLikedComments, []));
  mergeAndRender();
  refreshForumAll();
  applySiteConfigUI();
  syncReportReplyBadge();
}

window.switchTab = switchTab;
window.confirmResetLocalData = confirmResetLocalData;
window.refreshGalleryWall = refreshGalleryWall;
window.refreshForumWall = refreshForumWall;

if (IS_LOCAL_MODE) {
  document.getElementById('local-test-banner')?.classList.remove('hidden');
  document.title = `[本地測試] ${document.title}`;
  window.addEventListener('storage', () => hydrateLocalData());
}

applyDefaultTheme();
loadMemberSession();
renderCategoryPills();
mergeAndRender();
syncMemberUI();
applySiteConfigUI();
switchTab('gallery');
initUploadDropzone();
handleInitialHash();
refreshIcons();

initFirebase({
  isAdminPage: false,
  onSiteConfig: (cfg) => {
    state.siteConfig = { ...DEFAULT_SITE_CONFIG, ...cfg };
    applySiteConfigUI();
  },
  onWorks: (items) => {
    state.remoteItems = items;
    mergeAndRender();
  },
  onAuthUpdate: async () => {
    await refreshMemberSessionFromStore();
    syncMemberUI();
    if (state.currentTab === 'forum' || /^#post=/.test(window.location.hash || '')) {
      ensureForumPostsLoaded(false).catch(() => {});
    }
    checkReportRepliesOnLoad();
  },
  onFallback: () => {
    hydrateLocalData();
    handleInitialHash();
  }
});

  _mods.main = { switchTab, confirmResetLocalData, ensureForumPostsLoaded, refreshGalleryWall, refreshForumWall };
})();
