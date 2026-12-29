// =========================================================================
// 主程式入口：固定配色、分頁路由、會員狀態、Hash 分享連結與啟動
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const { DEFAULT_SITE_CONFIG } = _mods.seedData;
  const { state, LS_KEYS, IS_LOCAL_MODE, getLS, setLS, showToast, refreshIcons, applySiteConfigUI, openConfirmModal, closeConfirmModal, clearAllLocalTestData } = _mods.state;
  const { initFirebase } = _mods.firebase;
  const { renderCategoryPills, mergeAndRender, closeDetailModal, closeQrLightbox, closeQueueDrawer } = _mods.gallery;
  const { initUploadDropzone, updateLivePreview } = _mods.upload;
  const { refreshForumAll, renderForumBoards, renderForumFeed, openPostModal, closePostModal, closeComposeModal } = _mods.forum;
  const { syncAdminState, renderAdminAll, openAdminLoginModal, closeAdminLoginModal, closeReportModal } = _mods.admin;
  const { loadMemberSession, refreshMemberSessionFromStore, syncMemberUI, closeMemberAuthModal, closeMemberCenterModal } = _mods.member;
  const { closeUserEditWorkModal } = _mods.gallery;

// 固定預設配色（已移除 Ver.1 Green / Ver.2 White 主題切換）
function applyDefaultTheme() {
  document.documentElement.setAttribute('data-theme', 'green');
}

// 3. 分頁切換
function switchTab(tab) {
  if (tab === 'admin' && !state.isAdmin) {
    openAdminLoginModal();
    return;
  }
  state.currentTab = tab;
  ['gallery', 'forum', 'upload', 'guide', 'admin'].forEach((t) => {
    const el = document.getElementById(`tab-${t}`);
    if (el) el.classList.toggle('hidden', t !== tab);
  });
  document.getElementById('hero-section')?.classList.toggle('hidden', tab !== 'gallery');

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const active = btn.dataset.nav === tab;
    btn.classList.toggle('bg-white', active);
    btn.classList.toggle('shadow-sm', active);
    btn.style.color = active ? 'var(--secondary)' : 'var(--text-muted)';
    btn.style.fontWeight = active ? '700' : '500';
  });

  document.querySelectorAll('.mob-nav-btn').forEach((btn) => {
    const active = btn.dataset.mobNav === tab;
    btn.style.color = active ? 'var(--primary)' : 'var(--text-muted)';
  });

  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (tab === 'upload') {
    syncMemberUI();
    initUploadDropzone();
    updateLivePreview();
    applySiteConfigUI();
  }
  if (tab === 'forum') {
    renderForumBoards();
    renderForumFeed();
  }
  if (tab === 'admin' && state.isAdmin) {
    renderAdminAll();
  }
  refreshIcons();
}

// 4. 處理分享網址 #post=<id> 或直達分頁 #upload / #forum / #guide / #gallery / #admin
let hashHandled = false;
function handleInitialHash() {
  if (hashHandled) return;
  const hash = window.location.hash || '';
  if (['#upload', '#forum', '#guide', '#gallery'].includes(hash)) {
    hashHandled = true;
    switchTab(hash.slice(1));
    return;
  }
  if (hash === '#admin') {
    hashHandled = true;
    if (state.isAdmin) switchTab('admin');
    else openAdminLoginModal();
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

// 5. ESC 鍵關閉最上層彈窗／燈箱／抽屜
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
  else if (isVisible('admin-login-modal')) closeAdminLoginModal();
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
    message: '這會清除本機瀏覽器內的所有測試作品、文章、留言、回報與公告設定，不會影響正式雲端環境。',
    confirmText: '確認清空',
    onConfirm: () => {
      clearAllLocalTestData();
      state.remoteItems = [];
      state.forumRemotePosts = [];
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
      if (state.isAdmin) renderAdminAll();
      showToast('已清空所有本地測試資料與會員帳號', 'success');
    }
  });
}

function hydrateLocalData() {
  state.remoteItems = getLS(LS_KEYS.fallbackItems, []);
  state.forumRemotePosts = getLS(LS_KEYS.forumFallbackPosts, []);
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
  if (state.isAdmin) renderAdminAll();
}

window.switchTab = switchTab;
window.confirmResetLocalData = confirmResetLocalData;

// 本地測試模式：顯示頂部測試條，並監聽跨分頁 localStorage 同步（前台 ↔ admin.html 即時更新）
if (IS_LOCAL_MODE) {
  document.getElementById('local-test-banner')?.classList.remove('hidden');
  document.title = `[本地測試] ${document.title}`;
  if (getLS(LS_KEYS.localAdminSession, false)) {
    state.isAdmin = true;
    state.adminEmail = 'local-admin@test';
  }
  window.addEventListener('storage', (ev) => {
    if (!ev.key) {
      hydrateLocalData();
      return;
    }
    if (ev.key === LS_KEYS.localAdminSession) {
      const nextAdm = getLS(LS_KEYS.localAdminSession, false);
      state.isAdmin = Boolean(nextAdm);
      state.adminEmail = nextAdm ? 'local-admin@test' : '';
      syncAdminState();
      return;
    }
    hydrateLocalData();
  });
}

// 6. 啟動應用程式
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
  onSiteConfig: (cfg) => {
    state.siteConfig = { ...DEFAULT_SITE_CONFIG, ...cfg };
    applySiteConfigUI();
    mergeAndRender();
    refreshForumAll();
    if (state.currentTab === 'admin' && state.isAdmin) renderAdminAll();
  },
  onWorks: (items) => {
    state.remoteItems = items;
    mergeAndRender();
    if (state.currentTab === 'admin' && state.isAdmin) renderAdminAll();
  },
  onPosts: (items) => {
    state.forumRemotePosts = items;
    refreshForumAll();
    handleInitialHash();
    if (state.currentTab === 'admin' && state.isAdmin) renderAdminAll();
  },
  onAuthUpdate: async () => {
    await refreshMemberSessionFromStore();
    syncMemberUI();
    syncAdminState();
    if (state.isAdmin && state.currentTab === 'admin') renderAdminAll();
  },
  onFallback: () => {
    hydrateLocalData();
    handleInitialHash();
  }
});

  _mods.main = { switchTab, confirmResetLocalData };
})();
