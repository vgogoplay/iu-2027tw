// =========================================================================
// 前台主程式入口：固定配色、分頁路由、會員狀態、Hash 分享連結與啟動
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const { DEFAULT_SITE_CONFIG } = _mods.seedData;
  const { state, LS_KEYS, IS_LOCAL_MODE, getLS, showToast, refreshIcons, applySiteConfigUI, openConfirmModal, closeConfirmModal, clearAllLocalTestData } = _mods.state;
  const { initFirebase } = _mods.firebase;
  const { renderCategoryPills, mergeAndRender, closeDetailModal, closeQrLightbox, closeQueueDrawer, closeUserEditWorkModal } = _mods.gallery;
  const { initUploadDropzone, toggleUploadCategoryFields } = _mods.upload;
  const { refreshForumAll, renderForumBoards, renderForumFeed, openPostModal, closePostModal, closeComposeModal } = _mods.forum;
  const { closeReportModal, closeSiteFeedbackModal } = _mods.report;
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
  if (next === 'upload') {
    syncMemberUI();
    initUploadDropzone();
    toggleUploadCategoryFields();
    applySiteConfigUI();
  }
  if (next === 'forum') {
    renderForumBoards();
    renderForumFeed();
  }
  refreshIcons();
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
      showToast('已清空所有本地測試資料與會員帳號', 'success');
    }
  });
}

function rebuildCommentCountMap(items, idKey) {
  const map = {};
  (items || []).forEach((c) => {
    const k = c?.[idKey];
    if (k) map[k] = (map[k] || 0) + 1;
  });
  return map;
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
}

window.switchTab = switchTab;
window.confirmResetLocalData = confirmResetLocalData;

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
    mergeAndRender();
    refreshForumAll();
  },
  onWorks: (items) => {
    state.remoteItems = items;
    mergeAndRender();
  },
  onPosts: (items) => {
    state.forumRemotePosts = items;
    refreshForumAll();
    handleInitialHash();
  },
  onWorkComments: (items) => {
    state.workCommentCounts = rebuildCommentCountMap(items, 'workId');
    mergeAndRender();
  },
  onPostComments: (items) => {
    state.postCommentCounts = rebuildCommentCountMap(items, 'postId');
    refreshForumAll();
  },
  onAuthUpdate: async () => {
    await refreshMemberSessionFromStore();
    syncMemberUI();
  },
  onFallback: () => {
    hydrateLocalData();
    handleInitialHash();
  }
});

  _mods.main = { switchTab, confirmResetLocalData };
})();
