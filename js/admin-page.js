// =========================================================================
// 獨立站長管理後台控制器（admin.html 專用）
// 支援：雲端正式管理 + 本機預覽模式 + 連線診斷 + 作品/文章線上編輯 + 單則留言審核刪除
//       + 檢舉佇列一鍵處置 + 公告與示範資料開關 + 6 集合 JSON 備份匯出
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const { DEFAULT_SITE_CONFIG, EMPTY_IMAGE_PLACEHOLDER } = _mods.seedData;
  const { state, LS_KEYS, SITE_OPTIONS, IS_LOCAL_MODE, getLS, setLS, escapeHtml, escapeAttrJs, safeUrl, safeHttpUrl, copyText, refreshIcons, formatDateTime, isExpiredItem, getPostCommentCount, validateNickname, checkNicknameInput, showToast, openConfirmModal, closeConfirmModal, runConfirmAction, clearAllLocalTestData, removeLocalWorkComments, removeLocalPostComments } = _mods.state;
  const { initFirebase, isValidFirebaseConfig, checkSiteConfigExists, listenWorks, listenPosts, listenSiteConfig, listenAllWorkComments, listenAllPostComments, listenMembers, listenReports, adminResetMemberCodeCloud, adminDeleteMember, adminLoginWithEmail, adminLogoutToAnon, adminUpdateDoc, adminDeleteWorkCascade, adminDeletePostCascade, adminDeleteSingleWorkComment, adminDeleteSinglePostComment, adminDeleteDoc, adminSaveSiteConfig, fetchAllForBackup } = _mods.firebase;

const PANEL_META = {
  overview: { title: '總覽與系統診斷', subtitle: '掌握全站數據、檢查 Firebase 權限與初始化公告' },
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
let currentPanel = 'overview';
let commentsSource = 'work';
let allWorkComments = [];
let allPostComments = [];
let allMembers = [];
let membersLoadError = '';
let lastResetCode = '';
let lastResetName = '';
let lastWrongUid = '';
let unsubs = [];

// 純 JS SHA-256（供站長協助會員重設固定備用碼使用，相容 file://）
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const HASH_PREFIX = 'iu2027:';
const SHA_K = [
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
];
const SHA_H0 = [
  0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19
];

function rotr(x, n) {
  return (x >>> n) | (x << (32 - n));
}

function utf8Bytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i += 1) {
    let c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return out;
}

function sha256Hex(str) {
  const bytes = utf8Bytes(str);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  bytes.push((hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff);
  bytes.push((lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff);
  const h = SHA_H0.slice();
  const w = new Array(64);
  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i += 1) {
      const j = off + i * 4;
      w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i += 1) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ ((~e) & g)) >>> 0;
      const temp1 = (hh + S1 + ch + SHA_K[i] + w[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  return h.map((v) => v.toString(16).padStart(8, '0')).join('');
}

const LEGACY_BOARD_MAP = { '世運交通住宿': '高雄交通住宿' };
function normalizeBoardName(board) {
  return LEGACY_BOARD_MAP[board] || board || '應援物討論';
}

function generateOneCode() {
  const arr = new Uint8Array(5);
  if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
    window.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < 5; i += 1) arr[i] = Math.floor(Math.random() * 256);
  }
  let s = '';
  for (let i = 0; i < 5; i += 1) s += CODE_ALPHABET[arr[i] % CODE_ALPHABET.length];
  return s;
}

function hashBackupCode(raw) {
  return sha256Hex(HASH_PREFIX + String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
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

function clearListeners() {
  unsubs.forEach((fn) => {
    try { if (typeof fn === 'function') fn(); } catch {}
  });
  unsubs = [];
}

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
    updateModeBadge('cloud', '雲端正式模式');
    await attachCloudListeners();
    showDashboardView();
    showToast('已安全登入雲端站長後台！', 'success');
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
  showToast('已複製 UID，請貼到 firestore.rules 第 16 行並 Publish', 'success');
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
}

function enterLocalPreview() {
  clearListeners();
  isPreviewMode = true;
  state.isAdmin = true;
  state.adminEmail = 'local-admin@test';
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

async function attachCloudListeners() {
  clearListeners();
  await checkSiteConfigExists();

  unsubs.push(listenSiteConfig((cfg) => {
    state.siteConfig = { ...DEFAULT_SITE_CONFIG, ...cfg };
    fillSettingsForm();
    renderAll();
  }));
  unsubs.push(listenWorks((items) => {
    state.remoteItems = items;
    renderAll();
  }));
  unsubs.push(listenPosts((items) => {
    state.forumRemotePosts = items;
    renderAll();
  }));
  unsubs.push(listenAllWorkComments((items) => {
    allWorkComments = items;
    renderAll();
  }));
  unsubs.push(listenAllPostComments((items) => {
    allPostComments = items;
    renderAll();
  }));
  unsubs.push(listenMembers((items) => {
    allMembers = items;
    state.membersList = items;
    membersLoadError = '';
    renderAll();
  }, (err) => {
    membersLoadError = err?.code === 'permission-denied'
      ? '讀取 members 集合被拒絕，請確認已在 Firebase Console 發布最新版 firestore.rules。'
      : (err?.message || '會員資料讀取失敗');
    renderAll();
  }));
  unsubs.push(listenReports((items) => {
    state.reportsList = items;
    renderAll();
  }));
}

async function signOutOrExitPreview() {
  clearListeners();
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
    state.reportsList = [];
    allWorkComments = [];
    allPostComments = [];
    allMembers = [];
    state.membersList = [];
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
    renderAll();
    showToast('已重新載入本機預覽資料', 'success');
    return;
  }
  if (state.firebaseReady && state.isAdmin) {
    await attachCloudListeners();
    showToast('已重新連線並同步最新雲端資料', 'success');
  }
}

// 3. 面板切換與總計徽章
function switchAdminPanel(panel) {
  currentPanel = PANEL_META[panel] ? panel : 'overview';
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
  if (t) t.textContent = PANEL_META[currentPanel].title;
  if (s && currentPanel !== 'overview') {
    s.textContent = PANEL_META[currentPanel].subtitle;
  } else if (s) {
    s.innerHTML = `登入帳號：<span id="dashboard-admin-email" class="font-mono-code font-semibold">${escapeHtml(isPreviewMode ? '本地測試站長（純本地儲存・不連雲端）' : `${state.adminEmail || '站長'} (${state.currentUser?.uid || ''})`)}</span>`;
  }
  renderAll();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function updateNavCounters() {
  const wc = document.getElementById('nav-works-count');
  const pc = document.getElementById('nav-posts-count');
  const cc = document.getElementById('nav-comments-count');
  const mc = document.getElementById('nav-members-count');
  if (wc) wc.textContent = String(state.remoteItems.length);
  if (pc) pc.textContent = String(state.forumRemotePosts.length);
  if (cc) cc.textContent = String(allWorkComments.length + allPostComments.length);
  if (mc) mc.textContent = String(allMembers.length);

  const openReports = state.reportsList.filter((r) => (r.status || 'open') === 'open').length;
  document.querySelectorAll('.nav-reports-badge').forEach((badge) => {
    badge.textContent = String(openReports);
    badge.classList.toggle('hidden', openReports === 0);
  });
}

function renderAll() {
  updateNavCounters();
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
        : (state.siteConfigExists === true ? '文件已建立，公告與緊急開關正常同步' : '尚未在 Firestore 建立此文件（可點下方按鈕一鍵建立）')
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

  wrap.innerHTML = list.map((w) => {
    const safeId = escapeAttrJs(w.id);
    const thumb = safeUrl(w.imageUrl, EMPTY_IMAGE_PLACEHOLDER);
    const exp = Boolean(w.expired || w.isExpired);
    const autoExp = isExpiredItem(w);
    return `
      <div class="p-3.5 rounded-2xl border bg-white flex flex-col md:flex-row md:items-center justify-between gap-3" style="border-color: var(--border-subtle);">
        <div class="flex items-start gap-3 min-w-0">
          <img src="${thumb}" alt="" class="w-16 h-12 rounded-xl object-cover shrink-0 bg-gray-100 border" style="border-color: var(--border-subtle);" loading="lazy" />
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
              <span>讚 ${w.likes || 0} · 複製 ${w.copies || 0} · 留言 ${allWorkComments.filter((c) => c.workId === w.id).length || Number(w.commentsCount ?? w.commentCount ?? 0)} · 回報 ${w.reports || 0}</span>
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
  }).join('');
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

  wrap.innerHTML = list.map((p) => {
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
            <span>讚 ${p.likes || 0} · 留言 ${allPostComments.filter((c) => c.postId === p.id).length || getPostCommentCount(p)} · 檢舉 ${p.reports || 0}</span>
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
  }).join('');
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
  renderCommentsPanel();
}

function renderCommentsPanel() {
  const wrap = document.getElementById('comments-list-wrap');
  if (!wrap) return;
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

    wrap.innerHTML = list.map((c) => {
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
    }).join('');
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

    wrap.innerHTML = list.map((c) => {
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
    }).join('');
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
          if (type === 'work') await adminDeleteSingleWorkComment(commentId, parentId);
          else await adminDeleteSinglePostComment(commentId, parentId);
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

  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const recentCount = allMembers.filter((m) => (m.createdAtMs || 0) >= sevenDaysAgo).length;
  const withWorks = allMembers.filter((m) => state.remoteItems.some((w) => w.memberId === m.id)).length;
  const withPosts = allMembers.filter((m) => state.forumRemotePosts.some((p) => p.memberId === m.id)).length;

  if (strip) {
    strip.innerHTML = `
      <div class="rounded-2xl p-4 theme-soft">
        <div class="text-[11px] font-semibold" style="color: var(--text-muted);">註冊會員總數</div>
        <div class="font-mono-code text-2xl font-extrabold mt-0.5" style="color: var(--secondary);">${allMembers.length}</div>
      </div>
      <div class="rounded-2xl p-4 theme-soft">
        <div class="text-[11px] font-semibold" style="color: var(--text-muted);">有投稿作品會員</div>
        <div class="font-mono-code text-2xl font-extrabold mt-0.5" style="color: var(--primary);">${withWorks}</div>
      </div>
      <div class="rounded-2xl p-4 theme-soft">
        <div class="text-[11px] font-semibold" style="color: var(--text-muted);">有發表文章會員</div>
        <div class="font-mono-code text-2xl font-extrabold mt-0.5" style="color: var(--ibon-green);">${withPosts}</div>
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

  const list = allMembers
    .map((m) => ({ member: m, act: getMemberActivity(m) }))
    .filter(({ member: m }) => {
      if (!q) return true;
      return [m.name, m.id, m.authUid].join(' ').toLowerCase().includes(q);
    });

  list.sort((a, b) => {
    if (sortMode === 'updated') return (b.member.updatedAtMs || 0) - (a.member.updatedAtMs || 0);
    if (sortMode === 'active') return b.act.totalContent - a.act.totalContent;
    if (sortMode === 'name') return String(a.member.name || '').localeCompare(String(b.member.name || ''), 'zh-Hant-TW');
    return (b.member.createdAtMs || 0) - (a.member.createdAtMs || 0);
  });

  if (!list.length) {
    wrap.innerHTML = `<p class="text-xs py-10 text-center" style="color: var(--text-muted);">目前沒有符合條件的註冊會員。</p>`;
    return;
  }

  wrap.innerHTML = list.map(({ member: m, act }) => {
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
              <span>作品 <strong>${act.works.length}</strong></span>
              <span>文章 <strong>${act.posts.length}</strong></span>
              <span>返圖留言 <strong>${act.wComments.length}</strong></span>
              <span>討論留言 <strong>${act.pComments.length}</strong></span>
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
  }).join('');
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

function previewMemberActivity(id) {
  const m = allMembers.find((x) => x.id === id);
  if (!m) { showToast('找不到此會員'); return; }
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
          <span class="truncate font-semibold">${escapeHtml(w.title || '未命名應援作品')}</span>
          <button type="button" onclick="previewWork('${escapeAttrJs(w.id)}')" class="shrink-0 px-2.5 py-1 rounded-lg theme-soft font-semibold">預覽</button>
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
    const hasReporterMember = Boolean(r.reporterMemberId && allMembers.some((m) => m.id === r.reporterMemberId));
    return `
      <div class="p-4 rounded-2xl border bg-white space-y-3" style="border-color: var(--border-subtle);">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <span class="px-2 py-0.5 rounded-full font-bold ${pillClass}">${pillText}</span>
            <span class="px-2 py-0.5 rounded-full font-semibold ${isSite ? '' : 'theme-soft'}" style="${typeStyle}">${typeLabel}</span>
            <span class="font-bold text-amber-800">${escapeHtml(r.reason)}</span>
          </div>
          <span class="text-[11px]" style="color: var(--text-muted);">${formatDateTime(r.createdAtMs)}</span>
        </div>
        <div class="space-y-1.5">
          <div class="text-sm font-bold" style="color: var(--secondary);">${escapeHtml(r.targetTitle || r.targetId)}</div>
          ${(r.reporterName || r.reporterMemberId) ? `<div class="text-[11px]" style="color: var(--text-muted);">回報者：<strong>${escapeHtml(r.reporterName || '會員')}</strong>${r.reporterMemberId ? `（<span class="font-mono-code">${escapeHtml(r.reporterMemberId)}</span>）` : ''}</div>` : ''}
          ${r.detail ? `<p class="text-xs rounded-xl p-2.5 theme-soft whitespace-pre-line break-words">${escapeHtml(r.detail)}</p>` : ''}
        </div>
        <div class="flex flex-wrap items-center gap-1.5 pt-1">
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

async function updateReportStatus(id, status) {
  try {
    if (isPreviewMode) {
      const r = state.reportsList.find((x) => x.id === id);
      if (r) r.status = status;
      setLS(LS_KEYS.reportsLocal, state.reportsList);
      renderAll();
    } else {
      await adminUpdateDoc('reports', id, { status });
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
          if (targetType === 'work') await adminDeleteWorkCascade(targetId);
          else await adminDeletePostCascade(targetId);
          await adminUpdateDoc('reports', reportId, { status: 'resolved' });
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
function previewWork(id) {
  const w = state.remoteItems.find((x) => x.id === id);
  if (!w) { showToast('找不到該作品，可能已被刪除'); return; }
  document.getElementById('preview-modal-title').textContent = '預覽應援作品';
  const img = safeUrl(w.imageUrl, EMPTY_IMAGE_PLACEHOLDER);
  const qr = safeUrl(w.qrUrl, '');
  document.getElementById('preview-modal-body').innerHTML = `
    <img src="${img}" alt="" class="w-full max-h-72 object-contain rounded-2xl bg-gray-100 border" style="border-color: var(--border-subtle);" />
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
      ${qr ? `<div class="pt-2"><div class="text-xs font-bold mb-1">QR Code 截圖：</div><img src="${qr}" class="max-h-48 border rounded-xl p-1" /></div>` : ''}
    </div>
  `;
  document.getElementById('admin-preview-modal')?.classList.remove('hidden');
  refreshIcons();
}

function previewPost(id) {
  const p = state.forumRemotePosts.find((x) => x.id === id);
  if (!p) { showToast('找不到該文章，可能已被刪除'); return; }
  document.getElementById('preview-modal-title').textContent = '預覽討論文章';
  const img = safeUrl(p.imageUrl, '');
  document.getElementById('preview-modal-body').innerHTML = `
    <div class="space-y-3">
      <div class="flex flex-wrap items-center gap-1.5 text-xs">
        <span class="px-2 py-0.5 rounded-full theme-soft font-semibold">${escapeHtml(normalizeBoardName(p.board))}</span>
        <span style="color: var(--text-muted);">${escapeHtml(p.authorName || '匿名 UAENA')} · ${formatDateTime(p.createdAtMs)}</span>
      </div>
      <h4 class="font-serif-tc text-xl font-bold" style="color: var(--secondary);">${escapeHtml(p.title)}</h4>
      <p class="text-sm leading-relaxed whitespace-pre-line">${escapeHtml(p.content)}</p>
      ${img ? `<img src="${img}" class="w-full max-h-72 object-contain rounded-2xl border bg-gray-50" style="border-color: var(--border-subtle);" />` : ''}
      ${(p.tags || []).length ? `<div class="flex flex-wrap gap-1.5">${p.tags.map((t) => `<span class="px-2 py-0.5 rounded-full text-xs font-semibold" style="background-color: var(--primary-soft); color: var(--primary);">#${escapeHtml(t)}</span>`).join('')}</div>` : ''}
    </div>
  `;
  document.getElementById('admin-preview-modal')?.classList.remove('hidden');
  refreshIcons();
}

function closePreviewModal() {
  document.getElementById('admin-preview-modal')?.classList.add('hidden');
}

function inspectReportTarget(targetType, targetId) {
  if (targetType === 'site') return;
  if (targetType === 'work') previewWork(targetId);
  else previewPost(targetId);
}

// 11. 匯出 7 集合 JSON 備份
async function exportFullBackup() {
  try {
    showToast('正在產生 7 集合 JSON 備份檔...');
    const collections = isPreviewMode
      ? {
          works: state.remoteItems,
          work_comments: allWorkComments,
          posts: state.forumRemotePosts,
          post_comments: allPostComments,
          reports: state.reportsList,
          site_config: [state.siteConfig],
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
window.switchAdminPanel = switchAdminPanel;
window.initDefaultSiteConfig = initDefaultSiteConfig;
window.renderWorksPanel = renderWorksPanel;
window.openEditWorkModal = openEditWorkModal;
window.closeEditWorkModal = closeEditWorkModal;
window.toggleAdminEditCategoryFields = toggleAdminEditCategoryFields;
window.toggleEditWorkShareMode = toggleEditWorkShareMode;
window.submitEditWork = submitEditWork;
window.toggleWorkPin = toggleWorkPin;
window.toggleWorkExpired = toggleWorkExpired;
window.confirmDeleteWorkAdmin = confirmDeleteWorkAdmin;
window.renderPostsPanel = renderPostsPanel;
window.openEditPostModal = openEditPostModal;
window.closeEditPostModal = closeEditPostModal;
window.submitEditPost = submitEditPost;
window.togglePostPin = togglePostPin;
window.confirmDeletePostAdmin = confirmDeletePostAdmin;
window.setCommentsSource = setCommentsSource;
window.renderCommentsPanel = renderCommentsPanel;
window.confirmDeleteComment = confirmDeleteComment;
window.renderMembersPanel = renderMembersPanel;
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
window.updateReportStatus = updateReportStatus;
window.markExpiredAndResolve = markExpiredAndResolve;
window.deleteTargetAndResolve = deleteTargetAndResolve;
window.confirmDeleteReport = confirmDeleteReport;
window.updateSettingsPreview = updateSettingsPreview;
window.saveSettingsForm = saveSettingsForm;
window.previewWork = previewWork;
window.previewPost = previewPost;
window.closePreviewModal = closePreviewModal;
window.inspectReportTarget = inspectReportTarget;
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
  onSiteConfig: () => {},
  onWorks: () => {},
  onPosts: () => {},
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
      updateModeBadge('cloud', '雲端正式模式');
      await attachCloudListeners();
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

  _mods.adminPage = { handleGateLogin, copyWrongUid, enterLocalPreview, confirmResetLocalData, signOutOrExitPreview, refreshAllData, switchAdminPanel, initDefaultSiteConfig, renderWorksPanel, openEditWorkModal, closeEditWorkModal, toggleAdminEditCategoryFields, toggleEditWorkShareMode, submitEditWork, toggleWorkPin, toggleWorkExpired, confirmDeleteWorkAdmin, renderPostsPanel, openEditPostModal, closeEditPostModal, submitEditPost, togglePostPin, confirmDeletePostAdmin, setCommentsSource, renderCommentsPanel, confirmDeleteComment, renderMembersPanel, copyMemberId, copyMemberBackupCode, previewMemberActivity, openEditMemberModal, closeEditMemberModal, submitEditMemberName, confirmResetMemberCode, closeResetCodeModal, copyResetMemberCode, downloadResetMemberCodeTxt, confirmDeleteMember, renderReportsPanel, updateReportStatus, markExpiredAndResolve, deleteTargetAndResolve, confirmDeleteReport, updateSettingsPreview, saveSettingsForm, previewWork, previewPost, closePreviewModal, inspectReportTarget, exportFullBackup };
})();
