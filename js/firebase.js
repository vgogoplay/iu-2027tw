// =========================================================================
// Firebase 11.6.1 初始化（含多頁籤本機快取）、登入驗證、頂層 8 集合封裝與選用 Storage 上傳（同 repo 前後台共用版）
// 完全對齊 firestore.rules：works, work_comments, posts, post_comments, reports, site_config, members, member_codes
// 本地測試模式（IS_LOCAL_MODE）下：完全不載入 Firebase SDK、不發送任何雲端請求
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const { state, SITE_OPTIONS, IS_LOCAL_MODE, dataUrlToBlob } = _mods.state;

const FIREBASE_APP_URL = 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
const FIREBASE_AUTH_URL = 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';
const FIREBASE_FS_URL = 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';
const FIREBASE_STORAGE_URL = 'https://www.gstatic.com/firebasejs/11.6.1/firebase-storage.js';

let app = null;
let auth = null;
let db = null;
let sdkApp = null;
let sdkAuth = null;
let sdkFs = null;
let storageModulePromise = null;

function ensureCloudReady() {
  if (IS_LOCAL_MODE || !db || !sdkFs) {
    throw new Error('目前為本地測試模式（純本地儲存），已封鎖所有雲端寫入。');
  }
}

// 建立 Firestore 連線並優先啟用 IndexedDB 本機持久化快取（支援多分頁共用，失敗時自動退回預設模式）
const FIRESTORE_CACHE_SIZE_BYTES = 80 * 1024 * 1024; // 80 MiB（超過後自動由 LRU 機制回收舊資料）

function createFirestoreDb(appInstance) {
  try {
    if (typeof sdkFs.initializeFirestore === 'function' && typeof sdkFs.persistentLocalCache === 'function') {
      const cacheOpts = {
        cacheSizeBytes: FIRESTORE_CACHE_SIZE_BYTES
      };
      if (typeof sdkFs.persistentMultipleTabManager === 'function') {
        cacheOpts.tabManager = sdkFs.persistentMultipleTabManager();
      }
      const instance = sdkFs.initializeFirestore(appInstance, {
        localCache: sdkFs.persistentLocalCache(cacheOpts)
      });
      console.info('[Firestore] 已啟用本機持久化快取（多頁籤共用，上限 80 MiB）');
      return instance;
    }
  } catch (cacheErr) {
    console.warn('Firestore persistent cache unavailable, fallback to default:', cacheErr);
  }
  return sdkFs.getFirestore(appInstance);
}

function isValidFirebaseConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return false;
  const required = ['apiKey', 'authDomain', 'projectId', 'appId'];
  return required.every((k) => {
    const val = String(cfg[k] || '').trim();
    return val && !val.includes('填入你的');
  });
}

function setDbIndicator(mode, label) {
  const el = document.getElementById('db-status-indicator');
  if (!el) return;
  if (mode === 'cloud') {
    el.innerHTML = `<span class="w-2 h-2 rounded-full bg-[#128050]"></span> ${label || '雲端同步中'}`;
  } else if (mode === 'local') {
    el.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-500"></span> ${label || '🧪 本地測試模式'}`;
  } else {
    el.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-400"></span> ${label || '連線中...'}`;
  }
}

function getDb() {
  return db;
}

function getAuthInstance() {
  return auth;
}

// 透過實際讀取僅限站長可讀的 reports 集合，向 Firestore 驗證此 UID 是否在 isAdmin() 名單內
async function verifyAdminPermission() {
  if (IS_LOCAL_MODE || !db || !sdkFs || !auth?.currentUser || auth.currentUser.isAnonymous) return false;
  try {
    await sdkFs.getDocs(sdkFs.query(sdkFs.collection(db, 'reports'), sdkFs.limit(1)));
    return true;
  } catch {
    return false;
  }
}

async function initFirebase({ onWorks, onPosts, onSiteConfig, onWorkComments, onPostComments, onAuthUpdate, onFallback, isAdminPage = false }) {
  // 本地測試模式：完全跳過 Firebase SDK 載入與所有網路連線，100% 隔離正式環境
  if (IS_LOCAL_MODE) {
    state.isLocalMode = true;
    state.firebaseReady = false;
    state.firebaseInitError = '';
    setDbIndicator('local', '🧪 本地測試模式');
    if (onFallback) onFallback();
    if (onAuthUpdate) onAuthUpdate();
    return false;
  }

  setDbIndicator('loading', '連線中...');
  const cfg = typeof window !== 'undefined' ? window.IU_FIREBASE_CONFIG : null;

  if (!isValidFirebaseConfig(cfg)) {
    state.firebaseReady = false;
    state.firebaseInitError = '尚未填妥 config.js 的 Firebase 連線設定，已自動切換為本機展示模式。';
    setDbIndicator('local', '本機模式');
    if (onFallback) onFallback();
    if (onAuthUpdate) onAuthUpdate();
    return false;
  }

  try {
    const [appMod, authMod, fsMod] = await Promise.all([
      import(FIREBASE_APP_URL),
      import(FIREBASE_AUTH_URL),
      import(FIREBASE_FS_URL)
    ]);
    sdkApp = appMod;
    sdkAuth = authMod;
    sdkFs = fsMod;

    app = sdkApp.initializeApp(cfg);
    auth = sdkAuth.getAuth(app);
    db = createFirestoreDb(app);

    // 等待初次登入狀態還原（若已登入站長帳號則保留，否則匿名登入）
    const initialUser = await new Promise((resolve) => {
      const unsub = sdkAuth.onAuthStateChanged(auth, (u) => {
        unsub();
        resolve(u);
      });
    });

    if (initialUser) {
      state.currentUser = initialUser;
    } else {
      const cred = await sdkAuth.signInAnonymously(auth);
      state.currentUser = cred.user;
    }

    state.firebaseReady = true;

    // 僅在後台頁面（isAdminPage: true）啟用站長權限判定；前台頁面不啟用站長身分，也不會踢掉同網域已登入的後台工作階段
    if (isAdminPage && state.currentUser && !state.currentUser.isAnonymous) {
      const ok = await verifyAdminPermission();
      state.isAdmin = ok;
      state.adminEmail = ok ? (state.currentUser.email || '') : '';
      if (!ok) state.isAdmin = false;
    } else {
      state.isAdmin = false;
      state.adminEmail = '';
    }

    setDbIndicator('cloud', SITE_OPTIONS.USE_STORAGE ? '雲端同步（含 Storage）' : '雲端同步中');
    if (onAuthUpdate) onAuthUpdate();

    // 前台（isAdminPage: false）：改為單次讀取 + 本機快取，徹底避免按讚／複製觸發全體廣播重傳 Base64 圖片
    // site_config/public 搭配 sessionStorage 10 分鐘快取；posts 延遲至切入討論區或會員中心才載入
    // 後台（isAdminPage: true）：不在此處重複掛載空監聽器，改由 admin-page.js 驗證站長後統一管理
    if (!isAdminPage) {
      Promise.allSettled([
        fetchSiteConfigOnce(false).then((cfgData) => {
          if (cfgData && onSiteConfig) onSiteConfig(cfgData);
        }),
        fetchWorksOnce().then((items) => {
          if (onWorks) onWorks(items);
        })
      ]).catch(() => {});
    }

    sdkAuth.onAuthStateChanged(auth, (u) => {
      if (u) state.currentUser = u;
    });

    return true;
  } catch (err) {
    console.warn('Firebase init failed, fallback to local mode:', err);
    state.firebaseReady = false;
    state.firebaseInitError = err?.message || String(err);
    setDbIndicator('local', '本機模式');
    if (onFallback) onFallback();
    if (onAuthUpdate) onAuthUpdate();
    return false;
  }
}

function listenSiteConfig(cb) {
  if (IS_LOCAL_MODE || !db || !sdkFs) return () => {};
  return sdkFs.onSnapshot(sdkFs.doc(db, 'site_config', 'public'), (snap) => {
    state.siteConfigExists = snap.exists();
    if (snap.exists() && cb) cb(snap.data());
  }, (err) => {
    console.warn('site_config listen error:', err);
  });
}

async function checkSiteConfigExists() {
  if (IS_LOCAL_MODE || !db || !sdkFs) return { exists: false, data: null };
  try {
    const snap = await sdkFs.getDoc(sdkFs.doc(db, 'site_config', 'public'));
    state.siteConfigExists = snap.exists();
    return { exists: snap.exists(), data: snap.exists() ? snap.data() : null };
  } catch (err) {
    return { exists: false, data: null, error: err?.message || String(err) };
  }
}

const SITE_CONFIG_SS_KEY = 'iu_site_config_ss_v1';
const SITE_CONFIG_SS_TTL_MS = 10 * 60 * 1000; // 10 分鐘 sessionStorage 快取

async function fetchSiteConfigOnce(force = false) {
  if (IS_LOCAL_MODE || !db || !sdkFs) return null;
  if (!force && typeof sessionStorage !== 'undefined') {
    try {
      const raw = sessionStorage.getItem(SITE_CONFIG_SS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.ts && (Date.now() - parsed.ts) < SITE_CONFIG_SS_TTL_MS && parsed.data) {
          state.siteConfigExists = true;
          return parsed.data;
        }
      }
    } catch {}
  }
  try {
    const snap = await sdkFs.getDoc(sdkFs.doc(db, 'site_config', 'public'));
    state.siteConfigExists = snap.exists();
    if (!snap.exists()) return null;
    const data = snap.data();
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(SITE_CONFIG_SS_KEY, JSON.stringify({ ts: Date.now(), data }));
      }
    } catch {}
    return data;
  } catch (err) {
    console.warn('site_config fetch error:', err);
    return null;
  }
}

async function fetchWorksOnce() {
  if (IS_LOCAL_MODE || !db || !sdkFs) return [];
  const snap = await sdkFs.getDocs(sdkFs.collection(db, 'works'));
  return snap.docs.map(mapWorkOrPostDoc);
}

async function fetchPostsOnce() {
  if (IS_LOCAL_MODE || !db || !sdkFs) return [];
  const snap = await sdkFs.getDocs(sdkFs.collection(db, 'posts'));
  return snap.docs.map(mapWorkOrPostDoc);
}

// 使用 Map + snap.docChanges() 增量維護集合陣列，避免單筆讚數／計數變動時重解析全部含 Base64 的文件
function createIncrementalListener(targetRef, mapDoc, sortFn, cb, onErr, errLabel) {
  if (IS_LOCAL_MODE || !db || !sdkFs) return () => {};
  const cache = new Map();
  let initialized = false;
  return sdkFs.onSnapshot(targetRef, (snap) => {
    if (typeof snap.docChanges === 'function') {
      const changes = snap.docChanges();
      if (initialized && changes.length === 0) return;
      changes.forEach((change) => {
        if (change.type === 'removed') {
          cache.delete(change.doc.id);
        } else {
          cache.set(change.doc.id, mapDoc(change.doc));
        }
      });
    } else {
      cache.clear();
      snap.forEach((d) => cache.set(d.id, mapDoc(d)));
    }
    initialized = true;
    const items = Array.from(cache.values());
    if (sortFn) items.sort(sortFn);
    if (cb) cb(items);
  }, (err) => {
    console.warn(`${errLabel} listen error:`, err);
    if (onErr) onErr(err);
  });
}

function mapCommentDoc(d) {
  const data = d.data();
  return {
    id: d.id,
    ...data,
    createdAtMs: data.createdAt?.toMillis ? data.createdAt.toMillis() : Number(data.createdAtMs || Date.now())
  };
}

function mapWorkOrPostDoc(d) {
  const data = d.data();
  return {
    id: d.id,
    ...data,
    commentsCount: Number(data.commentsCount ?? data.commentCount ?? 0),
    createdAtMs: data.createdAt?.toMillis ? data.createdAt.toMillis() : Number(data.createdAtMs || Date.now())
  };
}

function mapMemberDoc(d) {
  const data = d.data();
  return {
    id: d.id,
    ...data,
    createdAtMs: data.createdAt?.toMillis ? data.createdAt.toMillis() : Number(data.createdAtMs || 0),
    updatedAtMs: data.updatedAt?.toMillis ? data.updatedAt.toMillis() : Number(data.updatedAtMs || data.createdAtMs || 0)
  };
}

const sortDescByCreated = (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0);

// 後台按需單次讀取（取代長期掛載閒置的次要集合即時監聽器）
async function fetchAllWorkCommentsOnce() {
  if (IS_LOCAL_MODE || !db || !sdkFs) return [];
  const snap = await sdkFs.getDocs(sdkFs.collection(db, 'work_comments'));
  const items = snap.docs.map(mapCommentDoc);
  items.sort(sortDescByCreated);
  return items;
}

async function fetchAllPostCommentsOnce() {
  if (IS_LOCAL_MODE || !db || !sdkFs) return [];
  const snap = await sdkFs.getDocs(sdkFs.collection(db, 'post_comments'));
  const items = snap.docs.map(mapCommentDoc);
  items.sort(sortDescByCreated);
  return items;
}

async function fetchAllMembersOnce() {
  if (IS_LOCAL_MODE || !db || !sdkFs) return [];
  const snap = await sdkFs.getDocs(sdkFs.collection(db, 'members'));
  const items = snap.docs.map(mapMemberDoc);
  items.sort(sortDescByCreated);
  return items;
}

function listenAllWorkComments(cb, onErr) {
  return createIncrementalListener(sdkFs.collection(db, 'work_comments'), mapCommentDoc, sortDescByCreated, cb, onErr, 'all work_comments');
}

function listenAllPostComments(cb, onErr) {
  return createIncrementalListener(sdkFs.collection(db, 'post_comments'), mapCommentDoc, sortDescByCreated, cb, onErr, 'all post_comments');
}

async function adminDeleteSingleWorkComment(commentId, workId) {
  ensureCloudReady();
  await sdkFs.deleteDoc(sdkFs.doc(db, 'work_comments', commentId));
  if (workId) {
    try {
      await sdkFs.runTransaction(db, async (tx) => {
        const ref = sdkFs.doc(db, 'works', workId);
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const d = snap.data();
        const cur = Number.isInteger(d.commentsCount) ? d.commentsCount : Number.isInteger(d.commentCount) ? d.commentCount : 0;
        const next = Math.max(0, cur - 1);
        const patch = { commentsCount: next, updatedAt: sdkFs.serverTimestamp() };
        if ('commentCount' in d) patch.commentCount = next;
        tx.update(ref, patch);
      });
    } catch {}
  }
}

async function adminDeleteSinglePostComment(commentId, postId) {
  ensureCloudReady();
  await sdkFs.deleteDoc(sdkFs.doc(db, 'post_comments', commentId));
  if (postId) {
    try {
      await sdkFs.runTransaction(db, async (tx) => {
        const ref = sdkFs.doc(db, 'posts', postId);
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const d = snap.data();
        const cur = Number.isInteger(d.commentsCount) ? d.commentsCount : Number.isInteger(d.commentCount) ? d.commentCount : 0;
        const next = Math.max(0, cur - 1);
        const patch = { commentsCount: next, updatedAt: sdkFs.serverTimestamp() };
        if ('commentCount' in d) patch.commentCount = next;
        tx.update(ref, patch);
      });
    } catch {}
  }
}

function listenWorks(cb) {
  return createIncrementalListener(sdkFs.collection(db, 'works'), mapWorkOrPostDoc, null, cb, null, 'works');
}

function listenPosts(cb) {
  return createIncrementalListener(sdkFs.collection(db, 'posts'), mapWorkOrPostDoc, null, cb, null, 'posts');
}

function listenWorkComments(workId, cb) {
  if (IS_LOCAL_MODE || !db || !sdkFs) return () => {};
  const q = sdkFs.query(sdkFs.collection(db, 'work_comments'), sdkFs.where('workId', '==', workId));
  return sdkFs.onSnapshot(q, (snap) => {
    const items = [];
    snap.forEach((d) => {
      const data = d.data();
      items.push({
        id: d.id,
        ...data,
        createdAtMs: data.createdAt?.toMillis ? data.createdAt.toMillis() : Number(data.createdAtMs || Date.now())
      });
    });
    items.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    cb(items);
  }, (err) => {
    console.warn('work_comments listen error:', err);
    cb([]);
  });
}

function listenPostComments(postId, cb) {
  if (IS_LOCAL_MODE || !db || !sdkFs) return () => {};
  const q = sdkFs.query(sdkFs.collection(db, 'post_comments'), sdkFs.where('postId', '==', postId));
  return sdkFs.onSnapshot(q, (snap) => {
    const items = [];
    snap.forEach((d) => {
      const data = d.data();
      items.push({
        id: d.id,
        ...data,
        createdAtMs: data.createdAt?.toMillis ? data.createdAt.toMillis() : Number(data.createdAtMs || Date.now())
      });
    });
    items.sort((a, b) => (Number(a.floor || 0) - Number(b.floor || 0)) || ((a.createdAtMs || 0) - (b.createdAtMs || 0)));
    cb(items);
  }, (err) => {
    console.warn('post_comments listen error:', err);
    cb([]);
  });
}

function listenMembers(cb, onErr) {
  return createIncrementalListener(sdkFs.collection(db, 'members'), mapMemberDoc, sortDescByCreated, cb, onErr, 'members');
}

async function adminResetMemberCodeCloud({ memberId, nextCodeGen, oldCodeHash, backupCode, newCodeHash }) {
  ensureCloudReady();
  const nowMs = Date.now();
  const batch = sdkFs.writeBatch(db);
  batch.update(sdkFs.doc(db, 'members', memberId), {
    backupCode: String(backupCode || ''),
    codeHash: newCodeHash,
    totalCodes: 1,
    codeGen: nextCodeGen,
    updatedAt: sdkFs.serverTimestamp()
  });
  if (oldCodeHash && oldCodeHash !== newCodeHash) {
    batch.delete(sdkFs.doc(db, 'member_codes', oldCodeHash));
  }
  batch.set(sdkFs.doc(db, 'member_codes', newCodeHash), {
    memberId,
    codeGen: nextCodeGen,
    used: false,
    createdAt: sdkFs.serverTimestamp(),
    createdAtMs: nowMs
  });
  await batch.commit();
}

async function adminDeleteMember(memberId, oldCodeHash) {
  ensureCloudReady();
  const batch = sdkFs.writeBatch(db);
  batch.delete(sdkFs.doc(db, 'members', memberId));
  if (oldCodeHash) {
    batch.delete(sdkFs.doc(db, 'member_codes', oldCodeHash));
  }
  await batch.commit();
}

function listenReports(cb, onErr) {
  return createIncrementalListener(sdkFs.collection(db, 'reports'), mapCommentDoc, sortDescByCreated, cb, onErr, 'reports');
}

// 改用原子 increment(±1) + updateDoc，省下 runTransaction 每次額外的 1 次讀取與重試成本
// 若結果低於 0 會由 firestore.rules validStepDelta()（>= 0 且 |delta| <= 1）直接擋下
async function adjustDocCounter(colName, docId, field, delta) {
  if (IS_LOCAL_MODE || !db || !sdkFs || !state.firebaseReady) return;
  const step = delta >= 0 ? 1 : -1;
  const ref = sdkFs.doc(db, colName, docId);
  if (typeof sdkFs.increment === 'function') {
    await sdkFs.updateDoc(ref, {
      [field]: sdkFs.increment(step),
      updatedAt: sdkFs.serverTimestamp()
    });
    return;
  }
  await sdkFs.runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const rawPrev = snap.data()[field];
    const prev = Number.isInteger(rawPrev) ? rawPrev : 0;
    const next = Math.max(0, prev + step);
    if (next === prev && rawPrev !== null && rawPrev !== undefined) return;
    tx.update(ref, {
      [field]: next,
      updatedAt: sdkFs.serverTimestamp()
    });
  });
}

// 選用 Storage 圖片上傳（USE_STORAGE 為 false 或本地測試模式時直接回傳壓縮後的 Data URL）
async function uploadImageIfEnabled(dataUrl, folder, prefix = 'img') {
  if (!dataUrl) return '';
  if (IS_LOCAL_MODE || !SITE_OPTIONS.USE_STORAGE || !state.firebaseReady || !app || !dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }
  const allowedFolders = ['works', 'qrcodes', 'posts', 'ibon'];
  const safeFolder = allowedFolders.includes(folder) ? folder : 'works';
  if (!storageModulePromise) {
    storageModulePromise = import(FIREBASE_STORAGE_URL);
  }
  const { getStorage, ref, uploadBytes, getDownloadURL } = await storageModulePromise;
  const storage = getStorage(app);
  const blob = dataUrlToBlob(dataUrl);
  if (blob.size >= 5 * 1024 * 1024) {
    throw new Error('圖片大小超過 5 MB 上限');
  }
  const rand = Math.random().toString(36).slice(2, 8);
  const ext = blob.type === 'image/webp' ? 'webp' : (blob.type === 'image/png' ? 'png' : 'jpg');
  const path = `${safeFolder}/${prefix}_${Date.now()}_${rand}.${ext}`;
  const storageRef = ref(storage, path);
  await uploadBytes(storageRef, blob, { contentType: blob.type || 'image/jpeg' });
  return getDownloadURL(storageRef);
}

// 新增資料（嚴格遵守欄位上限與 pinned: false）
async function createWorkDoc(payload) {
  ensureCloudReady();
  const ref = await sdkFs.addDoc(sdkFs.collection(db, 'works'), {
    ...payload,
    pinned: false,
    expired: false,
    likes: 0,
    copies: 0,
    commentsCount: 0,
    reports: 0,
    authorUid: state.currentUser?.uid || 'anon',
    createdAt: sdkFs.serverTimestamp(),
    createdAtMs: Date.now(),
    updatedAt: sdkFs.serverTimestamp()
  });
  return ref.id;
}

async function createWorkCommentDoc({ workId, author, memberId = '', text }) {
  ensureCloudReady();
  const ref = await sdkFs.addDoc(sdkFs.collection(db, 'work_comments'), {
    workId,
    author,
    memberId: String(memberId || ''),
    authorUid: state.currentUser?.uid || 'anon',
    text,
    likes: 0,
    createdAt: sdkFs.serverTimestamp(),
    createdAtMs: Date.now()
  });
  return ref.id;
}

async function createPostDoc(payload) {
  ensureCloudReady();
  const ref = await sdkFs.addDoc(sdkFs.collection(db, 'posts'), {
    ...payload,
    pinned: false,
    likes: 0,
    commentsCount: 0,
    views: 0,
    reports: 0,
    authorUid: state.currentUser?.uid || 'anon',
    createdAt: sdkFs.serverTimestamp(),
    createdAtMs: Date.now(),
    updatedAt: sdkFs.serverTimestamp()
  });
  return ref.id;
}

async function createPostCommentDoc(payload) {
  ensureCloudReady();
  const ref = await sdkFs.addDoc(sdkFs.collection(db, 'post_comments'), {
    ...payload,
    authorUid: state.currentUser?.uid || 'anon',
    likes: 0,
    createdAt: sdkFs.serverTimestamp(),
    createdAtMs: Date.now()
  });
  return ref.id;
}

async function createReportDoc({ targetType, targetId, targetTitle, reason, detail, reporterName = '', reporterMemberId = '' }) {
  ensureCloudReady();
  const ref = await sdkFs.addDoc(sdkFs.collection(db, 'reports'), {
    targetType,
    targetId,
    targetTitle: String(targetTitle || '').slice(0, 100),
    reason: String(reason || '').slice(0, 80),
    detail: String(detail || '').slice(0, 500),
    reporterName: String(reporterName || '').slice(0, 60),
    reporterMemberId: String(reporterMemberId || '').slice(0, 80),
    reporterUid: state.currentUser?.uid || 'anon',
    status: 'open',
    createdAt: sdkFs.serverTimestamp(),
    createdAtMs: Date.now()
  });
  return ref.id;
}

// 站長權限寫入／管理操作
async function adminUpdateDoc(colName, docId, patch) {
  ensureCloudReady();
  await sdkFs.updateDoc(sdkFs.doc(db, colName, docId), {
    ...patch,
    updatedAt: sdkFs.serverTimestamp()
  });
}

async function adminDeleteWorkCascade(workId) {
  ensureCloudReady();
  const snap = await sdkFs.getDocs(sdkFs.query(sdkFs.collection(db, 'work_comments'), sdkFs.where('workId', '==', workId)));
  const jobs = [];
  snap.forEach((d) => jobs.push(sdkFs.deleteDoc(sdkFs.doc(db, 'work_comments', d.id))));
  await Promise.all(jobs);
  await sdkFs.deleteDoc(sdkFs.doc(db, 'works', workId));
}

async function adminDeletePostCascade(postId) {
  ensureCloudReady();
  const snap = await sdkFs.getDocs(sdkFs.query(sdkFs.collection(db, 'post_comments'), sdkFs.where('postId', '==', postId)));
  const jobs = [];
  snap.forEach((d) => jobs.push(sdkFs.deleteDoc(sdkFs.doc(db, 'post_comments', d.id))));
  await Promise.all(jobs);
  await sdkFs.deleteDoc(sdkFs.doc(db, 'posts', postId));
}

async function adminDeleteDoc(colName, docId) {
  ensureCloudReady();
  await sdkFs.deleteDoc(sdkFs.doc(db, colName, docId));
}

async function adminSaveSiteConfig(cfg) {
  ensureCloudReady();
  await sdkFs.setDoc(sdkFs.doc(db, 'site_config', 'public'), {
    announcement: String(cfg.announcement || ''),
    announcementEnabled: Boolean(cfg.announcementEnabled),
    uploadsPaused: Boolean(cfg.uploadsPaused),
    eventTitle: cfg.eventTitle || '2027 IU WORLD TOUR CONCERT〈A Known Person〉IN KAOHSIUNG & TAIPEI',
    eventDates: Array.isArray(cfg.eventDates) ? cfg.eventDates : ['2027-02-13T18:30:00+08:00', '2027-02-14T18:30:00+08:00', '2027-04-17', '2027-04-18'],
    venue: String(cfg.venue || '高雄國家體育場（世運主場館）'),
    venueTaipei: String(cfg.venueTaipei || '台北場（場館資訊待公告）'),
    showSeedWorks: false,
    showSeedPosts: false,
    updatedAt: sdkFs.serverTimestamp(),
    updatedBy: state.currentUser?.email || state.currentUser?.uid || 'admin'
  }, { merge: true });
}

async function adminLoginWithEmail(email, password) {
  if (IS_LOCAL_MODE) {
    throw new Error('目前為本地測試模式（純本地儲存），不連線 Firebase Authentication。');
  }
  if (!auth || !sdkAuth) throw new Error('目前為本機模式（尚未設定有效的 Firebase config.js），無法進行雲端站長登入。');
  const cred = await sdkAuth.signInWithEmailAndPassword(auth, email.trim(), password);
  state.currentUser = cred.user;
  const ok = await verifyAdminPermission();
  if (!ok) {
    const uid = cred.user.uid;
    await sdkAuth.signOut(auth);
    try {
      const anon = await sdkAuth.signInAnonymously(auth);
      state.currentUser = anon.user;
    } catch {}
    state.isAdmin = false;
    state.adminEmail = '';
    const err = new Error(`此帳號（UID：${uid}）不在 firestore.rules 的站長名單內。請到 Firebase Console → Firestore Database → Rules 確認已填入此 UID 並按下 Publish。`);
    err.code = 'NOT_ADMIN_UID';
    throw err;
  }
  state.isAdmin = true;
  state.adminEmail = cred.user.email || '';
  return cred.user;
}

async function adminLogoutToAnon() {
  if (!IS_LOCAL_MODE && auth && sdkAuth) {
    await sdkAuth.signOut(auth);
    try {
      const anon = await sdkAuth.signInAnonymously(auth);
      state.currentUser = anon.user;
    } catch {}
  }
  state.isAdmin = false;
  state.adminEmail = '';
}

// 會員註冊／5 碼備用碼查重／登入／更新／重新產生備用碼（雲端 Firestore：members + member_codes）
async function checkMemberCodeExistsCloud(codeHash) {
  if (IS_LOCAL_MODE || !db || !sdkFs || !codeHash) return false;
  const snap = await sdkFs.getDoc(sdkFs.doc(db, 'member_codes', codeHash));
  return snap.exists();
}

async function createMemberCloud({ memberId, name, backupCode = '', codeHash }) {
  ensureCloudReady();
  const nowMs = Date.now();
  const batch = sdkFs.writeBatch(db);
  batch.set(sdkFs.doc(db, 'members', memberId), {
    name,
    backupCode: String(backupCode || ''),
    codeHash,
    totalCodes: 1,
    codeGen: 1,
    authUid: state.currentUser?.uid || 'anon',
    createdAt: sdkFs.serverTimestamp(),
    createdAtMs: nowMs,
    updatedAt: sdkFs.serverTimestamp()
  });
  batch.set(sdkFs.doc(db, 'member_codes', codeHash), {
    memberId,
    codeGen: 1,
    used: false,
    createdAt: sdkFs.serverTimestamp(),
    createdAtMs: nowMs
  });
  await batch.commit();
  return { id: memberId, name, backupCode: String(backupCode || ''), totalCodes: 1, codeGen: 1, createdAtMs: nowMs };
}

async function loginMemberWithCodeCloud(codeHash, fallbackPlainCode = '') {
  ensureCloudReady();
  const codeRef = sdkFs.doc(db, 'member_codes', codeHash);
  const codeSnap = await sdkFs.getDoc(codeRef);
  if (!codeSnap.exists()) {
    throw new Error('找不到此備用碼，請確認輸入是否正確。');
  }
  const codeData = codeSnap.data();
  if (codeData.used === true) {
    throw new Error('此組舊版單次備用碼已使用過，請重新註冊或使用其他備用碼登入。');
  }
  const memberId = codeData.memberId;
  const memRef = sdkFs.doc(db, 'members', memberId);
  // 固定單組備用碼可重複使用：先通過 member_codes 驗證並綁定本機 authUid，再讀取本人會員資料（避免他人讀取 backupCode）
  try {
    await sdkFs.updateDoc(memRef, {
      authUid: state.currentUser?.uid || 'anon',
      lastLoginCodeHash: codeHash,
      updatedAt: sdkFs.serverTimestamp()
    });
  } catch (err) {
    if (err?.code === 'not-found') {
      throw new Error('此備用碼對應的會員資料已不存在。');
    }
    if (err?.code === 'permission-denied') {
      throw new Error('此組備用碼已失效（可能已重設為新碼）或無權限驗證。');
    }
    throw err;
  }
  const memSnap = await sdkFs.getDoc(memRef);
  if (!memSnap.exists()) {
    throw new Error('此備用碼對應的會員資料已不存在。');
  }
  const mem = memSnap.data();
  return {
    id: memberId,
    name: mem.name,
    backupCode: String(mem.backupCode || fallbackPlainCode || ''),
    totalCodes: 1,
    codeGen: Number(mem.codeGen || 1),
    createdAtMs: Number(mem.createdAtMs || Date.now())
  };
}

async function getMemberCloud(memberId) {
  if (IS_LOCAL_MODE || !db || !sdkFs || !memberId) return null;
  try {
    const snap = await sdkFs.getDoc(sdkFs.doc(db, 'members', memberId));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      id: memberId,
      name: d.name,
      backupCode: String(d.backupCode || ''),
      totalCodes: 1,
      codeGen: Number(d.codeGen ?? 1),
      createdAtMs: Number(d.createdAtMs || Date.now())
    };
  } catch {
    return null;
  }
}

async function updateMemberNameCloud(memberId, newName) {
  ensureCloudReady();
  await sdkFs.updateDoc(sdkFs.doc(db, 'members', memberId), {
    name: newName,
    updatedAt: sdkFs.serverTimestamp()
  });
}

async function regenerateMemberCodesCloud({ memberId, nextCodeGen, backupCode = '', codeHash }) {
  ensureCloudReady();
  const nowMs = Date.now();
  const batch = sdkFs.writeBatch(db);
  batch.update(sdkFs.doc(db, 'members', memberId), {
    backupCode: String(backupCode || ''),
    codeHash,
    totalCodes: 1,
    codeGen: nextCodeGen,
    updatedAt: sdkFs.serverTimestamp()
  });
  batch.set(sdkFs.doc(db, 'member_codes', codeHash), {
    memberId,
    codeGen: nextCodeGen,
    used: false,
    createdAt: sdkFs.serverTimestamp(),
    createdAtMs: nowMs
  });
  await batch.commit();
}

async function ownerUpdateDoc(colName, docId, patch) {
  ensureCloudReady();
  await sdkFs.updateDoc(sdkFs.doc(db, colName, docId), {
    ...patch,
    updatedAt: sdkFs.serverTimestamp()
  });
}

async function ownerDeleteDoc(colName, docId) {
  ensureCloudReady();
  await sdkFs.deleteDoc(sdkFs.doc(db, colName, docId));
}

async function fetchAllForBackup() {
  ensureCloudReady();
  const names = ['works', 'work_comments', 'posts', 'post_comments', 'reports', 'site_config', 'members'];
  const snaps = await Promise.all(names.map((name) => sdkFs.getDocs(sdkFs.collection(db, name))));
  const result = {};
  names.forEach((name, idx) => {
    result[name] = snaps[idx].docs.map((d) => ({ id: d.id, ...d.data() }));
  });
  return result;
}

  _mods.firebase = { isValidFirebaseConfig, getDb, getAuthInstance, verifyAdminPermission, initFirebase, listenSiteConfig, checkSiteConfigExists, fetchSiteConfigOnce, fetchWorksOnce, fetchPostsOnce, listenAllWorkComments, listenAllPostComments, fetchAllWorkCommentsOnce, fetchAllPostCommentsOnce, fetchAllMembersOnce, adminDeleteSingleWorkComment, adminDeleteSinglePostComment, listenWorks, listenPosts, listenWorkComments, listenPostComments, listenMembers, listenReports, adminResetMemberCodeCloud, adminDeleteMember, adjustDocCounter, uploadImageIfEnabled, createWorkDoc, createWorkCommentDoc, createPostDoc, createPostCommentDoc, createReportDoc, adminUpdateDoc, ownerUpdateDoc, ownerDeleteDoc, adminDeleteWorkCascade, adminDeletePostCascade, adminDeleteDoc, adminSaveSiteConfig, adminLoginWithEmail, adminLogoutToAnon, fetchAllForBackup, checkMemberCodeExistsCloud, createMemberCloud, loginMemberWithCodeCloud, getMemberCloud, updateMemberNameCloud, regenerateMemberCodesCloud };
})();
