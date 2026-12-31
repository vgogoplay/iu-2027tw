// =========================================================================
// 獨立站長管理後台控制器（admin.html 專用）
// 支援：雲端正式管理 + 本機預覽模式 + 連線診斷 + 作品/文章線上編輯 + 單則留言審核刪除
//       + 0 流量待機首頁 + 移除全部即時監聽，改為各分頁按需單次讀取 + 8 集合 JSON 備份匯出
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const { DEFAULT_SITE_CONFIG, EMPTY_IMAGE_PLACEHOLDER } = _mods.seedData;
  const { state, LS_KEYS, SITE_OPTIONS, IS_LOCAL_MODE, getLS, setLS, escapeHtml, escapeAttrJs, safeUrl, safeHttpUrl, copyText, refreshIcons, debounce, sha256Hex, hashBackupCode, generateBackupCode, formatDateTime, isExpiredItem, compressDataUrl, getPostCommentCount, validateNickname, checkNicknameInput, showToast, openConfirmModal, closeConfirmModal, runConfirmAction, clearAllLocalTestData, removeLocalWorkComments, removeLocalPostComments } = _mods.state;
  const { initFirebase, isValidFirebaseConfig, fetchWorksOnce, fetchPostsOnce, fetchPostImagesOnce, savePostImagesDoc, fetchSiteConfigOnce, fetchAllWorkCommentsOnce, fetchAllPostCommentsOnce, fetchAllMembersOnce, fetchAllReportsOnce, adminResetMemberCodeCloud, adminDeleteMember, adminLoginWithEmail, adminLogoutToAnon, adminUpdateDoc, adminDeleteWorkCascade, adminDeletePostCascade, adminDeleteSingleWorkComment, adminDeleteSinglePostComment, adminDeleteDoc, adminSaveSiteConfig, fetchAllForBackup } = _mods.firebase;

const PANEL_META = {
  standby: { title: '待機首頁（0 流量）', subtitle: '已停用全部即時監聽，點選管理項目後才會單次讀取對應資料' },
  overview: { title: '總覽與系統診斷', subtitle: '按需單次讀取全部 7 個集合，檢查 Firebase 連線與站長權限' },
  works: { title: '應援作品管理', subtitle: '搜尋、線上編輯、置頂、標記失效或刪除作品' },
  posts: { title: '討論文章管理', subtitle: '管理 Dcard 風格討論區文章、置頂與內容編輯' },
  comments: { title: '留言審核管理', subtitle: '統一檢視與刪除返圖留言及 B1/B2 樓層留言' },
  members: { title: '會員列表管理', subtitle: '查看註冊會員統計與發布動態、改名、重設固定備用碼或刪除帳號' },
  reports: { title: '檢舉與失效回報佇列', subtitle: '審核粉絲回報，可一鍵標記失效或刪除違規內容' },
  settings: { title: '全站公告與設定', subtitle: '控制頂部公告與緊急暫停上傳開關' }
};

const PRESET_SETTINGS = [
  '彩色', '黑白',
  '單面印列', '雙面印列',
  'A4 特殊用紙', 'A4 一般用紙', '4x6 明信片/相片紙', 'A3 特殊用紙', '貼紙用紙'
];

let isPreviewMode = false;
let currentPanel = 'standby';
let commentsSource = 'work';
const ADMIN_PAGE_SIZE = 30;
const MEMBERS_PAGE_SIZE = 5;
const adminVisibleLimits = { works: ADMIN_PAGE_SIZE, posts: ADMIN_PAGE_SIZE, comments: ADMIN_PAGE_SIZE };
let membersCurrentPage = 1;
let lastMembersQuery = '';
let lastMembersSort = 'newest';
function buildAdminLoadMoreBtn(panelKey, remaining) {
  if (remaining <= 0) return '';
  return `<div class="pt-2 text-center"><button type="button" onclick="loadMoreAdminPanel('${panelKey}')" class="px-5 py-2 rounded-full text-xs font-bold border bg-white hover:opacity-85 transition shadow-sm" style="border-color: var(--border-subtle); color: var(--secondary);">載入更多（還有 ${remaining} 筆）</button></div>`;
}
function loadMoreAdminPanel(panelKey) {
  if (!(panelKey in adminVisibleLimits)) return;
  adminVisibleLimits[panelKey] += ADMIN_PAGE_SIZE;
  if (panelKey === 'works') renderWorksPanel();
  else if (panelKey === 'posts') renderPostsPanel();
  else if (panelKey === 'comments') renderCommentsPanel();
}
let allWorkComments = [];
let allPostComments = [];
let allMembers = [];
let membersLoadError = '';
let lastResetCode = '';
let lastResetName = '';
let lastWrongUid = '';
let activePreviewMemberId = '';
const ALL_ADMIN_COLLECTIONS = ['works', 'posts', 'workComments', 'postComments', 'members', 'reports', 'siteConfig'];
const COLLECTION_LABELS = {
  works: '應援作品',
  posts: '討論文章',
  workComments: '返圖留言',
  postComments: '樓層留言',
  members: '註冊會員',
  reports: '檢舉回報',
  siteConfig: '全站設定'
};
const loadedCollections = {
  works: false,
  posts: false,
  workComments: false,
  postComments: false,
  members: false,
  reports: false,
  siteConfig: false
};
const collectionUpdatedAt = {
  works: 0,
  posts: 0,
  workComments: 0,
  postComments: 0,
  members: 0,
  reports: 0,
  siteConfig: 0
};
const collectionErrors = {};
const loadingCollections = new Set();
const collectionInFlight = new Map();

const LEGACY_BOARD_MAP = { '世運交通住宿': '高雄交通住宿', '歌單閒聊': '閒聊心情' };
function normalizeBoardName(board) {
  return LEGACY_BOARD_MAP[board] || board || '應援物討論';
}
const generateOneCode = () => generateBackupCode(5);

let adminRenderRaf = null;
function scheduleAdminRender() {
  if (adminRenderRaf !== null) return;
  const schedule = typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame
    : (cb) => setTimeout(cb, 16);
  adminRenderRaf = schedule(() => {
    adminRenderRaf = null;
    renderAll();
  });
}

function resetAdminLoadedState(clearData = true) {
  ALL_ADMIN_COLLECTIONS.forEach((k) => {
    loadedCollections[k] = false;
    collectionUpdatedAt[k] = 0;
    delete collectionErrors[k];
  });
  loadingCollections.clear();
  collectionInFlight.clear();
  membersLoadError = '';
  if (clearData) {
    state.remoteItems = [];
    state.forumRemotePosts = [];
    state.reportsList = [];
    allWorkComments = [];
    allPostComments = [];
    allMembers = [];
    state.membersList = [];
    state.siteConfig = { ...DEFAULT_SITE_CONFIG };
    state.siteConfigExists = null;
  }
}

function markAllCollectionsLoadedLocal() {
  const now = Date.now();
  ALL_ADMIN_COLLECTIONS.forEach((k) => {
    loadedCollections[k] = true;
    collectionUpdatedAt[k] = now;
    delete collectionErrors[k];
  });
  loadingCollections.clear();
  membersLoadError = '';
}

function getCollectionItemCount(key) {
  if (key === 'works') return state.remoteItems.length;
  if (key === 'posts') return state.forumRemotePosts.length;
  if (key === 'workComments') return allWorkComments.length;
  if (key === 'postComments') return allPostComments.length;
  if (key === 'members') return allMembers.length;
  if (key === 'reports') return state.reportsList.length;
  if (key === 'siteConfig') return state.siteConfigExists === true ? 1 : 0;
  return 0;
}

async function fetchSingleCollection(key) {
  if (key === 'works') {
    state.remoteItems = await fetchWorksOnce(true);
  } else if (key === 'posts') {
    state.forumRemotePosts = await fetchPostsOnce(true);
  } else if (key === 'workComments') {
    allWorkComments = await fetchAllWorkCommentsOnce();
  } else if (key === 'postComments') {
    allPostComments = await fetchAllPostCommentsOnce();
  } else if (key === 'members') {
    const items = await fetchAllMembersOnce();
    allMembers = items;
    state.membersList = items;
    membersLoadError = '';
  } else if (key === 'reports') {
    state.reportsList = await fetchAllReportsOnce();
  } else if (key === 'siteConfig') {
    const cfg = await fetchSiteConfigOnce(true);
    state.siteConfig = cfg ? { ...DEFAULT_SITE_CONFIG, ...cfg } : { ...DEFAULT_SITE_CONFIG };
    fillSettingsForm();
  }
}

function getPanelRequiredCollections(panel) {
  if (panel === 'standby') return [];
  if (panel === 'overview') return [...ALL_ADMIN_COLLECTIONS];
  if (panel === 'works') return ['works'];
  if (panel === 'posts') return ['posts'];
  if (panel === 'comments') return [commentsSource === 'work' ? 'workComments' : 'postComments'];
  if (panel === 'members') return ['members'];
  if (panel === 'reports') return ['reports'];
  if (panel === 'settings') return ['siteConfig'];
  return [];
}

async function ensureCollectionsLoaded(keys, { force = false, silent = false } = {}) {
  if (isPreviewMode || !state.firebaseReady || !state.isAdmin) return;
  const uniqueKeys = [...new Set((Array.isArray(keys) ? keys : []).filter((k) => ALL_ADMIN_COLLECTIONS.includes(k)))];
  const targets = uniqueKeys.filter((k) => force || !loadedCollections[k]);
  if (!targets.length) return;

  targets.forEach((k) => loadingCollections.add(k));
  const btn = document.getElementById('admin-refresh-btn');
  if (btn) btn.disabled = true;
  renderAll();

  const failed = [];
  const tasks = targets.map((k) => {
    if (!force && collectionInFlight.has(k)) {
      return collectionInFlight.get(k);
    }
    const p = fetchSingleCollection(k)
      .then(() => {
        loadedCollections[k] = true;
        collectionUpdatedAt[k] = Date.now();
        delete collectionErrors[k];
      })
      .catch((err) => {
        console.error(`[AdminFetch] ${k} failed:`, err);
        const msg = err?.code === 'permission-denied'
          ? `讀取 ${k} 被拒絕，請確認站長 UID 與已發布的 firestore.rules`
          : (err?.message || `${COLLECTION_LABELS[k] || k} 讀取失敗`);
        collectionErrors[k] = msg;
        if (k === 'members') membersLoadError = msg;
        failed.push(COLLECTION_LABELS[k] || k);
      })
      .finally(() => {
        loadingCollections.delete(k);
        if (collectionInFlight.get(k) === p) collectionInFlight.delete(k);
      });
    collectionInFlight.set(k, p);
    return p;
  });

  await Promise.allSettled(tasks);
  if (btn) btn.disabled = false;
  if (failed.length && !silent) {
    showToast(`讀取失敗：${failed.join('、')}`, 'error');
  }
  renderAll();
}

function renderCollectionStatusHTML(keys) {
  const list = Array.isArray(keys) ? keys : [];
  const loadingKeys = list.filter((k) => loadingCollections.has(k));
  if (loadingKeys.length) {
    const names = loadingKeys.map((k) => COLLECTION_LABELS[k] || k).join('、');
    return `<div class="rounded-2xl border p-8 text-center text-xs space-y-2 bg-white" style="border-color: var(--border-subtle); color: var(--text-muted);">
      <div class="w-9 h-9 rounded-full mx-auto flex items-center justify-center theme-soft" style="color: var(--primary);">
        <i data-lucide="refresh-cw" class="w-4 h-4 animate-spin"></i>
      </div>
      <div class="font-bold" style="color: var(--secondary);">正在單次讀取 ${escapeHtml(names)}...</div>
      <p>讀取完成後不會掛載即時監聽，閒置不會持續耗流量。</p>
    </div>`;
  }
  const errKey = list.find((k) => collectionErrors[k] && !loadedCollections[k]);
  if (errKey) {
    return `<div class="rounded-2xl bg-red-50 border border-red-200 p-5 text-xs text-red-800 space-y-3">
      <div class="font-bold">${escapeHtml(collectionErrors[errKey])}</div>
      <button type="button" onclick="refreshAllData()" class="px-3.5 py-1.5 rounded-xl bg-red-600 text-white font-bold hover:bg-red-700">重新讀取</button>
    </div>`;
  }
  return '';
}

function bindFrontendLinks() {
  if (IS_LOCAL_MODE) {
    document.querySelectorAll('[data-frontend-link]').forEach((a) => {
      const kind = a.dataset.frontendLink;
      if (kind === 'upload') a.href = './index.html#upload';
      else if (kind === 'forum') a.href = './index.html#forum';
      else a.href = './index.html';
    });
    return;
  }
  const base = safeHttpUrl(SITE_OPTIONS.FRONTEND_URL || 'https://vgogoplay.github.io/iu-2027tw/');
  if (!base) return;
  const cleanBase = base.split('#')[0];
  document.querySelectorAll('[data-frontend-link]').forEach((a) => {
    const kind = a.dataset.frontendLink;
    if (kind === 'upload') a.href = `${cleanBase}#upload`;
    else if (kind === 'forum') a.href = `${cleanBase}#forum`;
    else a.href = cleanBase;
  });
}

// 已全面移除即時監聽器（方案 B：按需單次讀取）

// 1. 固定預設配色（IU 淡紫色 Lavender Kiss 主題）
function applyDefaultTheme() {
  document.documentElement.setAttribute('data-theme', 'lavender');
}

function updateModeBadge(mode, text) {
  const el = document.getElementById('admin-mode-badge');
  if (!el) return;
  el.classList.remove('hidden');
  el.classList.add('sm:inline-flex');
  if (mode === 'cloud') {
    el.innerHTML = `<span class="w-2 h-2 rounded-full bg-[#128050]"></span> ${escapeHtml(text || '雲端正式模式')}`;
  } else if (mode === 'preview') {
    el.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-500"></span> ${escapeHtml(text || '本機預覽模式')}`;
  } else {
    el.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-400"></span> ${escapeHtml(text || '待登入驗證')}`;
  }
}

// 2. 登入與視圖切換
function showGateView() {
  document.getElementById('top-header')?.classList.add('hidden');
  document.getElementById('admin-gate-view')?.classList.remove('hidden');
  document.getElementById('admin-dashboard-view')?.classList.add('hidden');
  document.getElementById('preview-mode-banner')?.classList.add('hidden');
  refreshIcons();
}

function showDashboardView() {
  document.getElementById('top-header')?.classList.remove('hidden');
  document.getElementById('admin-gate-view')?.classList.add('hidden');
  document.getElementById('admin-dashboard-view')?.classList.remove('hidden');
  // 已有 #local-test-banner 時不重複疊加第二條黃色橫幅
  document.getElementById('preview-mode-banner')?.classList.toggle('hidden', !isPreviewMode || IS_LOCAL_MODE);

  const emailEl = document.getElementById('dashboard-admin-email');
  if (emailEl) {
    emailEl.textContent = isPreviewMode
      ? '本地測試站長（純本地儲存・不連雲端）'
      : `${state.adminEmail || '站長'} (${state.currentUser?.uid || ''})`;
  }
  const logLabel1 = document.getElementById('sidebar-logout-label');
  const logLabel2 = document.getElementById('mob-logout-label');
  if (logLabel1) logLabel1.textContent = isPreviewMode ? '回登入畫面' : '登出後台';
  if (logLabel2) logLabel2.textContent = isPreviewMode ? '返回' : '登出';

  fillSettingsForm();
  switchAdminPanel(currentPanel);
  refreshIcons();
}

function mapAuthError(err) {
  const code = err?.code || '';
  if (code === 'NOT_ADMIN_UID') return err.message;
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Email 或密碼不正確，請重新確認 Firebase Console → Authentication → Users 內的站長帳號。';
  }
  if (code === 'auth/too-many-requests') return '嘗試次數過多，請稍等幾分鐘後再試。';
  if (code === 'auth/network-request-failed') return '網路連線異常，請檢查網路後再試一次。';
  if (code === 'auth/operation-not-allowed') return '請先到 Firebase Console → Authentication → Sign-in method 啟用 Email/Password 登入。';
  if (code === 'resource-exhausted') return 'Firestore 今日免費讀取額度已用盡，請等額度重置後再試。';
  if (code === 'unavailable') return '暫時無法連線至 Firestore（可能是網路中斷或阻擋廣告外掛攔截），請稍後再試。';
  return err?.message || '登入失敗，請稍後再試。';
}

async function handleGateLogin(e) {
  e.preventDefault();
  const email = (document.getElementById('gate-email')?.value || '').trim();
  const password = document.getElementById('gate-password')?.value || '';
  const errBox = document.getElementById('gate-login-error');
  const uidHelper = document.getElementById('gate-uid-helper');
  const btn = document.getElementById('gate-login-submit');

  errBox?.classList.add('hidden');
  uidHelper?.classList.add('hidden');
  lastWrongUid = '';

  if (btn) {
    btn.disabled = true;
    btn.textContent = '驗證站長權限中...';
  }

  try {
    if (IS_LOCAL_MODE) {
      enterLocalPreview();
      return;
    }
    if (!state.firebaseReady) {
      throw new Error('目前尚未連上 Firebase（可能是離線或 config.js 設定無效），請確認網路與設定後再試。');
    }
    await adminLoginWithEmail(email, password);
    isPreviewMode = false;
    const pwdEl = document.getElementById('gate-password');
    if (pwdEl) pwdEl.value = '';
    resetAdminLoadedState(true);
    currentPanel = 'standby';
    updateModeBadge('cloud', '雲端按需模式（0 監聽）');
    showDashboardView();
    showToast('已登入後台！目前為 0 流量待機首頁', 'success');
  } catch (err) {
    if (err?.code === 'NOT_ADMIN_UID') {
      const m = String(err.message || '').match(/UID：([A-Za-z0-9_-]+)/);
      if (m) {
        lastWrongUid = m[1];
        const wrongEl = document.getElementById('gate-wrong-uid');
        if (wrongEl) wrongEl.textContent = lastWrongUid;
        uidHelper?.classList.remove('hidden');
      }
    }
    if (errBox) {
      errBox.textContent = mapAuthError(err);
      errBox.classList.remove('hidden');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '安全登入雲端後台';
    }
  }
}

async function copyWrongUid() {
  if (!lastWrongUid) return;
  await copyText(lastWrongUid);
  showToast('已複製 UID，請貼到 firestore.rules 第 14 行並 Publish', 'success');
}

// 本機預覽模式：載入瀏覽器 localStorage 資料（不載入範例資料、不寫入雲端）
function loadLocalPreviewData() {
  state.remoteItems = getLS(LS_KEYS.fallbackItems, []);
  state.forumRemotePosts = getLS(LS_KEYS.forumFallbackPosts, []);

  const wcMap = getLS(LS_KEYS.fallbackComments, {});
  allWorkComments = [];
  Object.entries(wcMap).forEach(([workId, arr]) => {
    (arr || []).forEach((c, idx) => {
      allWorkComments.push({
        id: c.id || `wc-local-${workId}-${idx}`,
        workId,
        author: c.author || 'UAENA',
        memberId: c.memberId || '',
        text: c.text || '',
        likes: Number(c.likes || 0),
        createdAtMs: Number(c.createdAtMs || Date.now())
      });
    });
  });

  const pcMap = getLS(LS_KEYS.forumFallbackComments, {});
  allPostComments = [];
  const mergedPc = { ...pcMap };
  Object.entries(mergedPc).forEach(([postId, arr]) => {
    (arr || []).forEach((c, idx) => {
      allPostComments.push({
        id: c.id || `pc-local-${postId}-${idx}`,
        postId,
        floor: Number(c.floor || idx + 1),
        authorName: c.authorName || '匿名 UAENA',
        isOp: Boolean(c.isOp),
        session: c.session || '',
        memberId: c.memberId || '',
        text: c.text || '',
        likes: Number(c.likes || 0),
        createdAtMs: Number(c.createdAtMs || Date.now())
      });
    });
  });
  allPostComments.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

  allMembers = getLS(LS_KEYS.membersLocal, []).map((m) => ({
    ...m,
    createdAtMs: Number(m.createdAtMs || 0),
    updatedAtMs: Number(m.updatedAtMs || m.createdAtMs || 0)
  })).sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  membersLoadError = '';
  state.membersList = allMembers;
  state.reportsList = getLS(LS_KEYS.reportsLocal, []);
  state.siteConfig = { ...DEFAULT_SITE_CONFIG, ...getLS(LS_KEYS.siteConfigLocal, {}) };
  state.siteConfigExists = true;
  markAllCollectionsLoadedLocal();
}

function enterLocalPreview() {
  isPreviewMode = true;
  state.isAdmin = true;
  state.adminEmail = 'local-admin@test';
  currentPanel = 'standby';
  setLS(LS_KEYS.localAdminSession, true);
  loadLocalPreviewData();
  updateModeBadge('preview', '🧪 本地測試模式');
  showDashboardView();
  showToast('🧪 已進入本地測試後台（純本地儲存・不影響正式環境）', 'success');
}

function confirmResetLocalData() {
  if (!IS_LOCAL_MODE) return;
  openConfirmModal({
    title: '清空所有本地測試資料？',
    message: '這會清除本機瀏覽器內的所有測試作品、文章、留言、回報與公告設定，不會影響正式雲端環境。',
    confirmText: '確認清空',
    onConfirm: () => {
      clearAllLocalTestData();
      loadLocalPreviewData();
      fillSettingsForm();
      renderAll();
      showToast('已清空所有本地測試資料', 'success');
    }
  });
}

async function loadMemberStatsData() {
  if (isPreviewMode) {
    renderMembersPanel();
    return;
  }
  showToast('正在載入作品／文章／留言統計...');
  await ensureCollectionsLoaded(['works', 'posts', 'workComments', 'postComments'], { force: false });
  if (activePreviewMemberId) {
    const modal = document.getElementById('admin-preview-modal');
    if (modal && !modal.classList.contains('hidden')) {
      previewMemberActivity(activePreviewMemberId);
    }
  }
  showToast('已載入會員發布統計', 'success');
}

async function loadAllCollectionsExplicit() {
  switchAdminPanel('overview');
}

async function signOutOrExitPreview() {
  resetAdminLoadedState(true);
  currentPanel = 'standby';
  if (isPreviewMode) {
    isPreviewMode = false;
    state.isAdmin = false;
    state.adminEmail = '';
    setLS(LS_KEYS.localAdminSession, false);
    updateModeBadge('preview', IS_LOCAL_MODE ? '🧪 本地測試模式' : '本機展示');
    showGateView();
    showToast('已返回登入畫面');
    return;
  }
  try {
    await adminLogoutToAnon();
    updateModeBadge('idle', '已登出');
    showGateView();
    showToast('已安全登出站長帳號');
  } catch (err) {
    console.error(err);
    showToast('登出發生問題，請重新整理頁面', 'error');
  }
}

async function refreshAllData() {
  if (isPreviewMode) {
    loadLocalPreviewData();
    fillSettingsForm();
    renderAll();
    showToast('已重新載入本機預覽資料', 'success');
    return;
  }
  if (!state.firebaseReady || !state.isAdmin) return;
  if (currentPanel === 'standby') {
    showToast('目前為 0 流量待機頁，請直接點選要管理的項目即可按需讀取');
    return;
  }
  const keys = getPanelRequiredCollections(currentPanel);
  if (currentPanel === 'members') {
    ['works', 'posts', 'workComments', 'postComments'].forEach((k) => {
      if (loadedCollections[k]) keys.push(k);
    });
  }
  if (!keys.length) return;
  await ensureCollectionsLoaded(keys, { force: true });
  const hasErr = keys.some((k) => collectionErrors[k]);
  if (!hasErr) {
    showToast(`已更新「${PANEL_META[currentPanel]?.title || '目前分頁'}」最新資料`, 'success');
  }
}

// 3. 面板切換與總計徽章
function switchAdminPanel(panel) {
  currentPanel = PANEL_META[panel] ? panel : 'overview';
  if (currentPanel in adminVisibleLimits) adminVisibleLimits[currentPanel] = ADMIN_PAGE_SIZE;
  if (currentPanel === 'members') membersCurrentPage = 1;
  Object.keys(PANEL_META).forEach((k) => {
    document.getElementById(`panel-${k}`)?.classList.toggle('hidden', k !== currentPanel);
  });
  document.querySelectorAll('.admin-nav-btn').forEach((btn) => {
    const active = btn.dataset.panel === currentPanel;
    btn.classList.toggle('admin-nav-active', active);
    if (!btn.classList.contains('admin-nav-item')) {
      btn.classList.toggle('theme-soft', !active);
    }
  });
  const t = document.getElementById('panel-title');
  const s = document.getElementById('panel-subtitle');
  const refreshBtn = document.getElementById('admin-refresh-btn');
  const refreshLabel = document.getElementById('admin-refresh-label');
  if (t) t.textContent = PANEL_META[currentPanel].title;
  if (s && currentPanel !== 'overview' && currentPanel !== 'standby') {
    s.textContent = PANEL_META[currentPanel].subtitle;
  } else if (s) {
    s.innerHTML = `登入帳號：<span id="dashboard-admin-email" class="font-mono-code font-semibold">${escapeHtml(isPreviewMode ? '本地測試站長（純本地儲存・不連雲端）' : `${state.adminEmail || '站長'} (${state.currentUser?.uid || ''})`)}</span>`;
  }
  if (refreshBtn) {
    refreshBtn.classList.toggle('hidden', currentPanel === 'standby');
  }
  if (refreshLabel) {
    refreshLabel.textContent = currentPanel === 'overview' ? '更新全部 (7 集合)' : '更新此頁';
  }
  renderAll();
  const reqKeys = getPanelRequiredCollections(currentPanel);
  if (!isPreviewMode && state.firebaseReady && state.isAdmin && reqKeys.length) {
    ensureCollectionsLoaded(reqKeys, { force: false });
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function updateNavCounters() {
  const wc = document.getElementById('nav-works-count');
  const pc = document.getElementById('nav-posts-count');
  const cc = document.getElementById('nav-comments-count');
  const mc = document.getElementById('nav-members-count');
  if (wc) wc.textContent = (isPreviewMode || loadedCollections.works) ? String(state.remoteItems.length) : '--';
  if (pc) pc.textContent = (isPreviewMode || loadedCollections.posts) ? String(state.forumRemotePosts.length) : '--';
  if (cc) {
    if (isPreviewMode || (loadedCollections.workComments && loadedCollections.postComments)) {
      cc.textContent = String(allWorkComments.length + allPostComments.length);
    } else if (loadedCollections.workComments) {
      cc.textContent = `${allWorkComments.length}+`;
    } else if (loadedCollections.postComments) {
      cc.textContent = `${allPostComments.length}+`;
    } else {
      cc.textContent = '--';
    }
  }
  if (mc) mc.textContent = (isPreviewMode || loadedCollections.members) ? String(allMembers.length) : '--';

  const openReports = (isPreviewMode || loadedCollections.reports)
    ? state.reportsList.filter((r) => (r.status || 'open') === 'open').length
    : 0;
  document.querySelectorAll('.nav-reports-badge').forEach((badge) => {
    badge.textContent = String(openReports);
    badge.classList.toggle('hidden', openReports === 0);
  });
}

function renderStandbyPanel() {
  const wrap = document.getElementById('panel-standby');
  if (!wrap) return;

  const quickEntries = [
    { key: 'works', title: '應援作品管理', desc: '僅單次讀取 works（含 Base64 封面）' },
    { key: 'posts', title: '討論文章管理', desc: '僅單次讀取 posts（含附圖）' },
    { key: 'comments', title: '留言審核管理', desc: '僅讀取目前選擇的返圖或樓層留言' },
    { key: 'members', title: '會員列表管理', desc: '僅讀輕量文字 members（統計可再按需載入）' },
    { key: 'reports', title: '檢舉與失效回報', desc: '僅單次讀取 reports 並查看／回信' },
    { key: 'settings', title: '全站公告與設定', desc: '僅讀取 site_config/public（1 筆）' }
  ];

  wrap.innerHTML = `
    <div class="theme-surface rounded-3xl p-6 space-y-3.5">
      <div class="flex items-center justify-between gap-2">
        <h3 class="font-serif-tc text-base font-bold" style="color: var(--secondary);">選擇要管理的項目（按需讀取）</h3>
        <span class="text-[11px]" style="color: var(--text-muted);">點進哪一頁才讀那一個集合</span>
      </div>
      <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        ${quickEntries.map((item) => `
          <button type="button" onclick="switchAdminPanel('${item.key}')" class="text-left p-4 rounded-2xl border bg-white hover:opacity-90 transition space-y-1 shadow-sm" style="border-color: var(--border-subtle);">
            <div class="flex items-center justify-between gap-2">
              <strong class="text-sm" style="color: var(--secondary);">${escapeHtml(item.title)}</strong>
              <i data-lucide="chevron-right" class="w-4 h-4 opacity-50 shrink-0"></i>
            </div>
            <p class="text-[11px] leading-relaxed" style="color: var(--text-muted);">${escapeHtml(item.desc)}</p>
          </button>
        `).join('')}
      </div>
    </div>
  `;
}

function renderAll() {
  updateNavCounters();
  if (currentPanel === 'standby') renderStandbyPanel();
  if (currentPanel === 'overview') renderOverviewPanel();
  if (currentPanel === 'works') renderWorksPanel();
  if (currentPanel === 'posts') renderPostsPanel();
  if (currentPanel === 'comments') renderCommentsPanel();
  if (currentPanel === 'members') renderMembersPanel();
  if (currentPanel === 'reports') renderReportsPanel();
  refreshIcons();
}

// 4. PANEL 1：總覽與系統診斷
function renderOverviewPanel() {
  const wrap = document.getElementById('panel-overview');
  if (!wrap) return;
  if (!isPreviewMode) {
    const notice = renderCollectionStatusHTML(ALL_ADMIN_COLLECTIONS);
    if (notice) { wrap.innerHTML = notice; return; }
  }

  const works = state.remoteItems;
  const posts = state.forumRemotePosts;
  const totalCopies = works.reduce((s, x) => s + Number(x.copies || 0), 0);
  const totalLikes = works.reduce((s, x) => s + Number(x.likes || 0), 0);
  const expiredCount = works.filter((x) => isExpiredItem(x)).length;
  const openReports = state.reportsList.filter((r) => (r.status || 'open') === 'open').length;
  const paused = Boolean(state.siteConfig?.uploadsPaused);

  const cfgOk = isValidFirebaseConfig(window.IU_FIREBASE_CONFIG);
  const diagItems = [
    {
      level: isPreviewMode ? 'ok' : (cfgOk ? 'ok' : 'err'),
      label: isPreviewMode ? '環境隔離保護' : 'config.js 連線設定',
      detail: isPreviewMode
        ? '🧪 本地測試模式已啟動：所有讀寫僅限瀏覽器 localStorage，完全不會動到正式環境'
        : (cfgOk ? `專案 ID：${window.IU_FIREBASE_CONFIG.projectId}` : '尚未填入有效的 Firebase 設定值')
    },
    {
      level: isPreviewMode ? 'ok' : (state.firebaseReady ? 'ok' : 'err'),
      label: 'Firebase 雲端連線',
      detail: isPreviewMode
        ? '已完全停用 Firebase SDK 載入與雲端連線（支援離線測試）'
        : (state.firebaseReady ? '已成功連線 Firebase SDK 11.6.1' : (state.firebaseInitError || '連線失敗'))
    },
    {
      level: isPreviewMode ? 'warn' : (state.isAdmin ? 'ok' : 'err'),
      label: '站長身分與規則驗證',
      detail: isPreviewMode ? '預覽模式略過權限驗證' : (state.isAdmin ? `已通過 firestore.rules isAdmin() 驗證（${state.currentUser?.uid || ''}）` : '尚未通過站長權限驗證')
    },
    {
      level: isPreviewMode ? 'ok' : (!membersLoadError ? 'ok' : 'err'),
      label: '會員列表權限 (members)',
      detail: isPreviewMode
        ? `本地測試模式目前有 ${allMembers.length} 位會員（與同資料夾前台共用 localStorage 測試資料）`
        : (!membersLoadError ? `已正常讀取 ${allMembers.length} 位註冊會員` : membersLoadError)
    },
    {
      level: isPreviewMode ? 'warn' : (state.siteConfigExists === true ? 'ok' : 'warn'),
      label: '全站設定文件 site_config/public',
      detail: isPreviewMode
        ? '預覽模式使用本機設定'
        : (state.siteConfigExists === true ? '文件已建立（按需單次讀取，無即時監聽）' : '尚未在 Firestore 建立此文件（可點下方按鈕一鍵建立）')
    },
    {
      level: SITE_OPTIONS.USE_STORAGE ? 'ok' : 'warn',
      label: '圖片儲存模式 (USE_STORAGE)',
      detail: SITE_OPTIONS.USE_STORAGE
        ? '已啟用 Firebase Storage（確認 storage.rules 已填 UID 並 Publish）'
        : '目前為 false（Canvas 壓縮存 Firestore，免費 Spark 方案可直接運作）'
    }
  ];

  const topWorks = [...works]
    .sort((a, b) => Number(b.copies || 0) - Number(a.copies || 0))
    .slice(0, 5);

  wrap.innerHTML = `
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
      <div class="admin-stat-card rounded-2xl p-5 space-y-1">
        <div class="text-xs font-semibold" style="color: var(--text-muted);">應援作品總數</div>
        <div class="font-mono-code text-3xl font-extrabold" style="color: var(--secondary);">${works.length}</div>
        <div class="text-[11px]" style="color: var(--text-muted);">已失效／逾期 ${expiredCount} 件</div>
      </div>
      <div class="admin-stat-card rounded-2xl p-5 space-y-1">
        <div class="text-xs font-semibold" style="color: var(--text-muted);">ibon 累計複製次數</div>
        <div class="font-mono-code text-3xl font-extrabold" style="color: var(--ibon-green);">${totalCopies}</div>
        <div class="text-[11px]" style="color: var(--text-muted);">作品總愛心數：${totalLikes}</div>
      </div>
      <div class="admin-stat-card rounded-2xl p-5 space-y-1">
        <div class="text-xs font-semibold" style="color: var(--text-muted);">討論文章／總留言</div>
        <div class="font-mono-code text-3xl font-extrabold" style="color: var(--secondary);">${posts.length}</div>
        <div class="text-[11px]" style="color: var(--text-muted);">返圖 ${allWorkComments.length} 則 · 樓層 ${allPostComments.length} 則</div>
      </div>
      <div class="admin-stat-card rounded-2xl p-5 space-y-1">
        <div class="text-xs font-semibold" style="color: var(--text-muted);">註冊會員／待處理檢舉</div>
        <div class="font-mono-code text-3xl font-extrabold" style="color: var(--secondary);">${allMembers.length}</div>
        <div class="text-[11px]" style="color: var(--text-muted);">檢舉 <strong class="${openReports > 0 ? 'text-red-600' : ''}">${openReports}</strong> · <strong class="${paused ? 'text-red-600' : 'text-[#128050]'}">${paused ? '暫停中' : '開放中'}</strong></div>
      </div>
    </div>

    <div class="grid lg:grid-cols-12 gap-5">
      <!-- Diagnostics -->
      <div class="lg:col-span-7 theme-surface rounded-3xl p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="font-serif-tc text-base font-bold" style="color: var(--secondary);">系統連線與 Firebase 健檢清單</h3>
            <p class="text-[11px]" style="color: var(--text-muted);">確認前台與後台規則皆已正常對接</p>
          </div>
          ${(!isPreviewMode && state.isAdmin && state.siteConfigExists !== true) ? `
            <button type="button" onclick="initDefaultSiteConfig()" class="px-3 py-1.5 rounded-xl text-xs font-bold btn-primary">
              一鍵建立預設公告
            </button>` : ''}
        </div>
        <div class="space-y-2">
          ${diagItems.map((d) => {
            const cls = d.level === 'ok' ? 'diag-ok' : d.level === 'err' ? 'diag-err' : 'diag-warn';
            const icon = d.level === 'ok' ? 'check-circle-2' : d.level === 'err' ? 'x-circle' : 'alert-circle';
            return `
              <div class="flex items-start gap-2.5 p-3 rounded-2xl border ${cls}">
                <i data-lucide="${icon}" class="w-4 h-4 shrink-0 mt-0.5"></i>
                <div class="min-w-0 text-xs">
                  <div class="font-bold">${escapeHtml(d.label)}</div>
                  <div class="opacity-90 break-all mt-0.5">${escapeHtml(d.detail)}</div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <!-- Top Works + Shortcuts -->
      <div class="lg:col-span-5 space-y-5">
        <div class="theme-surface rounded-3xl p-5 space-y-3">
          <h3 class="font-serif-tc text-base font-bold" style="color: var(--secondary);">熱門列印作品 Top 5</h3>
          ${topWorks.length === 0 ? `<p class="text-xs py-4 text-center" style="color: var(--text-muted);">目前尚無真實投稿作品</p>` : `
            <div class="space-y-2">
              ${topWorks.map((w, i) => `
                <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl theme-soft text-xs">
                  <div class="min-w-0 flex items-center gap-2">
                    <span class="font-mono-code font-extrabold w-5 text-center" style="color: var(--primary);">#${i + 1}</span>
                    <span class="font-semibold truncate">${escapeHtml(w.title || '未命名應援作品')}</span>
                  </div>
                  <span class="shrink-0 font-mono-code font-bold text-[#128050]">${w.copies || 0} 次</span>
                </div>
              `).join('')}
            </div>
          `}
        </div>

        <div class="theme-surface rounded-3xl p-5 space-y-2.5">
          <h3 class="font-serif-tc text-base font-bold" style="color: var(--secondary);">站長快速操作</h3>
          <div class="grid grid-cols-2 gap-2">
            <button type="button" onclick="switchAdminPanel('members')" class="p-2.5 rounded-xl text-xs font-bold theme-soft hover:opacity-85">查看會員列表</button>
            <button type="button" onclick="switchAdminPanel('works')" class="p-2.5 rounded-xl text-xs font-bold theme-soft hover:opacity-85">編輯／管理作品</button>
            <button type="button" onclick="switchAdminPanel('comments')" class="p-2.5 rounded-xl text-xs font-bold theme-soft hover:opacity-85">審核／刪除留言</button>
            <button type="button" onclick="switchAdminPanel('reports')" class="p-2.5 rounded-xl text-xs font-bold btn-primary">檢舉佇列 (${openReports})</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

async function initDefaultSiteConfig() {
  try {
    await adminSaveSiteConfig(DEFAULT_SITE_CONFIG);
    state.siteConfig = { ...DEFAULT_SITE_CONFIG };
    state.siteConfigExists = true;
    loadedCollections.siteConfig = true;
    collectionUpdatedAt.siteConfig = Date.now();
    fillSettingsForm();
    renderOverviewPanel();
    showToast('已建立 Firestore site_config/public 預設公告文件！', 'success');
  } catch (err) {
    console.error(err);
    showToast('建立失敗，請確認站長 UID 與規則已 Publish', 'error');
  }
}

// 5. PANEL 2：應援作品管理（含線上編輯）
function renderWorksPanel() {
  const wrap = document.getElementById('works-table-wrap');
  if (!wrap) return;
  if (!isPreviewMode) {
    const notice = renderCollectionStatusHTML(['works']);
    if (notice) { wrap.innerHTML = notice; return; }
  }
  const q = (document.getElementById('works-search')?.value || '').trim().toLowerCase();
  const filter = document.getElementById('works-filter')?.value || 'all';

  const list = state.remoteItems
    .filter((w) => {
      const exp = isExpiredItem(w);
      if (filter === 'valid' && exp) return false;
      if (filter === 'expired' && !exp) return false;
      if (filter === 'pinned' && !w.pinned) return false;
      if (filter === 'download' && w.shareMode !== 'download') return false;
      if (q) {
        const hay = [w.title, w.creator, w.handle, w.ibonCode, w.category, w.version].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => ((b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)) || ((b.createdAtMs || 0) - (a.createdAtMs || 0)));

  if (!list.length) {
    wrap.innerHTML = `<p class="text-xs py-10 text-center" style="color: var(--text-muted);">目前沒有符合條件的應援作品。</p>`;
    return;
  }

  const wcCountMap = new Map();
  allWorkComments.forEach((c) => {
    if (c.workId) wcCountMap.set(c.workId, (wcCountMap.get(c.workId) || 0) + 1);
  });

  const visibleWorks = list.slice(0, adminVisibleLimits.works);
  wrap.innerHTML = visibleWorks.map((w) => {
    const safeId = escapeAttrJs(w.id);
    const thumb = safeUrl(w.imageUrl, EMPTY_IMAGE_PLACEHOLDER);
    const exp = Boolean(w.expired || w.isExpired);
    const autoExp = isExpiredItem(w);
    return `
      <div class="p-3.5 rounded-2xl border bg-white flex flex-col md:flex-row md:items-center justify-between gap-3" style="border-color: var(--border-subtle);">
        <div class="flex items-start gap-3 min-w-0">
          <img src="${thumb}" alt="" class="w-16 h-12 rounded-xl object-cover shrink-0 bg-gray-100 border" style="border-color: var(--border-subtle);" loading="lazy" decoding="async" />
          <div class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-center gap-1.5">
              ${w.pinned ? `<span class="pin-badge px-2 py-0.5 rounded-full text-[10px] font-bold">置頂</span>` : ''}
              ${autoExp ? `<span class="expired-badge px-2 py-0.5 rounded-full text-[10px] font-bold">${exp ? '站長標記失效' : '已逾到期日'}</span>` : ''}
              <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold theme-soft">${escapeHtml(w.category || '應援')}</span>
              <strong class="text-sm truncate max-w-[340px]" style="color: var(--secondary);">${escapeHtml(w.title || '未命名應援作品')}</strong>
            </div>
            <div class="text-[11px] flex flex-wrap items-center gap-x-3 gap-y-0.5" style="color: var(--text-muted);">
              <span>作者：${escapeHtml(w.creator || '匿名')}</span>
              ${w.shareMode === 'ibon' && w.ibonCode ? `<span class="font-mono-code font-bold text-[#128050]">${escapeHtml(w.ibonCode)}</span>` : '<span>原圖下載</span>'}
              <span>讚 ${w.likes || 0} · 複製 ${w.copies || 0} · 留言 ${wcCountMap.get(w.id) || Number(w.commentsCount ?? w.commentCount ?? 0)} · 回報 ${w.reports || 0}</span>
              <span>${formatDateTime(w.createdAtMs)}</span>
            </div>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-1.5 shrink-0">
          <button type="button" onclick="previewWork('${safeId}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold theme-soft">預覽</button>
          <button type="button" onclick="openEditWorkModal('${safeId}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border hover:bg-gray-50" style="border-color: var(--primary); color: var(--primary);">編輯</button>
          <button type="button" onclick="toggleWorkPin('${safeId}', ${w.pinned ? 'false' : 'true'})" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border hover:bg-gray-50" style="border-color: var(--border-subtle);">${w.pinned ? '取消置頂' : '置頂'}</button>
          <button type="button" onclick="toggleWorkExpired('${safeId}', ${exp ? 'false' : 'true'})" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-amber-200 text-amber-800 hover:bg-amber-50">${exp ? '恢復有效' : '標記失效'}</button>
          <button type="button" onclick="confirmDeleteWorkAdmin('${safeId}', '${escapeAttrJs(w.title)}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100">刪除</button>
        </div>
      </div>
    `;
  }).join('') + buildAdminLoadMoreBtn('works', list.length - visibleWorks.length);
}

function openEditWorkModal(id) {
  const w = state.remoteItems.find((x) => x.id === id);
  if (!w) return;
  document.getElementById('ew-id').value = w.id;
  document.getElementById('ew-title').value = w.title || '';
  document.getElementById('ew-creator').value = w.creator || '';
  document.getElementById('ew-handle').value = w.handle || '';
  document.getElementById('ew-category').value = w.category || '票夾';
  document.getElementById('ew-session').value = w.session || '全場通用';
  document.getElementById('ew-version').value = w.version || '';
  document.getElementById('ew-share-mode').value = w.shareMode || 'ibon';
  document.getElementById('ew-ibon-code').value = w.ibonCode || '';
  document.getElementById('ew-filename').value = w.fileName || '';
  document.getElementById('ew-expiry-mode').value = w.expiryMode || 'unlimited';
  document.getElementById('ew-expiry-date').value = w.expiryDate || '';
  const promoEl = document.getElementById('ew-promo-url');
  if (promoEl) promoEl.value = w.promoUrl || '';
  document.getElementById('ew-notes').value = w.notes || '';
  document.getElementById('ew-pinned').checked = Boolean(w.pinned);
  document.getElementById('ew-expired').checked = Boolean(w.expired || w.isExpired);

  const settings = Array.isArray(w.settings) ? w.settings : [];
  document.querySelectorAll('.ew-setting-cb').forEach((cb) => {
    cb.checked = settings.includes(cb.value);
  });
  const extras = settings.filter((s) => !PRESET_SETTINGS.includes(s));
  document.getElementById('ew-extra-settings').value = extras.join(', ');

  toggleAdminEditCategoryFields();
  checkNicknameInput('ew-creator', 'ew-creator-hint');
  document.getElementById('edit-work-modal')?.classList.remove('hidden');
  refreshIcons();
}

function closeEditWorkModal() {
  document.getElementById('edit-work-modal')?.classList.add('hidden');
}

function toggleAdminEditCategoryFields() {
  const category = document.getElementById('ew-category')?.value || '票夾';
  const isTicket = category === '票夾';
  document.getElementById('ew-share-section')?.classList.toggle('hidden', !isTicket);
  document.getElementById('ew-print-settings-section')?.classList.toggle('hidden', !isTicket);
  const hint = document.getElementById('ew-category-hint');
  if (hint) {
    hint.textContent = isTicket
      ? '目前為「票夾」：可編輯分享方式與建議列印設定。'
      : `目前為「${category}」：不用填寫分享方式與建議列印設定（儲存後會清除原本的 ibon 與列印設定）。`;
  }
  if (isTicket) {
    toggleEditWorkShareMode();
  }
}

function toggleEditWorkShareMode() {
  const mode = document.getElementById('ew-share-mode')?.value || 'ibon';
  document.getElementById('ew-ibon-box')?.classList.toggle('hidden', mode !== 'ibon');
}

async function submitEditWork(e) {
  e.preventDefault();
  const id = document.getElementById('ew-id').value;
  if (!id) return;
  const origWork = state.remoteItems.find((x) => x.id === id);
  const nextCreator = document.getElementById('ew-creator').value.trim();
  if (nextCreator !== String(origWork?.creator || '').trim()) {
    const cCheck = validateNickname(nextCreator, { required: false, label: '創作者暱稱' });
    if (!cCheck.ok) {
      showToast(cCheck.message, 'error');
      checkNicknameInput('ew-creator', 'ew-creator-hint');
      document.getElementById('ew-creator')?.focus();
      return;
    }
  }

  const category = document.getElementById('ew-category').value;
  const isTicket = category === '票夾';
  const shareMode = isTicket ? document.getElementById('ew-share-mode').value : 'download';
  const checked = [...document.querySelectorAll('.ew-setting-cb:checked')].map((el) => el.value);
  const extras = String(document.getElementById('ew-extra-settings').value || '')
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const settings = isTicket ? [...new Set([...checked, ...extras])] : [];

  const expiryMode = (isTicket && shareMode === 'ibon') ? document.getElementById('ew-expiry-mode').value : 'unlimited';
  const patch = {
    title: document.getElementById('ew-title').value.trim(),
    creator: document.getElementById('ew-creator').value.trim(),
    handle: document.getElementById('ew-handle').value.trim(),
    category,
    session: document.getElementById('ew-session').value.trim(),
    version: document.getElementById('ew-version').value.trim(),
    shareMode,
    ibonCode: (isTicket && shareMode === 'ibon') ? document.getElementById('ew-ibon-code').value.trim().toUpperCase() : '',
    fileName: isTicket ? document.getElementById('ew-filename').value.trim() : '',
    expiryMode,
    expiryDate: (isTicket && shareMode === 'ibon' && expiryMode === 'date') ? document.getElementById('ew-expiry-date').value : '',
    settings,
    promoUrl: safeHttpUrl(document.getElementById('ew-promo-url')?.value || ''),
    notes: document.getElementById('ew-notes').value.trim(),
    allowDownload: true,
    pinned: Boolean(document.getElementById('ew-pinned').checked),
    expired: Boolean(document.getElementById('ew-expired').checked)
  };

  const btn = document.getElementById('ew-submit-btn');
  if (btn) { btn.disabled = true; btn.textContent = '儲存中...'; }

  try {
    if (isPreviewMode) {
      const idx = state.remoteItems.findIndex((x) => x.id === id);
      if (idx >= 0) state.remoteItems[idx] = { ...state.remoteItems[idx], ...patch };
      setLS(LS_KEYS.fallbackItems, state.remoteItems);
      renderWorksPanel();
    } else {
      await adminUpdateDoc('works', id, patch);
      const idx = state.remoteItems.findIndex((x) => x.id === id);
      if (idx >= 0) state.remoteItems[idx] = { ...state.remoteItems[idx], ...patch };
      scheduleAdminRender();
    }
    closeEditWorkModal();
    showToast('已儲存作品修改！', 'success');
  } catch (err) {
    console.error(err);
    showToast('儲存失敗，請確認站長權限', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '儲存作品修改'; }
  }
}

async function toggleWorkPin(id, pinned) {
  try {
    if (isPreviewMode) {
      const w = state.remoteItems.find((x) => x.id === id);
      if (w) w.pinned = pinned;
      setLS(LS_KEYS.fallbackItems, state.remoteItems);
      renderWorksPanel();
    } else {
      await adminUpdateDoc('works', id, { pinned });
      const w = state.remoteItems.find((x) => x.id === id);
      if (w) w.pinned = pinned;
      scheduleAdminRender();
    }
    showToast(pinned ? '已置頂該作品' : '已取消置頂', 'success');
  } catch (err) {
    console.error(err);
    showToast('操作失敗', 'error');
  }
}

async function toggleWorkExpired(id, expired) {
  try {
    if (isPreviewMode) {
      const w = state.remoteItems.find((x) => x.id === id);
      if (w) w.expired = expired;
      setLS(LS_KEYS.fallbackItems, state.remoteItems);
      renderWorksPanel();
    } else {
      await adminUpdateDoc('works', id, { expired });
      const w = state.remoteItems.find((x) => x.id === id);
      if (w) w.expired = expired;
      scheduleAdminRender();
    }
    showToast(expired ? '已標記編號失效／過期' : '已恢復作品有效狀態', 'success');
  } catch (err) {
    console.error(err);
    showToast('操作失敗', 'error');
  }
}

function confirmDeleteWorkAdmin(id, title) {
  openConfirmModal({
    title: '永久刪除應援作品',
    message: `確定要刪除「${title}」與底下的所有返圖留言嗎？此動作無法復原。`,
    confirmText: '確認刪除',
    onConfirm: async () => {
      try {
        if (isPreviewMode) {
          state.remoteItems = state.remoteItems.filter((x) => x.id !== id);
          allWorkComments = allWorkComments.filter((c) => c.workId !== id);
          setLS(LS_KEYS.fallbackItems, state.remoteItems);
          removeLocalWorkComments(id);
          renderAll();
        } else {
          await adminDeleteWorkCascade(id);
          state.remoteItems = state.remoteItems.filter((x) => x.id !== id);
          allWorkComments = allWorkComments.filter((c) => c.workId !== id);
          scheduleAdminRender();
        }
        if (activePreviewMemberId) {
          const modal = document.getElementById('admin-preview-modal');
          if (modal && !modal.classList.contains('hidden')) {
            previewMemberActivity(activePreviewMemberId);
          }
        }
        showToast('已刪除作品與相關留言');
      } catch (err) {
        console.error(err);
        showToast('刪除失敗，請確認站長權限', 'error');
      }
    }
  });
}

// 6. PANEL 3：討論文章管理（含線上編輯）
function renderPostsPanel() {
  const wrap = document.getElementById('posts-table-wrap');
  if (!wrap) return;
  if (!isPreviewMode) {
    const notice = renderCollectionStatusHTML(['posts']);
    if (notice) { wrap.innerHTML = notice; return; }
  }
  const q = (document.getElementById('posts-search')?.value || '').trim().toLowerCase();
  const boardFilter = document.getElementById('posts-board-filter')?.value || 'all';

  const list = state.forumRemotePosts
    .filter((p) => {
      const bName = normalizeBoardName(p.board);
      if (boardFilter !== 'all' && bName !== boardFilter) return false;
      if (q) {
        const hay = [p.title, p.content, p.authorName, p.board, ...(p.tags || [])].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => ((b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)) || ((b.createdAtMs || 0) - (a.createdAtMs || 0)));

  if (!list.length) {
    wrap.innerHTML = `<p class="text-xs py-10 text-center" style="color: var(--text-muted);">目前沒有符合條件的討論文章。</p>`;
    return;
  }

  const pcCountMap = new Map();
  allPostComments.forEach((c) => {
    if (c.postId) pcCountMap.set(c.postId, (pcCountMap.get(c.postId) || 0) + 1);
  });

  const legacyPosts = state.forumRemotePosts.filter(isLegacyInlineImagePost);
  const migrateBanner = (!isPreviewMode && legacyPosts.length > 0)
    ? `<div class="rounded-2xl p-3.5 bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
         <span>偵測到 <strong>${legacyPosts.length}</strong> 篇舊文章將大圖直接存在 posts 內，搬移至 <code class="font-mono-code">post_images</code> 可大幅減少討論區載入流量（原圖完整保留）。</span>
         <button type="button" id="migrate-post-images-btn" onclick="migrateLegacyPostImages()" class="shrink-0 px-3 py-1.5 rounded-xl bg-amber-600 text-white font-bold hover:bg-amber-700 disabled:opacity-50">一鍵搬移瘦身</button>
       </div>`
    : '';
  const visiblePosts = list.slice(0, adminVisibleLimits.posts);
  wrap.innerHTML = migrateBanner + visiblePosts.map((p) => {
    const safeId = escapeAttrJs(p.id);
    return `
      <div class="p-3.5 rounded-2xl border bg-white flex flex-col md:flex-row md:items-center justify-between gap-3" style="border-color: var(--border-subtle);">
        <div class="min-w-0 space-y-1">
          <div class="flex flex-wrap items-center gap-1.5">
            ${p.pinned ? `<span class="pin-badge px-2 py-0.5 rounded-full text-[10px] font-bold">置頂</span>` : ''}
            <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold theme-soft">${escapeHtml(normalizeBoardName(p.board))}</span>
            <strong class="text-sm truncate max-w-[380px]" style="color: var(--secondary);">${escapeHtml(p.title)}</strong>
          </div>
          <div class="text-[11px] flex flex-wrap items-center gap-x-3 gap-y-0.5" style="color: var(--text-muted);">
            <span>作者：${escapeHtml(p.authorName || '匿名 UAENA')}</span>
            <span>讚 ${p.likes || 0} · 留言 ${pcCountMap.get(p.id) || getPostCommentCount(p)} · 檢舉 ${p.reports || 0}${(() => { const cnt = getAdminPostImageCount(p); return cnt > 0 ? ` · 附圖 ${cnt} 張${p.imagesSplit ? '（分離）' : ''}` : ''; })()}</span>
            <span>${formatDateTime(p.createdAtMs)}</span>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-1.5 shrink-0">
          <button type="button" onclick="previewPost('${safeId}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold theme-soft">預覽</button>
          <button type="button" onclick="openEditPostModal('${safeId}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border hover:bg-gray-50" style="border-color: var(--primary); color: var(--primary);">編輯</button>
          <button type="button" onclick="togglePostPin('${safeId}', ${p.pinned ? 'false' : 'true'})" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border hover:bg-gray-50" style="border-color: var(--border-subtle);">${p.pinned ? '取消置頂' : '置頂'}</button>
          <button type="button" onclick="confirmDeletePostAdmin('${safeId}', '${escapeAttrJs(p.title)}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100">刪除</button>
        </div>
      </div>
    `;
  }).join('') + buildAdminLoadMoreBtn('posts', list.length - visiblePosts.length);
}

function openEditPostModal(id) {
  const p = state.forumRemotePosts.find((x) => x.id === id);
  if (!p) return;
  document.getElementById('ep-id').value = p.id;
  document.getElementById('ep-board').value = normalizeBoardName(p.board);
  document.getElementById('ep-session').value = p.session || '';
  document.getElementById('ep-author').value = p.authorName || '匿名 UAENA';
  document.getElementById('ep-title').value = p.title || '';
  document.getElementById('ep-content').value = p.content || '';
  document.getElementById('ep-tags').value = (p.tags || []).join(', ');
  document.getElementById('ep-pinned').checked = Boolean(p.pinned);
  checkNicknameInput('ep-author', 'ep-author-hint');
  document.getElementById('edit-post-modal')?.classList.remove('hidden');
  refreshIcons();
}

function closeEditPostModal() {
  document.getElementById('edit-post-modal')?.classList.add('hidden');
}

async function submitEditPost(e) {
  e.preventDefault();
  const id = document.getElementById('ep-id').value;
  if (!id) return;
  const origPost = state.forumRemotePosts.find((x) => x.id === id);
  const nextAuthor = document.getElementById('ep-author').value.trim();
  if (nextAuthor && nextAuthor !== String(origPost?.authorName || '').trim()) {
    const aCheck = validateNickname(nextAuthor, { required: false, label: '顯示作者名稱' });
    if (!aCheck.ok) {
      showToast(aCheck.message, 'error');
      checkNicknameInput('ep-author', 'ep-author-hint');
      document.getElementById('ep-author')?.focus();
      return;
    }
  }

  const tags = String(document.getElementById('ep-tags').value || '')
    .split(/[,，]/)
    .map((s) => s.replace(/#/g, '').trim())
    .filter(Boolean)
    .slice(0, 5);

  const patch = {
    board: document.getElementById('ep-board').value,
    session: document.getElementById('ep-session').value.trim(),
    authorName: document.getElementById('ep-author').value.trim() || '匿名 UAENA',
    title: document.getElementById('ep-title').value.trim(),
    content: document.getElementById('ep-content').value.trim(),
    tags,
    pinned: Boolean(document.getElementById('ep-pinned').checked)
  };

  const btn = document.getElementById('ep-submit-btn');
  if (btn) { btn.disabled = true; btn.textContent = '儲存中...'; }

  try {
    if (isPreviewMode) {
      const idx = state.forumRemotePosts.findIndex((x) => x.id === id);
      if (idx >= 0) state.forumRemotePosts[idx] = { ...state.forumRemotePosts[idx], ...patch };
      setLS(LS_KEYS.forumFallbackPosts, state.forumRemotePosts);
      renderPostsPanel();
    } else {
      await adminUpdateDoc('posts', id, patch);
      const idx = state.forumRemotePosts.findIndex((x) => x.id === id);
      if (idx >= 0) state.forumRemotePosts[idx] = { ...state.forumRemotePosts[idx], ...patch };
      scheduleAdminRender();
    }
    closeEditPostModal();
    showToast('已儲存文章修改！', 'success');
  } catch (err) {
    console.error(err);
    showToast('儲存失敗，請確認站長權限', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '儲存文章修改'; }
  }
}

async function togglePostPin(id, pinned) {
  try {
    if (isPreviewMode) {
      const p = state.forumRemotePosts.find((x) => x.id === id);
      if (p) p.pinned = pinned;
      setLS(LS_KEYS.forumFallbackPosts, state.forumRemotePosts);
      renderPostsPanel();
    } else {
      await adminUpdateDoc('posts', id, { pinned });
      const p = state.forumRemotePosts.find((x) => x.id === id);
      if (p) p.pinned = pinned;
      scheduleAdminRender();
    }
    showToast(pinned ? '已置頂該篇文章' : '已取消置頂', 'success');
  } catch (err) {
    console.error(err);
    showToast('操作失敗', 'error');
  }
}

function confirmDeletePostAdmin(id, title) {
  openConfirmModal({
    title: '永久刪除討論文章',
    message: `確定要刪除「${title}」與底下的樓層留言嗎？此動作無法復原。`,
    confirmText: '確認刪除',
    onConfirm: async () => {
      try {
        if (isPreviewMode) {
          state.forumRemotePosts = state.forumRemotePosts.filter((x) => x.id !== id);
          allPostComments = allPostComments.filter((c) => c.postId !== id);
          setLS(LS_KEYS.forumFallbackPosts, state.forumRemotePosts);
          removeLocalPostComments(id);
          renderAll();
        } else {
          await adminDeletePostCascade(id);
          state.forumRemotePosts = state.forumRemotePosts.filter((x) => x.id !== id);
          allPostComments = allPostComments.filter((c) => c.postId !== id);
          scheduleAdminRender();
        }
        showToast('已刪除文章與相關留言');
      } catch (err) {
        console.error(err);
        showToast('刪除失敗，請確認站長權限', 'error');
      }
    }
  });
}

// 7. PANEL 4：留言審核管理（work_comments & post_comments）
function setCommentsSource(src) {
  commentsSource = src === 'post' ? 'post' : 'work';
  const tw = document.getElementById('cm-tab-work');
  const tp = document.getElementById('cm-tab-post');
  if (tw && tp) {
    tw.classList.toggle('admin-nav-active', commentsSource === 'work');
    tp.classList.toggle('admin-nav-active', commentsSource === 'post');
    tw.style.color = commentsSource === 'work' ? '' : 'var(--text-muted)';
    tp.style.color = commentsSource === 'post' ? '' : 'var(--text-muted)';
  }
  adminVisibleLimits.comments = ADMIN_PAGE_SIZE;
  renderCommentsPanel();
  if (!isPreviewMode && state.firebaseReady && state.isAdmin) {
    ensureCollectionsLoaded([commentsSource === 'work' ? 'workComments' : 'postComments'], { force: false });
  }
}

function renderCommentsPanel() {
  const wrap = document.getElementById('comments-list-wrap');
  if (!wrap) return;
  if (!isPreviewMode) {
    const notice = renderCollectionStatusHTML([commentsSource === 'work' ? 'workComments' : 'postComments']);
    if (notice) { wrap.innerHTML = notice; return; }
  }
  const q = (document.getElementById('comments-search')?.value || '').trim().toLowerCase();

  if (commentsSource === 'work') {
    const workMap = new Map(state.remoteItems.map((w) => [w.id, w.title || '未命名應援作品']));

    const list = allWorkComments.filter((c) => {
      if (!q) return true;
      const parentTitle = workMap.get(c.workId) || c.workId || '';
      return [c.text, c.author, parentTitle].join(' ').toLowerCase().includes(q);
    });

    if (!list.length) {
      wrap.innerHTML = `<p class="text-xs py-10 text-center" style="color: var(--text-muted);">目前沒有作品返圖留言紀錄。</p>`;
      return;
    }

    const visibleWc = list.slice(0, adminVisibleLimits.comments);
    wrap.innerHTML = visibleWc.map((c) => {
      const parentTitle = workMap.get(c.workId) || `作品 ID：${c.workId}`;
      return `
        <div class="p-3.5 rounded-2xl border bg-white flex flex-col sm:flex-row sm:items-start justify-between gap-3" style="border-color: var(--border-subtle);">
          <div class="min-w-0 space-y-1 flex-1">
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <strong style="color: var(--secondary);">${escapeHtml(c.author || 'UAENA')}</strong>
              <span class="px-2 py-0.5 rounded-full theme-soft text-[10px] truncate max-w-[260px]">作品：${escapeHtml(parentTitle)}</span>
              <span class="text-[11px]" style="color: var(--text-muted);">${formatDateTime(c.createdAtMs)}</span>
            </div>
            <p class="text-sm whitespace-pre-line break-words" style="color: var(--text-main);">${escapeHtml(c.text)}</p>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" onclick="previewWork('${escapeAttrJs(c.workId)}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold theme-soft">看作品</button>
            <button type="button" onclick="confirmDeleteComment('work', '${escapeAttrJs(c.id)}', '${escapeAttrJs(c.workId)}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100">刪除留言</button>
          </div>
        </div>
      `;
    }).join('') + buildAdminLoadMoreBtn('comments', list.length - visibleWc.length);
  } else {
    const postMap = new Map(state.forumRemotePosts.map((p) => [p.id, p.title]));

    const list = allPostComments.filter((c) => {
      if (!q) return true;
      const parentTitle = postMap.get(c.postId) || c.postId || '';
      return [c.text, c.authorName, `B${c.floor}`, parentTitle].join(' ').toLowerCase().includes(q);
    });

    if (!list.length) {
      wrap.innerHTML = `<p class="text-xs py-10 text-center" style="color: var(--text-muted);">目前沒有討論區樓層留言紀錄。</p>`;
      return;
    }

    const visiblePc = list.slice(0, adminVisibleLimits.comments);
    wrap.innerHTML = visiblePc.map((c) => {
      const parentTitle = postMap.get(c.postId) || `文章 ID：${c.postId}`;
      return `
        <div class="p-3.5 rounded-2xl border bg-white flex flex-col sm:flex-row sm:items-start justify-between gap-3" style="border-color: var(--border-subtle);">
          <div class="min-w-0 space-y-1 flex-1">
            <div class="flex flex-wrap items-center gap-1.5 text-xs">
              <span class="font-mono-code font-bold" style="color: var(--primary);">B${escapeHtml(c.floor || '?')}</span>
              <strong style="color: var(--secondary);">${escapeHtml(c.authorName || '匿名 UAENA')}</strong>
              ${c.isOp ? `<span class="op-badge px-1.5 py-0.2 rounded text-[10px] font-bold">原PO</span>` : ''}
              <span class="px-2 py-0.5 rounded-full theme-soft text-[10px] truncate max-w-[260px]">文章：${escapeHtml(parentTitle)}</span>
              <span class="text-[11px]" style="color: var(--text-muted);">${formatDateTime(c.createdAtMs)}</span>
            </div>
            <p class="text-sm whitespace-pre-line break-words" style="color: var(--text-main);">${escapeHtml(c.text)}</p>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" onclick="previewPost('${escapeAttrJs(c.postId)}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold theme-soft">看文章</button>
            <button type="button" onclick="confirmDeleteComment('post', '${escapeAttrJs(c.id)}', '${escapeAttrJs(c.postId)}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100">刪除留言</button>
          </div>
        </div>
      `;
    }).join('') + buildAdminLoadMoreBtn('comments', list.length - visiblePc.length);
  }
}

function confirmDeleteComment(type, commentId, parentId) {
  openConfirmModal({
    title: '刪除單則留言',
    message: '確定要永久刪除此則留言嗎？刪除後會自動更新計數。',
    confirmText: '確認刪除',
    onConfirm: async () => {
      try {
        if (isPreviewMode) {
          if (type === 'work') {
            const wcMap = getLS(LS_KEYS.fallbackComments, {});
            if (parentId && Array.isArray(wcMap[parentId])) {
              wcMap[parentId] = wcMap[parentId].filter((c, idx) => (c.id || `wc-local-${parentId}-${idx}`) !== commentId);
              setLS(LS_KEYS.fallbackComments, wcMap);
              const pw = state.remoteItems.find((w) => w.id === parentId);
              if (pw) {
                pw.commentsCount = wcMap[parentId].length;
                setLS(LS_KEYS.fallbackItems, state.remoteItems);
              }
            }
            allWorkComments = allWorkComments.filter((c) => c.id !== commentId);
          } else {
            const pcMap = getLS(LS_KEYS.forumFallbackComments, {});
            if (parentId && Array.isArray(pcMap[parentId])) {
              pcMap[parentId] = pcMap[parentId].filter((c, idx) => (c.id || `pc-local-${parentId}-${idx}`) !== commentId);
              setLS(LS_KEYS.forumFallbackComments, pcMap);
              const pp = state.forumRemotePosts.find((p) => p.id === parentId);
              if (pp) {
                pp.commentsCount = pcMap[parentId].length;
                setLS(LS_KEYS.forumFallbackPosts, state.forumRemotePosts);
              }
            }
            allPostComments = allPostComments.filter((c) => c.id !== commentId);
          }
          renderAll();
        } else {
          if (type === 'work') {
            await adminDeleteSingleWorkComment(commentId, parentId);
            allWorkComments = allWorkComments.filter((c) => c.id !== commentId);
            const pw = state.remoteItems.find((w) => w.id === parentId);
            if (pw) pw.commentsCount = Math.max(0, Number(pw.commentsCount || 0) - 1);
          } else {
            await adminDeleteSinglePostComment(commentId, parentId);
            allPostComments = allPostComments.filter((c) => c.id !== commentId);
            const pp = state.forumRemotePosts.find((p) => p.id === parentId);
            if (pp) pp.commentsCount = Math.max(0, Number(pp.commentsCount || 0) - 1);
          }
          scheduleAdminRender();
        }
        showToast('已刪除該則留言');
      } catch (err) {
        console.error(err);
        showToast('刪除失敗，請確認站長權限', 'error');
      }
    }
  });
}

// 7B. PANEL 4B：會員列表管理（搜尋、排序、活動統計、動態預覽、改名、重設固定備用碼、刪除）
function getMemberActivity(m) {
  const works = state.remoteItems.filter((w) => w.memberId === m.id);
  const posts = state.forumRemotePosts.filter((p) => p.memberId === m.id);
  const wComments = allWorkComments.filter((c) => c.memberId === m.id);
  const pComments = allPostComments.filter((c) => c.memberId === m.id);
  return {
    works,
    posts,
    wComments,
    pComments,
    totalContent: works.length + posts.length + wComments.length + pComments.length
  };
}

function renderMembersPanel() {
  const strip = document.getElementById('members-stats-strip');
  const wrap = document.getElementById('members-list-wrap');
  if (!wrap) return;
  if (!isPreviewMode) {
    const notice = renderCollectionStatusHTML(['members']);
    if (notice) {
      if (strip) strip.innerHTML = '';
      wrap.innerHTML = notice;
      return;
    }
  }
  const hasWorksStats = isPreviewMode || loadedCollections.works;
  const hasPostsStats = isPreviewMode || loadedCollections.posts;
  const hasWcStats = isPreviewMode || loadedCollections.workComments;
  const hasPcStats = isPreviewMode || loadedCollections.postComments;
  const hasAllStats = hasWorksStats && hasPostsStats && hasWcStats && hasPcStats;

  const workCntByMem = new Map();
  state.remoteItems.forEach((w) => {
    if (w.memberId) workCntByMem.set(w.memberId, (workCntByMem.get(w.memberId) || 0) + 1);
  });
  const postCntByMem = new Map();
  state.forumRemotePosts.forEach((p) => {
    if (p.memberId) postCntByMem.set(p.memberId, (postCntByMem.get(p.memberId) || 0) + 1);
  });
  const wcCntByMem = new Map();
  allWorkComments.forEach((c) => {
    if (c.memberId) wcCntByMem.set(c.memberId, (wcCntByMem.get(c.memberId) || 0) + 1);
  });
  const pcCntByMem = new Map();
  allPostComments.forEach((c) => {
    if (c.memberId) pcCntByMem.set(c.memberId, (pcCntByMem.get(c.memberId) || 0) + 1);
  });

  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  let recentCount = 0;
  let withWorks = 0;
  let withPosts = 0;
  allMembers.forEach((m) => {
    if ((m.createdAtMs || 0) >= sevenDaysAgo) recentCount += 1;
    if (workCntByMem.has(m.id)) withWorks += 1;
    if (postCntByMem.has(m.id)) withPosts += 1;
  });

  if (strip) {
    strip.innerHTML = `
      <div class="rounded-2xl p-4 theme-soft">
        <div class="text-[11px] font-semibold" style="color: var(--text-muted);">註冊會員總數</div>
        <div class="font-mono-code text-2xl font-extrabold mt-0.5" style="color: var(--secondary);">${allMembers.length}</div>
      </div>
      <div class="rounded-2xl p-4 theme-soft">
        <div class="text-[11px] font-semibold" style="color: var(--text-muted);">有投稿作品會員</div>
        <div class="font-mono-code text-2xl font-extrabold mt-0.5" style="color: var(--primary);">${hasWorksStats ? withWorks : '--'}</div>
      </div>
      <div class="rounded-2xl p-4 theme-soft">
        <div class="text-[11px] font-semibold" style="color: var(--text-muted);">有發表文章會員</div>
        <div class="font-mono-code text-2xl font-extrabold mt-0.5" style="color: var(--ibon-green);">${hasPostsStats ? withPosts : '--'}</div>
      </div>
      <div class="rounded-2xl p-4 theme-soft">
        <div class="text-[11px] font-semibold" style="color: var(--text-muted);">近 7 天新加入</div>
        <div class="font-mono-code text-2xl font-extrabold mt-0.5" style="color: var(--secondary);">${recentCount}</div>
      </div>
    `;
  }

  if (membersLoadError) {
    wrap.innerHTML = `<div class="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-800">${escapeHtml(membersLoadError)}</div>`;
    return;
  }

  const q = (document.getElementById('members-search')?.value || '').trim().toLowerCase();
  const sortMode = document.getElementById('members-sort')?.value || 'newest';
  if (q !== lastMembersQuery || sortMode !== lastMembersSort) {
    membersCurrentPage = 1;
    lastMembersQuery = q;
    lastMembersSort = sortMode;
  }

  const list = allMembers
    .filter((m) => {
      if (!q) return true;
      return [m.name, m.id, m.authUid].join(' ').toLowerCase().includes(q);
    })
    .map((m) => {
      const worksCount = workCntByMem.get(m.id) || 0;
      const postsCount = postCntByMem.get(m.id) || 0;
      const wCommentsCount = wcCntByMem.get(m.id) || 0;
      const pCommentsCount = pcCntByMem.get(m.id) || 0;
      return {
        member: m,
        act: {
          worksCount,
          postsCount,
          wCommentsCount,
          pCommentsCount,
          totalContent: worksCount + postsCount + wCommentsCount + pCommentsCount
        }
      };
    });

  list.sort((a, b) => {
    if (sortMode === 'updated') return (b.member.updatedAtMs || 0) - (a.member.updatedAtMs || 0);
    if (sortMode === 'active') return b.act.totalContent - a.act.totalContent;
    if (sortMode === 'name') return String(a.member.name || '').localeCompare(String(b.member.name || ''), 'zh-Hant-TW');
    return (b.member.createdAtMs || 0) - (a.member.createdAtMs || 0);
  });

  if (!list.length) {
    membersCurrentPage = 1;
    wrap.innerHTML = `<p class="text-xs py-10 text-center" style="color: var(--text-muted);">目前沒有符合條件的註冊會員。</p>`;
    return;
  }

  const totalPages = Math.max(1, Math.ceil(list.length / MEMBERS_PAGE_SIZE));
  if (membersCurrentPage > totalPages) membersCurrentPage = totalPages;
  if (membersCurrentPage < 1) membersCurrentPage = 1;
  const startIdx = (membersCurrentPage - 1) * MEMBERS_PAGE_SIZE;
  const visibleMembers = list.slice(startIdx, startIdx + MEMBERS_PAGE_SIZE);
  const statsBannerHtml = !hasAllStats
    ? `<div class="rounded-2xl p-3 theme-soft flex flex-wrap items-center justify-between gap-2 text-xs">
         <span style="color: var(--text-muted);">為節省流量，目前僅載入輕量會員資料（作品／文章／留言數尚未讀取）。</span>
         <button type="button" onclick="loadMemberStatsData()" class="shrink-0 px-3 py-1.5 rounded-xl bg-white border font-bold hover:bg-gray-50" style="border-color: var(--border-subtle); color: var(--secondary);">載入發布統計</button>
       </div>`
    : '';
  wrap.innerHTML = statsBannerHtml + visibleMembers.map(({ member: m, act }) => {
    const safeId = escapeAttrJs(m.id);
    const safeName = escapeAttrJs(m.name || '未命名會員');
    const avatarTxt = String(m.name || 'U').slice(0, 1).toUpperCase();
    return `
      <div class="p-4 rounded-2xl border bg-white flex flex-col lg:flex-row lg:items-center justify-between gap-3" style="border-color: var(--border-subtle);">
        <div class="flex items-start gap-3 min-w-0">
          <div class="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold text-white shrink-0" style="background-color: var(--primary);">${escapeHtml(avatarTxt)}</div>
          <div class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <strong class="text-sm" style="color: var(--secondary);">${escapeHtml(m.name || '未命名會員')}</strong>
              ${m.backupCode
                ? `<button type="button" onclick="copyMemberBackupCode('${escapeAttrJs(m.backupCode)}')" class="font-mono-code px-2 py-0.5 rounded-full text-[10px] font-extrabold tracking-wider bg-[#128050]/10 text-[#128050] hover:bg-[#128050]/20" title="點擊複製此會員備用碼">備用碼：${escapeHtml(m.backupCode)}</button>`
                : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-100 text-gray-600">舊版未紀錄明碼 (v${Number(m.codeGen || 1)})</span>`}
            </div>
            <div class="text-[11px] flex flex-wrap items-center gap-x-2.5 gap-y-0.5" style="color: var(--text-muted);">
              <button type="button" onclick="copyMemberId('${safeId}')" class="font-mono-code hover:underline inline-flex items-center gap-1" title="點擊複製完整會員 ID">ID：${escapeHtml(m.id)}</button>
              <span>註冊：${formatDateTime(m.createdAtMs)}</span>
              <span>更新：${formatDateTime(m.updatedAtMs || m.createdAtMs)}</span>
            </div>
            <div class="text-[11px] flex flex-wrap items-center gap-x-3 gap-y-0.5 font-medium" style="color: var(--text-main);">
              <span>作品 <strong>${hasWorksStats ? act.worksCount : '--'}</strong></span>
              <span>文章 <strong>${hasPostsStats ? act.postsCount : '--'}</strong></span>
              <span>留言 <strong>${hasWcStats ? act.wCommentsCount : '--'}</strong></span>
              <span>討論留言 <strong>${hasPcStats ? act.pCommentsCount : '--'}</strong></span>
            </div>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-1.5 shrink-0">
          <button type="button" onclick="previewMemberActivity('${safeId}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold theme-soft">查看動態</button>
          <button type="button" onclick="openEditMemberModal('${safeId}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border hover:bg-gray-50" style="border-color: var(--primary); color: var(--primary);">編輯名稱</button>
          <button type="button" onclick="confirmResetMemberCode('${safeId}', '${safeName}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-amber-200 text-amber-800 hover:bg-amber-50">重設備用碼</button>
          <button type="button" onclick="confirmDeleteMember('${safeId}', '${safeName}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100">刪除會員</button>
        </div>
      </div>
    `;
  }).join('') + buildMembersPaginationHTML(list.length, totalPages, startIdx + 1, startIdx + visibleMembers.length);
  refreshIcons();
}

function buildMembersPageNumbers(current, total) {
  if (total <= 7) {
    const arr = [];
    for (let i = 1; i <= total; i += 1) arr.push(i);
    return arr;
  }
  if (current <= 3) return [1, 2, 3, 4, '...', total];
  if (current >= total - 2) return [1, '...', total - 3, total - 2, total - 1, total];
  return [1, '...', current - 1, current, current + 1, '...', total];
}

function buildMembersPaginationHTML(totalItems, totalPages, rangeStart, rangeEnd) {
  if (totalItems <= MEMBERS_PAGE_SIZE || totalPages <= 1) return '';
  const prevDisabled = membersCurrentPage <= 1;
  const nextDisabled = membersCurrentPage >= totalPages;
  const pages = buildMembersPageNumbers(membersCurrentPage, totalPages);

  const pageBtns = pages.map((p) => {
    if (p === '...') {
      return `<span class="px-1.5 py-1 text-xs font-bold select-none" style="color: var(--text-muted);">…</span>`;
    }
    const active = p === membersCurrentPage;
    return `<button type="button" onclick="goToMembersPage(${p})" ${active ? 'aria-current="page"' : ''} class="min-w-[34px] h-8 px-2.5 rounded-xl text-xs font-bold border transition ${active ? 'pill-active shadow-sm' : 'bg-white hover:opacity-85'}" style="${active ? '' : 'border-color: var(--border-subtle); color: var(--secondary);'}">${p}</button>`;
  }).join('');

  const rangeText = rangeStart === rangeEnd
    ? `顯示第 ${rangeStart} 位`
    : `顯示第 ${rangeStart}–${rangeEnd} 位`;

  return `
    <nav id="members-pagination" aria-label="會員列表分頁" class="pt-4 flex flex-col items-center gap-2">
      <div class="flex flex-wrap items-center justify-center gap-1.5">
        <button type="button" onclick="goToMembersPage(${membersCurrentPage - 1})" ${prevDisabled ? 'disabled' : ''} class="h-8 px-3 rounded-xl text-xs font-bold border bg-white inline-flex items-center gap-1 transition hover:opacity-85 disabled:opacity-40 disabled:cursor-not-allowed" style="border-color: var(--border-subtle); color: var(--secondary);">
          <i data-lucide="chevron-left" class="w-3.5 h-3.5"></i><span>上一頁</span>
        </button>
        ${pageBtns}
        <button type="button" onclick="goToMembersPage(${membersCurrentPage + 1})" ${nextDisabled ? 'disabled' : ''} class="h-8 px-3 rounded-xl text-xs font-bold border bg-white inline-flex items-center gap-1 transition hover:opacity-85 disabled:opacity-40 disabled:cursor-not-allowed" style="border-color: var(--border-subtle); color: var(--secondary);">
          <span>下一頁</span><i data-lucide="chevron-right" class="w-3.5 h-3.5"></i>
        </button>
      </div>
      <p class="text-[11px]" style="color: var(--text-muted);">第 ${membersCurrentPage} / ${totalPages} 頁・${rangeText}，共 ${totalItems} 位會員</p>
    </nav>
  `;
}

function goToMembersPage(page) {
  const next = Number(page);
  if (!Number.isFinite(next)) return;
  const target = Math.max(1, Math.floor(next));
  if (target === membersCurrentPage) return;
  membersCurrentPage = target;
  renderMembersPanel();
  const el = document.getElementById('panel-members');
  if (el && typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

async function copyMemberId(id) {
  await copyText(id);
  showToast(`已複製會員 ID：${id}`, 'success');
}

async function copyMemberBackupCode(code) {
  if (!code) return;
  await copyText(code);
  showToast(`已複製備用碼：${code}`, 'success');
}

async function previewMemberActivity(id) {
  if (!isPreviewMode && !loadedCollections.members) {
    showToast('正在讀取會員資料...');
    await ensureCollectionsLoaded(['members'], { force: false });
  }
  const m = allMembers.find((x) => x.id === id);
  if (!m) { showToast('找不到此會員'); return; }
  activePreviewMemberId = m.id;
  const act = getMemberActivity(m);
  document.getElementById('preview-modal-title').textContent = `會員動態：${m.name || '未命名'}`;
  document.getElementById('preview-modal-body').innerHTML = `
    <div class="rounded-2xl p-4 theme-soft text-xs space-y-1">
      <div><strong>會員名稱：</strong>${escapeHtml(m.name || '')}</div>
      <div><strong>會員 ID：</strong><span class="font-mono-code">${escapeHtml(m.id)}</span></div>
      <div><strong>綁定 authUid：</strong><span class="font-mono-code">${escapeHtml(m.authUid || '未紀錄')}</span></div>
      <div><strong>備用碼：</strong>${m.backupCode ? `<span class="font-mono-code font-extrabold text-[#128050] tracking-widest">${escapeHtml(m.backupCode)}</span>` : '舊版未紀錄明碼'}（版本 v${Number(m.codeGen || 1)}）</div>
      <div><strong>註冊／更新：</strong>${formatDateTime(m.createdAtMs)} / ${formatDateTime(m.updatedAtMs || m.createdAtMs)}</div>
    </div>

    <div class="space-y-2">
      <h4 class="text-xs font-bold" style="color: var(--secondary);">應援作品 (${act.works.length})</h4>
      ${act.works.length === 0 ? `<p class="text-xs" style="color: var(--text-muted);">尚未投稿作品</p>` : act.works.map((w) => `
        <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl border text-xs" style="border-color: var(--border-subtle);">
          <span class="truncate font-semibold min-w-0">${escapeHtml(w.title || '未命名應援作品')}</span>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" onclick="previewWork('${escapeAttrJs(w.id)}')" class="px-2.5 py-1 rounded-lg theme-soft font-semibold">預覽</button>
            <button type="button" onclick="confirmDeleteWorkAdmin('${escapeAttrJs(w.id)}', '${escapeAttrJs(w.title || '未命名應援作品')}')" class="px-2.5 py-1 rounded-lg font-bold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100">刪除</button>
          </div>
        </div>
      `).join('')}
    </div>

    <div class="space-y-2">
      <h4 class="text-xs font-bold" style="color: var(--secondary);">討論文章 (${act.posts.length})</h4>
      ${act.posts.length === 0 ? `<p class="text-xs" style="color: var(--text-muted);">尚未發表文章</p>` : act.posts.map((p) => `
        <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl border text-xs" style="border-color: var(--border-subtle);">
          <span class="truncate font-semibold">${escapeHtml(p.title)}</span>
          <button type="button" onclick="previewPost('${escapeAttrJs(p.id)}')" class="shrink-0 px-2.5 py-1 rounded-lg theme-soft font-semibold">預覽</button>
        </div>
      `).join('')}
    </div>

    <div class="space-y-2">
      <h4 class="text-xs font-bold" style="color: var(--secondary);">近期留言 (返圖 ${act.wComments.length} / 討論 ${act.pComments.length})</h4>
      ${(act.wComments.length + act.pComments.length) === 0 ? `<p class="text-xs" style="color: var(--text-muted);">尚無關聯留言（註：舊版未寫入 memberId 的留言不會列於此）</p>` : `
        <div class="space-y-1.5 max-h-48 overflow-y-auto">
          ${[...act.wComments.map((c) => ({ kind: '作品返圖', text: c.text, t: c.createdAtMs })), ...act.pComments.map((c) => ({ kind: `討論 B${c.floor || '?'}`, text: c.text, t: c.createdAtMs }))]
            .sort((a, b) => (b.t || 0) - (a.t || 0))
            .slice(0, 20)
            .map((c) => `
              <div class="p-2.5 rounded-xl theme-soft text-xs">
                <div class="flex items-center justify-between text-[10px] mb-0.5" style="color: var(--text-muted);">
                  <span class="font-bold">${escapeHtml(c.kind)}</span>
                  <span>${formatDateTime(c.t)}</span>
                </div>
                <div class="whitespace-pre-line break-words">${escapeHtml(c.text)}</div>
              </div>
            `).join('')}
        </div>
      `}
    </div>
  `;
  document.getElementById('admin-preview-modal')?.classList.remove('hidden');
  refreshIcons();
}

function openEditMemberModal(id) {
  const m = allMembers.find((x) => x.id === id);
  if (!m) return;
  document.getElementById('em-id-input').value = m.id;
  document.getElementById('em-member-id').textContent = m.id;
  document.getElementById('em-name-input').value = m.name || '';
  checkNicknameInput('em-name-input', 'em-name-hint');
  document.getElementById('edit-member-modal')?.classList.remove('hidden');
  refreshIcons();
}

function closeEditMemberModal() {
  document.getElementById('edit-member-modal')?.classList.add('hidden');
}

async function submitEditMemberName(e) {
  e.preventDefault();
  const id = document.getElementById('em-id-input').value;
  const nameCheck = validateNickname(document.getElementById('em-name-input').value || '', { required: true, label: '會員名稱' });
  if (!id) return;
  if (!nameCheck.ok) {
    showToast(nameCheck.message, 'error');
    checkNicknameInput('em-name-input', 'em-name-hint');
    document.getElementById('em-name-input')?.focus();
    return;
  }
  const newName = nameCheck.value;
  const btn = document.getElementById('em-submit-btn');
  if (btn) { btn.disabled = true; btn.textContent = '儲存中...'; }

  try {
    if (isPreviewMode) {
      const localList = getLS(LS_KEYS.membersLocal, []);
      const target = localList.find((x) => x.id === id);
      if (target) {
        target.name = newName;
        target.updatedAtMs = Date.now();
        setLS(LS_KEYS.membersLocal, localList);
      }
      allMembers = localList;
      state.membersList = allMembers;
      renderAll();
    } else {
      await adminUpdateDoc('members', id, { name: newName });
      const tm = allMembers.find((x) => x.id === id);
      if (tm) { tm.name = newName; tm.updatedAtMs = Date.now(); }
      state.membersList = allMembers;
      scheduleAdminRender();
    }
    closeEditMemberModal();
    showToast('已更新會員顯示名稱！', 'success');
  } catch (err) {
    console.error(err);
    showToast('更新失敗，請確認站長權限', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '儲存名稱'; }
  }
}

function confirmResetMemberCode(id, name) {
  const m = allMembers.find((x) => x.id === id);
  if (!m) return;
  openConfirmModal({
    title: `重設「${name}」的固定備用碼？`,
    message: '產生新的固定備用碼後，該會員原本的舊備用碼會立即失效，請將新備用碼私訊提供給該會員。',
    confirmText: '確認重設',
    onConfirm: async () => {
      try {
        const newCode = generateOneCode();
        const newHash = hashBackupCode(newCode);
        const nextGen = Number(m.codeGen || 1) + 1;
        if (isPreviewMode) {
          const localList = getLS(LS_KEYS.membersLocal, []);
          const target = localList.find((x) => x.id === id);
          if (target) {
            target.backupCode = newCode;
            target.codeHash = newHash;
            delete target.codeHashes;
            target.totalCodes = 1;
            target.codeGen = nextGen;
            target.updatedAtMs = Date.now();
            setLS(LS_KEYS.membersLocal, localList);
          }
          allMembers = localList;
          state.membersList = allMembers;
          renderAll();
        } else {
          await adminResetMemberCodeCloud({
            memberId: id,
            nextCodeGen: nextGen,
            oldCodeHash: m.codeHash || '',
            backupCode: newCode,
            newCodeHash: newHash
          });
          const tm = allMembers.find((x) => x.id === id);
          if (tm) {
            tm.backupCode = newCode;
            tm.codeHash = newHash;
            tm.totalCodes = 1;
            tm.codeGen = nextGen;
            tm.updatedAtMs = Date.now();
          }
          state.membersList = allMembers;
          scheduleAdminRender();
        }
        lastResetCode = newCode;
        lastResetName = m.name || name;
        document.getElementById('rmc-member-name').textContent = lastResetName;
        document.getElementById('rmc-new-code').textContent = lastResetCode;
        document.getElementById('reset-member-code-modal')?.classList.remove('hidden');
        refreshIcons();
        showToast('已產生新固定備用碼，舊碼已失效！', 'success');
      } catch (err) {
        console.error(err);
        showToast('重設備用碼失敗，請確認站長權限', 'error');
      }
    }
  });
}

function closeResetCodeModal() {
  lastResetCode = '';
  lastResetName = '';
  document.getElementById('reset-member-code-modal')?.classList.add('hidden');
}

async function copyResetMemberCode() {
  if (!lastResetCode) return;
  await copyText(lastResetCode);
  showToast(`已複製新備用碼：${lastResetCode}`, 'success');
}

function downloadResetMemberCodeTxt() {
  if (!lastResetCode) return;
  const text = `2027 IU〈A Known Person〉高雄場・台北場 · 應援 ibon 共享站
會員名稱：${lastResetName}
重設時間：${new Date().toLocaleString('zh-TW')}

新固定登入備用碼（可重複使用）：
${lastResetCode}

舊備用碼已失效，請妥善保存此組新碼。
`;
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `IU2027_重設備用碼_${(lastResetName || 'member').replace(/[\/:*?"<>|]/g, '_')}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  showToast('已下載備用碼文字檔！', 'success');
}

function confirmDeleteMember(id, name) {
  const m = allMembers.find((x) => x.id === id);
  openConfirmModal({
    title: `刪除會員「${name}」？`,
    message: '刪除後該會員的備用碼將失效並無法再登入；其先前已發布的作品、文章與留言不會自動刪除（如需移除請至各分頁處理）。',
    confirmText: '確認刪除',
    onConfirm: async () => {
      try {
        if (isPreviewMode) {
          const next = getLS(LS_KEYS.membersLocal, []).filter((x) => x.id !== id);
          setLS(LS_KEYS.membersLocal, next);
          allMembers = next;
          state.membersList = allMembers;
          renderAll();
        } else {
          await adminDeleteMember(id, m?.codeHash || '');
          allMembers = allMembers.filter((x) => x.id !== id);
          state.membersList = allMembers;
          scheduleAdminRender();
        }
        showToast('已刪除該會員帳號與備用碼');
      } catch (err) {
        console.error(err);
        showToast('刪除會員失敗，請確認站長權限', 'error');
      }
    }
  });
}

// 8. PANEL 5：檢舉佇列（含一鍵標記失效／刪除並結案）
function renderReportsPanel() {
  const wrap = document.getElementById('reports-list-wrap');
  if (!wrap) return;
  if (!isPreviewMode) {
    const notice = renderCollectionStatusHTML(['reports']);
    if (notice) { wrap.innerHTML = notice; return; }
  }
  const filter = document.getElementById('reports-status-filter')?.value || 'open';
  const typeFilter = document.getElementById('reports-type-filter')?.value || 'all';
  const list = state.reportsList.filter((r) => {
    const okStatus = filter === 'all' || (r.status || 'open') === filter;
    const rType = r.targetType || 'work';
    const okType = typeFilter === 'all' || rType === typeFilter;
    return okStatus && okType;
  });

  if (!list.length) {
    wrap.innerHTML = `<p class="text-xs py-10 text-center" style="color: var(--text-muted);">目前沒有符合條件的檢舉／失效回報紀錄 🎉</p>`;
    return;
  }

  wrap.innerHTML = list.map((r) => {
    const safeId = escapeAttrJs(r.id);
    const rawType = r.targetType || 'work';
    const isSite = rawType === 'site';
    const tType = escapeAttrJs(rawType);
    const tId = escapeAttrJs(r.targetId || '');
    const tTitle = escapeAttrJs(r.targetTitle || r.targetId || '');
    const st = r.status || 'open';
    const pillClass = st === 'resolved' ? 'status-pill-resolved' : st === 'dismissed' ? 'status-pill-dismissed' : 'status-pill-open';
    const pillText = st === 'resolved' ? '已處理' : st === 'dismissed' ? '已忽略' : '待處理';
    const typeLabel = isSite ? '全站回報' : (rawType === 'work' ? '應援作品' : '討論文章');
    const typeStyle = isSite ? 'background-color: var(--primary-soft); color: var(--primary);' : '';
    const hasReporterMember = Boolean(r.reporterMemberId && (!loadedCollections.members || isPreviewMode || allMembers.some((m) => m.id === r.reporterMemberId)));
    return `
      <div class="p-4 rounded-2xl border bg-white space-y-3" style="border-color: var(--border-subtle);">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <span class="px-2 py-0.5 rounded-full font-bold ${pillClass}">${pillText}</span>
            ${r.adminReply ? '<span class="px-2 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-800">已回信</span>' : ''}
            <span class="px-2 py-0.5 rounded-full font-semibold ${isSite ? '' : 'theme-soft'}" style="${typeStyle}">${typeLabel}</span>
            <span class="font-bold text-amber-800">${escapeHtml(r.reason)}</span>
          </div>
          <span class="text-[11px]" style="color: var(--text-muted);">${formatDateTime(r.createdAtMs)}</span>
        </div>
        <div class="space-y-1.5">
          <div class="text-sm font-bold" style="color: var(--secondary);">${escapeHtml(r.targetTitle || r.targetId)}</div>
          ${(r.reporterName || r.reporterMemberId) ? `<div class="text-[11px]" style="color: var(--text-muted);">回報者：<strong>${escapeHtml(r.reporterName || '會員')}</strong>${r.reporterMemberId ? `（<span class="font-mono-code">${escapeHtml(r.reporterMemberId)}</span>）` : ''}</div>` : ''}
          ${r.detail ? `<p class="text-xs rounded-xl p-2.5 theme-soft whitespace-pre-line break-words">${escapeHtml(r.detail)}</p>` : ''}
          ${r.adminReply ? `
            <div class="rounded-xl p-2.5 border text-xs space-y-1" style="background-color: #F0FDF4; border-color: #BBF7D0;">
              <div class="flex items-center justify-between gap-2 text-[10px]">
                <span class="font-bold text-emerald-800 inline-flex items-center gap-1"><i data-lucide="reply" class="w-3 h-3"></i>站長已回信</span>
                <span class="text-emerald-700/80">${r.adminReplyAtMs ? formatDateTime(r.adminReplyAtMs) : ''}</span>
              </div>
              <p class="whitespace-pre-line break-words text-emerald-950">${escapeHtml(r.adminReply)}</p>
            </div>` : ''}
        </div>
        <div class="flex flex-wrap items-center gap-1.5 pt-1">
          <button type="button" onclick="openReplyReportModal('${safeId}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1 hover:opacity-85" style="background-color: var(--primary-soft); border-color: var(--primary); color: var(--primary);"><i data-lucide="reply" class="w-3 h-3"></i>${r.adminReply ? '編輯回信' : '回信給前台'}</button>
          ${!isSite ? `<button type="button" onclick="inspectReportTarget('${tType}', '${tId}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold theme-soft">預覽目標</button>` : ''}
          ${hasReporterMember ? `<button type="button" onclick="previewMemberActivity('${escapeAttrJs(r.reporterMemberId)}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold theme-soft">查看會員</button>` : ''}
          ${(rawType === 'work' && st === 'open') ? `
            <button type="button" onclick="markExpiredAndResolve('${safeId}', '${tId}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-200">標記失效並結案</button>` : ''}
          ${(!isSite && st === 'open') ? `
            <button type="button" onclick="deleteTargetAndResolve('${safeId}', '${tType}', '${tId}', '${tTitle}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100">刪除內容並結案</button>` : ''}
          ${st !== 'resolved' ? `<button type="button" onclick="updateReportStatus('${safeId}', 'resolved')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">標記已處理</button>` : ''}
          ${st !== 'dismissed' ? `<button type="button" onclick="updateReportStatus('${safeId}', 'dismissed')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border hover:bg-gray-50" style="border-color: var(--border-subtle);">忽略</button>` : ''}
          <button type="button" onclick="confirmDeleteReport('${safeId}')" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-red-600 hover:bg-red-50 ml-auto">刪除此紀錄</button>
        </div>
      </div>
    `;
  }).join('');
}


function openReplyReportModal(id) {
  const r = state.reportsList.find((x) => x.id === id);
  if (!r) return;
  const rawType = r.targetType || 'site';
  const typeLabel = rawType === 'site' ? '全站回報' : (rawType === 'work' ? '應援作品' : '討論文章');
  document.getElementById('rr-report-id').value = r.id;
  const metaEl = document.getElementById('rr-meta');
  if (metaEl) metaEl.textContent = `${typeLabel} · ${r.reason || '回報'} · 回報者：${r.reporterName || '匿名 UAENA'}`;
  const titleEl = document.getElementById('rr-target-title');
  if (titleEl) titleEl.textContent = r.targetTitle || r.targetId || '全站回報';
  const detEl = document.getElementById('rr-detail-preview');
  if (detEl) detEl.textContent = r.detail || '（無補充說明）';
  const ta = document.getElementById('rr-reply-text');
  const cnt = document.getElementById('rr-reply-count');
  const existing = String(r.adminReply || '');
  if (ta) ta.value = existing;
  if (cnt) cnt.textContent = `${existing.length} / 500`;
  const cb = document.getElementById('rr-mark-resolved');
  if (cb) cb.checked = true;
  document.getElementById('reply-report-modal')?.classList.remove('hidden');
  refreshIcons();
}

function closeReplyReportModal() {
  document.getElementById('reply-report-modal')?.classList.add('hidden');
}

async function submitAdminReportReply(e) {
  e.preventDefault();
  const id = document.getElementById('rr-report-id')?.value || '';
  const text = (document.getElementById('rr-reply-text')?.value || '').trim();
  const markResolved = Boolean(document.getElementById('rr-mark-resolved')?.checked);
  if (!id || !text) {
    showToast('請輸入回信內容', 'error');
    return;
  }

  const btn = document.getElementById('rr-submit-btn');
  if (btn) { btn.disabled = true; btn.textContent = '送出中...'; }

  const patch = {
    adminReply: text,
    adminReplyAtMs: Date.now(),
    adminReplyBy: state.adminEmail || '站長'
  };
  if (markResolved) patch.status = 'resolved';

  try {
    if (isPreviewMode) {
      const r = state.reportsList.find((x) => x.id === id);
      if (r) Object.assign(r, patch);
      setLS(LS_KEYS.reportsLocal, state.reportsList);
      renderAll();
    } else {
      await adminUpdateDoc('reports', id, patch);
      const r = state.reportsList.find((x) => x.id === id);
      if (r) Object.assign(r, patch);
      scheduleAdminRender();
    }
    closeReplyReportModal();
    showToast('已送出回信給回報者！', 'success');
  } catch (err) {
    console.error('Admin reply report failed:', err);
    showToast('回信失敗，請確認站長權限', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '送出回信'; }
  }
}

async function updateReportStatus(id, status) {
  try {
    if (isPreviewMode) {
      const r = state.reportsList.find((x) => x.id === id);
      if (r) r.status = status;
      setLS(LS_KEYS.reportsLocal, state.reportsList);
      renderAll();
    } else {
      await adminUpdateDoc('reports', id, { status });
      const r = state.reportsList.find((x) => x.id === id);
      if (r) r.status = status;
      scheduleAdminRender();
    }
    showToast(status === 'resolved' ? '已標記為已處理' : '已忽略此回報', 'success');
  } catch (err) {
    console.error(err);
    showToast('更新狀態失敗', 'error');
  }
}

async function markExpiredAndResolve(reportId, workId) {
  try {
    if (isPreviewMode) {
      const w = state.remoteItems.find((x) => x.id === workId);
      if (w) w.expired = true;
      const r = state.reportsList.find((x) => x.id === reportId);
      if (r) r.status = 'resolved';
      setLS(LS_KEYS.fallbackItems, state.remoteItems);
      setLS(LS_KEYS.reportsLocal, state.reportsList);
      renderAll();
    } else {
      await adminUpdateDoc('works', workId, { expired: true });
      await adminUpdateDoc('reports', reportId, { status: 'resolved' });
      const w = state.remoteItems.find((x) => x.id === workId);
      if (w) w.expired = true;
      const r = state.reportsList.find((x) => x.id === reportId);
      if (r) r.status = 'resolved';
      scheduleAdminRender();
    }
    showToast('已將作品標記為失效並結案！', 'success');
  } catch (err) {
    console.error(err);
    showToast('處理失敗，可能該作品已不存在', 'error');
  }
}

function deleteTargetAndResolve(reportId, targetType, targetId, targetTitle) {
  openConfirmModal({
    title: '刪除違規內容並結案',
    message: `確定要永久刪除「${targetTitle}」並將此檢舉標記為已處理嗎？`,
    confirmText: '刪除並結案',
    onConfirm: async () => {
      try {
        if (isPreviewMode) {
          if (targetType === 'work') {
            state.remoteItems = state.remoteItems.filter((x) => x.id !== targetId);
            allWorkComments = allWorkComments.filter((c) => c.workId !== targetId);
            setLS(LS_KEYS.fallbackItems, state.remoteItems);
            removeLocalWorkComments(targetId);
          } else {
            state.forumRemotePosts = state.forumRemotePosts.filter((x) => x.id !== targetId);
            allPostComments = allPostComments.filter((c) => c.postId !== targetId);
            setLS(LS_KEYS.forumFallbackPosts, state.forumRemotePosts);
            removeLocalPostComments(targetId);
          }
          const r = state.reportsList.find((x) => x.id === reportId);
          if (r) r.status = 'resolved';
          setLS(LS_KEYS.reportsLocal, state.reportsList);
          renderAll();
        } else {
          if (targetType === 'work') {
            await adminDeleteWorkCascade(targetId);
            state.remoteItems = state.remoteItems.filter((x) => x.id !== targetId);
            allWorkComments = allWorkComments.filter((c) => c.workId !== targetId);
          } else {
            await adminDeletePostCascade(targetId);
            state.forumRemotePosts = state.forumRemotePosts.filter((x) => x.id !== targetId);
            allPostComments = allPostComments.filter((c) => c.postId !== targetId);
          }
          await adminUpdateDoc('reports', reportId, { status: 'resolved' });
          const r = state.reportsList.find((x) => x.id === reportId);
          if (r) r.status = 'resolved';
          scheduleAdminRender();
        }
        showToast('已刪除內容並完成結案！', 'success');
      } catch (err) {
        console.error(err);
        showToast('操作失敗，請確認目標是否仍存在', 'error');
      }
    }
  });
}

function confirmDeleteReport(id) {
  openConfirmModal({
    title: '刪除回報紀錄',
    message: '確定要刪除此筆檢舉／回報紀錄嗎？',
    confirmText: '確認刪除',
    onConfirm: async () => {
      try {
        if (isPreviewMode) {
          state.reportsList = state.reportsList.filter((x) => x.id !== id);
          setLS(LS_KEYS.reportsLocal, state.reportsList);
          renderAll();
        } else {
          await adminDeleteDoc('reports', id);
          state.reportsList = state.reportsList.filter((x) => x.id !== id);
          scheduleAdminRender();
        }
        showToast('已刪除回報紀錄');
      } catch (err) {
        console.error(err);
        showToast('刪除失敗', 'error');
      }
    }
  });
}

// 9. PANEL 6：全站設定與公告
function fillSettingsForm() {
  const cfg = state.siteConfig || DEFAULT_SITE_CONFIG;
  const en = document.getElementById('cfg-ann-enabled');
  const txt = document.getElementById('cfg-ann-text');
  const venue = document.getElementById('cfg-venue');
  const venueTaipei = document.getElementById('cfg-venue-taipei');
  const paused = document.getElementById('cfg-uploads-paused');

  if (en) en.checked = Boolean(cfg.announcementEnabled);
  if (txt && document.activeElement !== txt) txt.value = String(cfg.announcement || '');
  if (venue && document.activeElement !== venue) venue.value = String(cfg.venue || '高雄國家體育場（世運主場館）');
  if (venueTaipei && document.activeElement !== venueTaipei) venueTaipei.value = String(cfg.venueTaipei || '台北場（場館資訊待公告）');
  if (paused) paused.checked = Boolean(cfg.uploadsPaused);
  updateSettingsPreview();
}

function updateSettingsPreview() {
  const en = Boolean(document.getElementById('cfg-ann-enabled')?.checked);
  const txt = (document.getElementById('cfg-ann-text')?.value || '').trim();
  const bar = document.getElementById('cfg-preview-bar');
  const textEl = document.getElementById('cfg-preview-text');
  if (textEl) textEl.textContent = txt || '（目前尚未填寫公告內容）';
  if (bar) bar.style.opacity = en ? '1' : '0.4';
}

async function saveSettingsForm(e) {
  e.preventDefault();
  const nextCfg = {
    ...state.siteConfig,
    announcementEnabled: Boolean(document.getElementById('cfg-ann-enabled')?.checked),
    announcement: (document.getElementById('cfg-ann-text')?.value || '').trim(),
    venue: (document.getElementById('cfg-venue')?.value || '').trim() || '高雄國家體育場（世運主場館）',
    venueTaipei: (document.getElementById('cfg-venue-taipei')?.value || '').trim() || '台北場（場館資訊待公告）',
    showSeedWorks: false,
    showSeedPosts: false,
    uploadsPaused: Boolean(document.getElementById('cfg-uploads-paused')?.checked)
  };

  const btn = document.getElementById('cfg-save-btn');
  if (btn) { btn.disabled = true; btn.textContent = '儲存中...'; }

  try {
    if (isPreviewMode) {
      setLS(LS_KEYS.siteConfigLocal, nextCfg);
    } else {
      await adminSaveSiteConfig(nextCfg);
      state.siteConfigExists = true;
      loadedCollections.siteConfig = true;
      collectionUpdatedAt.siteConfig = Date.now();
    }
    state.siteConfig = nextCfg;
    setLS(LS_KEYS.dismissedNotice, '');
    renderAll();
    showToast(isPreviewMode ? '已儲存本機預覽設定！' : '已同步更新全站設定至雲端！', 'success');
  } catch (err) {
    console.error(err);
    showToast('儲存設定失敗，請確認站長權限', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '儲存全站設定'; }
  }
}

// 10. 快速預覽彈窗（免跳離後台）
async function previewWork(id) {
  if (!isPreviewMode && !loadedCollections.works) {
    showToast('正在讀取應援作品...');
    await ensureCollectionsLoaded(['works'], { force: false });
  }
  const w = state.remoteItems.find((x) => x.id === id);
  if (!w) { showToast('找不到該作品，可能已被刪除'); return; }
  activePreviewMemberId = '';
  document.getElementById('preview-modal-title').textContent = '預覽應援作品';
  const img = safeUrl(w.imageUrl, EMPTY_IMAGE_PLACEHOLDER);
  const qr = safeUrl(w.qrUrl, '');
  document.getElementById('preview-modal-body').innerHTML = `
    <img src="${img}" alt="" class="w-full max-h-72 object-contain rounded-2xl bg-gray-100 border" style="border-color: var(--border-subtle);" loading="lazy" decoding="async" />
    <div class="space-y-2">
      <div class="flex flex-wrap gap-1.5 text-xs">
        <span class="px-2 py-0.5 rounded-full theme-soft font-semibold">${escapeHtml(w.category || '應援')}</span>
        <span class="px-2 py-0.5 rounded-full theme-soft">${escapeHtml(w.session || '')}</span>
        ${w.ibonCode ? `<span class="font-mono-code font-bold px-2 py-0.5 rounded-full bg-[#128050]/10 text-[#128050]">${escapeHtml(w.ibonCode)}</span>` : ''}
      </div>
      <h4 class="font-serif-tc text-lg font-bold" style="color: var(--secondary);">${escapeHtml(w.title || '未命名應援作品')}</h4>
      <p class="text-xs" style="color: var(--text-muted);">創作者：${escapeHtml(w.creator || '匿名')} ${w.handle ? `(${escapeHtml(w.handle)})` : ''}</p>
      <div class="flex flex-wrap gap-1">${(w.settings || []).map((s) => `<span class="text-[11px] px-2 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200">${escapeHtml(s)}</span>`).join('')}</div>
      ${safeHttpUrl(w.promoUrl || '') ? `<a href="${escapeHtml(safeHttpUrl(w.promoUrl))}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-xs font-bold underline" style="color: var(--primary);">宣傳文章連結：${escapeHtml(safeHttpUrl(w.promoUrl))}</a>` : ''}
      <p class="text-xs leading-relaxed whitespace-pre-line">${escapeHtml(w.notes || '')}</p>
      ${qr ? `<div class="pt-2"><div class="text-xs font-bold mb-1">QR Code 截圖：</div><img src="${qr}" class="max-h-48 border rounded-xl p-1" loading="lazy" decoding="async" /></div>` : ''}
    </div>
  `;
  document.getElementById('admin-preview-modal')?.classList.remove('hidden');
  refreshIcons();
}

function getAdminPostImages(p) {
  if (!p) return [];
  const raw = [];
  if (Array.isArray(p.imageUrls)) {
    p.imageUrls.forEach((u) => {
      const safe = safeUrl(u, '');
      if (safe && !raw.includes(safe)) raw.push(safe);
    });
  }
  const single = safeUrl(p.imageUrl, '');
  if (single && !raw.includes(single)) raw.unshift(single);
  return raw.slice(0, 5);
}

function getAdminPostImageCount(p) {
  if (!p) return 0;
  if (Number.isFinite(Number(p.imageCount)) && Number(p.imageCount) >= 0 && p.imagesSplit) {
    return Number(p.imageCount);
  }
  return getAdminPostImages(p).length;
}

function isLegacyInlineImagePost(p) {
  if (!p || p.imagesSplit) return false;
  const s = typeof p.imageUrl === 'string' && p.imageUrl.startsWith('data:image/') && p.imageUrl.length > 20000;
  const arr = Array.isArray(p.imageUrls) && p.imageUrls.some((u) => typeof u === 'string' && u.startsWith('data:image/') && u.length > 20000);
  return s || arr;
}

let migratingPostImages = false;
async function migrateLegacyPostImages() {
  if (isPreviewMode || migratingPostImages) return;
  const targets = state.forumRemotePosts.filter(isLegacyInlineImagePost);
  if (!targets.length) {
    showToast('目前沒有需要搬移的舊文章', 'success');
    return;
  }
  migratingPostImages = true;
  const btn = document.getElementById('migrate-post-images-btn');
  if (btn) { btn.disabled = true; btn.textContent = '搬移中...'; }

  let ok = 0;
  let fail = 0;
  try {
    for (let i = 0; i < targets.length; i += 1) {
      const p = targets[i];
      const imgs = getAdminPostImages(p);
      if (!imgs.length) continue;
      if (btn) btn.textContent = `搬移中 (${i + 1}/${targets.length})...`;
      try {
        const thumbUrl = await compressDataUrl(imgs[0], 180, 0.55, 14000);
        const imagesUpdatedAtMs = Date.now();
        // 先寫 post_images，成功後才瘦身 posts（零資料遺失）
        await savePostImagesDoc(p.id, imgs, {
          memberId: p.memberId || '',
          imagesUpdatedAtMs,
          isUpdate: false
        });
        const patch = {
          imageUrl: '',
          imageUrls: [],
          thumbUrl,
          imageCount: imgs.length,
          imagesSplit: true,
          imagesUpdatedAtMs
        };
        await adminUpdateDoc('posts', p.id, patch);
        const idx = state.forumRemotePosts.findIndex((x) => x.id === p.id);
        if (idx >= 0) state.forumRemotePosts[idx] = { ...state.forumRemotePosts[idx], ...patch };
        ok += 1;
      } catch (err) {
        console.error('[MigratePostImages] failed:', p.id, err);
        fail += 1;
      }
    }
    renderPostsPanel();
    if (fail === 0) {
      showToast(`已完成 ${ok} 篇舊文章附圖搬移瘦身！`, 'success');
    } else {
      showToast(`完成 ${ok} 篇、失敗 ${fail} 篇（請確認已發布最新 firestore.rules）`, 'error');
    }
  } finally {
    migratingPostImages = false;
    if (btn) { btn.disabled = false; btn.textContent = '一鍵搬移瘦身'; }
  }
}

async function previewPost(id) {
  if (!isPreviewMode && !loadedCollections.posts) {
    showToast('正在讀取討論文章...');
    await ensureCollectionsLoaded(['posts'], { force: false });
  }
  const p = state.forumRemotePosts.find((x) => x.id === id);
  if (!p) { showToast('找不到該文章，可能已被刪除'); return; }
  activePreviewMemberId = '';
  document.getElementById('preview-modal-title').textContent = '預覽討論文章';
  let imgs = getAdminPostImages(p);
  if (p.imagesSplit && getAdminPostImageCount(p) > 0 && !imgs.length) {
    if (isPreviewMode) {
      const map = getLS(LS_KEYS.forumFallbackPostImages, {});
      imgs = Array.isArray(map[id]) ? map[id].map((u) => safeUrl(u, '')).filter(Boolean).slice(0, 5) : [];
    } else {
      showToast('正在載入文章高清附圖...');
      try {
        const fetched = await fetchPostImagesOnce(id, { expectedUpdatedAtMs: Number(p.imagesUpdatedAtMs || 0), force: false });
        imgs = fetched.map((u) => safeUrl(u, '')).filter(Boolean).slice(0, 5);
      } catch (err) {
        console.warn('admin previewPost image fetch failed:', err);
      }
    }
  }
  const imgsHtml = imgs.length === 1
    ? `<img src="${imgs[0]}" alt="文章附圖" class="w-full max-h-80 object-contain rounded-2xl border bg-gray-50" style="border-color: var(--border-subtle);" loading="lazy" decoding="async" />`
    : (imgs.length > 1
      ? `<div class="space-y-1.5">
           <div class="text-[11px] font-semibold" style="color: var(--text-muted);">附圖（共 ${imgs.length} 張）</div>
           <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
             ${imgs.map((u, i) => `<div class="relative rounded-xl overflow-hidden border bg-gray-50" style="border-color: var(--border-subtle);"><img src="${u}" alt="附圖 ${i + 1}" class="w-full h-40 object-cover" loading="lazy" decoding="async" /><span class="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-bold">${i + 1}</span></div>`).join('')}
           </div>
         </div>`
      : '');
  document.getElementById('preview-modal-body').innerHTML = `
    <div class="space-y-3">
      <div class="flex flex-wrap items-center gap-1.5 text-xs">
        <span class="px-2 py-0.5 rounded-full theme-soft font-semibold">${escapeHtml(normalizeBoardName(p.board))}</span>
        <span style="color: var(--text-muted);">${escapeHtml(p.authorName || '匿名 UAENA')} · ${formatDateTime(p.createdAtMs)}</span>
      </div>
      <h4 class="font-serif-tc text-xl font-bold" style="color: var(--secondary);">${escapeHtml(p.title)}</h4>
      <p class="text-sm leading-relaxed whitespace-pre-line">${escapeHtml(p.content)}</p>
      ${imgsHtml}
      ${(p.tags || []).length ? `<div class="flex flex-wrap gap-1.5">${p.tags.map((t) => `<span class="px-2 py-0.5 rounded-full text-xs font-semibold" style="background-color: var(--primary-soft); color: var(--primary);">#${escapeHtml(t)}</span>`).join('')}</div>` : ''}
    </div>
  `;
  document.getElementById('admin-preview-modal')?.classList.remove('hidden');
  refreshIcons();
}

function closePreviewModal() {
  activePreviewMemberId = '';
  document.getElementById('admin-preview-modal')?.classList.add('hidden');
}

function inspectReportTarget(targetType, targetId) {
  if (targetType === 'site') return;
  if (targetType === 'work') previewWork(targetId);
  else previewPost(targetId);
}


const PROTECTED_QUICK_LINKS = {
  github: {
    label: 'GitHub（iu-2027-kh）',
    url: 'https://github.com/vgogoplay/iu-2027-kh'
  },
  firebase: {
    label: 'Fire（Firebase 規則）',
    url: 'https://console.firebase.google.com/project/iu-2027-kh-ibon/firestore/databases/-default-/security/rules'
  }
};
const PROTECTED_LINK_SALT = 'iu-ql:';
const PROTECTED_LINK_HASH = '9f3ffb605e5dd26b7d14f5a6f9671891140c006955bdcde3d07caa87676dd87c';
let pendingProtectedLinkKey = '';

function openProtectedLinkModal(key) {
  const target = PROTECTED_QUICK_LINKS[key];
  if (!target) return;
  pendingProtectedLinkKey = key;
  const labelEl = document.getElementById('plm-target-label');
  const input = document.getElementById('plm-password-input');
  const errEl = document.getElementById('plm-error');
  if (labelEl) labelEl.textContent = `目標：${target.label}`;
  if (input) input.value = '';
  if (errEl) { errEl.textContent = ''; errEl.classList.add('hidden'); }
  document.getElementById('protected-link-modal')?.classList.remove('hidden');
  refreshIcons();
  setTimeout(() => input?.focus(), 50);
}

function closeProtectedLinkModal() {
  pendingProtectedLinkKey = '';
  const input = document.getElementById('plm-password-input');
  const errEl = document.getElementById('plm-error');
  if (input) input.value = '';
  if (errEl) { errEl.textContent = ''; errEl.classList.add('hidden'); }
  document.getElementById('protected-link-modal')?.classList.add('hidden');
}

function submitProtectedLink(e) {
  e.preventDefault();
  const target = PROTECTED_QUICK_LINKS[pendingProtectedLinkKey];
  if (!target) {
    closeProtectedLinkModal();
    return;
  }
  const input = document.getElementById('plm-password-input');
  const errEl = document.getElementById('plm-error');
  const rawPwd = input ? input.value : '';
  if (sha256Hex(PROTECTED_LINK_SALT + rawPwd) !== PROTECTED_LINK_HASH) {
    if (errEl) {
      errEl.textContent = '密碼錯誤，請重新輸入';
      errEl.classList.remove('hidden');
    }
    if (input) {
      input.value = '';
      input.focus();
    }
    return;
  }
  const targetUrl = safeHttpUrl(target.url);
  if (!targetUrl) {
    showToast('連結網址無效', 'error');
    closeProtectedLinkModal();
    return;
  }
  closeProtectedLinkModal();
  window.open(targetUrl, '_blank', 'noopener,noreferrer');
  showToast(`已開啟 ${target.label}`, 'success');
}

// 11. 匯出 8 集合 JSON 備份（含 post_images 附圖集合）
async function exportFullBackup() {
  try {
    showToast('正在產生 8 集合 JSON 備份檔...');
    const collections = isPreviewMode
      ? {
          works: state.remoteItems,
          work_comments: allWorkComments,
          posts: state.forumRemotePosts,
          post_images: Object.entries(getLS(LS_KEYS.forumFallbackPostImages, {})).map(([id, urls]) => ({ id, imageUrls: urls })),
          post_comments: allPostComments,
          reports: state.reportsList,
          site_config: [{ id: 'public', ...state.siteConfig }],
          members: allMembers
        }
      : await fetchAllForBackup();

    const payload = {
      exportedAt: new Date().toISOString(),
      mode: isPreviewMode ? 'local-preview' : 'firebase-cloud',
      project: window.IU_FIREBASE_CONFIG?.projectId || 'local',
      collections
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `iu-2027tw-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('已下載完整 JSON 備份！', 'success');
  } catch (err) {
    console.error(err);
    showToast('匯出備份失敗，請確認站長權限', 'error');
  }
}

// 綁定全域事件（供 HTML inline handler 呼叫）
window.handleGateLogin = handleGateLogin;
window.copyWrongUid = copyWrongUid;
window.enterLocalPreview = enterLocalPreview;
window.confirmResetLocalData = confirmResetLocalData;
window.signOutOrExitPreview = signOutOrExitPreview;
window.refreshAllData = refreshAllData;
window.loadMemberStatsData = loadMemberStatsData;
window.loadAllCollectionsExplicit = loadAllCollectionsExplicit;
window.switchAdminPanel = switchAdminPanel;
window.initDefaultSiteConfig = initDefaultSiteConfig;
window.renderWorksPanel = renderWorksPanel;
window.debouncedRenderWorksPanel = debounce(() => { adminVisibleLimits.works = ADMIN_PAGE_SIZE; renderWorksPanel(); }, 180);
window.openEditWorkModal = openEditWorkModal;
window.closeEditWorkModal = closeEditWorkModal;
window.toggleAdminEditCategoryFields = toggleAdminEditCategoryFields;
window.toggleEditWorkShareMode = toggleEditWorkShareMode;
window.submitEditWork = submitEditWork;
window.toggleWorkPin = toggleWorkPin;
window.toggleWorkExpired = toggleWorkExpired;
window.confirmDeleteWorkAdmin = confirmDeleteWorkAdmin;
window.renderPostsPanel = renderPostsPanel;
window.debouncedRenderPostsPanel = debounce(() => { adminVisibleLimits.posts = ADMIN_PAGE_SIZE; renderPostsPanel(); }, 180);
window.openEditPostModal = openEditPostModal;
window.closeEditPostModal = closeEditPostModal;
window.submitEditPost = submitEditPost;
window.togglePostPin = togglePostPin;
window.confirmDeletePostAdmin = confirmDeletePostAdmin;
window.setCommentsSource = setCommentsSource;
window.renderCommentsPanel = renderCommentsPanel;
window.debouncedRenderCommentsPanel = debounce(() => { adminVisibleLimits.comments = ADMIN_PAGE_SIZE; renderCommentsPanel(); }, 180);
window.confirmDeleteComment = confirmDeleteComment;
window.renderMembersPanel = renderMembersPanel;
window.debouncedRenderMembersPanel = debounce(() => { membersCurrentPage = 1; renderMembersPanel(); }, 180);
window.goToMembersPage = goToMembersPage;
window.loadMoreAdminPanel = loadMoreAdminPanel;
window.copyMemberId = copyMemberId;
window.copyMemberBackupCode = copyMemberBackupCode;
window.previewMemberActivity = previewMemberActivity;
window.openEditMemberModal = openEditMemberModal;
window.closeEditMemberModal = closeEditMemberModal;
window.submitEditMemberName = submitEditMemberName;
window.confirmResetMemberCode = confirmResetMemberCode;
window.closeResetCodeModal = closeResetCodeModal;
window.copyResetMemberCode = copyResetMemberCode;
window.downloadResetMemberCodeTxt = downloadResetMemberCodeTxt;
window.confirmDeleteMember = confirmDeleteMember;
window.renderReportsPanel = renderReportsPanel;
window.openReplyReportModal = openReplyReportModal;
window.closeReplyReportModal = closeReplyReportModal;
window.submitAdminReportReply = submitAdminReportReply;
window.updateReportStatus = updateReportStatus;
window.markExpiredAndResolve = markExpiredAndResolve;
window.deleteTargetAndResolve = deleteTargetAndResolve;
window.confirmDeleteReport = confirmDeleteReport;
window.updateSettingsPreview = updateSettingsPreview;
window.saveSettingsForm = saveSettingsForm;
window.previewWork = previewWork;
window.previewPost = previewPost;
window.migrateLegacyPostImages = migrateLegacyPostImages;
window.closePreviewModal = closePreviewModal;
window.inspectReportTarget = inspectReportTarget;
window.openProtectedLinkModal = openProtectedLinkModal;
window.closeProtectedLinkModal = closeProtectedLinkModal;
window.submitProtectedLink = submitProtectedLink;
window.exportFullBackup = exportFullBackup;
window.closeConfirmModal = closeConfirmModal;
window.runConfirmAction = runConfirmAction;

// ESC 鍵關閉彈窗
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const vis = (id) => {
    const el = document.getElementById(id);
    return el && !el.classList.contains('hidden');
  };
  if (vis('confirm-action-modal')) closeConfirmModal();
  else if (vis('reset-member-code-modal')) closeResetCodeModal();
  else if (vis('edit-member-modal')) closeEditMemberModal();
  else if (vis('edit-work-modal')) closeEditWorkModal();
  else if (vis('edit-post-modal')) closeEditPostModal();
  else if (vis('protected-link-modal')) closeProtectedLinkModal();
  else if (vis('reply-report-modal')) closeReplyReportModal();
  else if (vis('admin-preview-modal')) closePreviewModal();
});

// 啟動
applyDefaultTheme();
bindFrontendLinks();
refreshIcons();

if (IS_LOCAL_MODE) {
  document.getElementById('local-test-banner')?.classList.remove('hidden');
  document.getElementById('local-gate-action')?.classList.remove('hidden');
  document.title = `[本地測試] ${document.title}`;
  window.addEventListener('storage', () => {
    if (isPreviewMode) {
      loadLocalPreviewData();
      fillSettingsForm();
      renderAll();
    }
  });
}

initFirebase({
  isAdminPage: true,
  onAuthUpdate: async () => {
    if (IS_LOCAL_MODE) {
      if (getLS(LS_KEYS.localAdminSession, false)) {
        isPreviewMode = true;
        state.isAdmin = true;
        state.adminEmail = 'local-admin@test';
        loadLocalPreviewData();
        updateModeBadge('preview', '🧪 本地測試模式');
        showDashboardView();
      } else {
        updateModeBadge('preview', '🧪 本地測試模式');
        showGateView();
      }
      return;
    }
    if (state.isAdmin) {
      isPreviewMode = false;
      resetAdminLoadedState(true);
      currentPanel = 'standby';
      updateModeBadge('cloud', '雲端按需模式（0 監聽）');
      showDashboardView();
    } else {
      updateModeBadge('idle', '待登入驗證');
      showGateView();
    }
  },
  onFallback: () => {
    updateModeBadge('preview', IS_LOCAL_MODE ? '🧪 本地測試模式' : '尚未連上 Firebase');
    showGateView();
  }
});

  _mods.adminPage = { handleGateLogin, copyWrongUid, enterLocalPreview, confirmResetLocalData, signOutOrExitPreview, refreshAllData, loadMemberStatsData, loadAllCollectionsExplicit, switchAdminPanel, initDefaultSiteConfig, renderWorksPanel, openEditWorkModal, closeEditWorkModal, toggleAdminEditCategoryFields, toggleEditWorkShareMode, submitEditWork, toggleWorkPin, toggleWorkExpired, confirmDeleteWorkAdmin, renderPostsPanel, openEditPostModal, closeEditPostModal, submitEditPost, togglePostPin, confirmDeletePostAdmin, setCommentsSource, renderCommentsPanel, confirmDeleteComment, renderMembersPanel, goToMembersPage, copyMemberId, copyMemberBackupCode, previewMemberActivity, openEditMemberModal, closeEditMemberModal, submitEditMemberName, confirmResetMemberCode, closeResetCodeModal, copyResetMemberCode, downloadResetMemberCodeTxt, confirmDeleteMember, renderReportsPanel, openReplyReportModal, closeReplyReportModal, submitAdminReportReply, updateReportStatus, markExpiredAndResolve, deleteTargetAndResolve, confirmDeleteReport, updateSettingsPreview, saveSettingsForm, previewWork, previewPost, migrateLegacyPostImages, closePreviewModal, inspectReportTarget, openProtectedLinkModal, closeProtectedLinkModal, submitProtectedLink, exportFullBackup };
})();
