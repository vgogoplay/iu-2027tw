// =========================================================================
// 共用狀態管理、LocalStorage、安全跳脫、Toast、圖片壓縮與冷卻防洗版
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const { SEED_ITEMS, SEED_FORUM_POSTS, DEFAULT_SITE_CONFIG } = _mods.seedData;

const LS_KEYS = {
  galleryViewMode: 'iu_gallery_view_mode_v1',
  queue: 'iu_ibon_queue_v1',
  likes: 'iu_ibon_likes_v1',
  fallbackItems: 'iu_ibon_local_items_v1',
  fallbackComments: 'iu_ibon_local_comments_v1',
  forumLikedPosts: 'iu_forum_liked_posts_v1',
  forumSavedPosts: 'iu_forum_saved_posts_v1',
  forumLikedComments: 'iu_forum_liked_comments_v1',
  forumFallbackPosts: 'iu_forum_posts_v1',
  forumFallbackComments: 'iu_forum_comments_v1',
  forumFallbackPostImages: 'iu_forum_post_images_v1',
  cooldown: 'iu_cooldown_v1',
  siteConfigLocal: 'iu_site_config_local_v1',
  reportsLocal: 'iu_reports_local_v1',
  dismissedNotice: 'iu_dismissed_notice_v1',
  localAdminSession: 'iu_local_admin_session_v1',
  membersLocal: 'iu_members_local_v1',
  memberSessionLocal: 'iu_member_session_local_v1',
  memberSessionCloud: 'iu_member_session_cloud_v1',
  memberRefreshedAt: 'iu_member_refreshed_at_v1',
  worksFetchedAt: 'iu_works_fetched_at_v1',
  postsFetchedAt: 'iu_posts_fetched_at_v1',
  workNotifState: 'iu_work_notif_state_v1',
  reportReplyState: 'iu_report_reply_state_v1'
};

function detectLocalTestMode() {
  if (typeof window === 'undefined') return false;
  const rawMode = String(window.IU_SITE_OPTIONS?.ENV_MODE || 'auto').toLowerCase();
  try {
    const params = new URLSearchParams(window.location.search || '');
    const envParam = String(params.get('env') || '').toLowerCase();
    if (envParam === 'local' || params.get('local') === '1') return true;
    if (envParam === 'cloud' && rawMode !== 'local') return false;
  } catch {}
  if (rawMode === 'local') return true;
  if (rawMode === 'cloud') return false;

  const proto = String(window.location.protocol || '').toLowerCase();
  const host = String(window.location.hostname || '').toLowerCase();
  if (proto === 'file:') return true;
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '0.0.0.0') return true;
  if (host.endsWith('.local') || host.endsWith('.localhost')) return true;
  if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)) return true;
  return false;
}

const IS_LOCAL_MODE = detectLocalTestMode();

function clearAllLocalTestData() {
  const dataKeys = [
    LS_KEYS.queue,
    LS_KEYS.likes,
    LS_KEYS.fallbackItems,
    LS_KEYS.fallbackComments,
    LS_KEYS.forumLikedPosts,
    LS_KEYS.forumSavedPosts,
    LS_KEYS.forumLikedComments,
    LS_KEYS.forumFallbackPosts,
    LS_KEYS.forumFallbackComments,
    LS_KEYS.forumFallbackPostImages,
    LS_KEYS.cooldown,
    LS_KEYS.siteConfigLocal,
    LS_KEYS.reportsLocal,
    LS_KEYS.dismissedNotice,
    LS_KEYS.membersLocal,
    LS_KEYS.memberSessionLocal,
    LS_KEYS.workNotifState,
    LS_KEYS.reportReplyState
  ];
  dataKeys.forEach((k) => {
    try { localStorage.removeItem(k); } catch {}
  });
}

function removeLocalWorkComments(workId) {
  const all = getLS(LS_KEYS.fallbackComments, {});
  if (workId in all) {
    delete all[workId];
    setLS(LS_KEYS.fallbackComments, all);
  }
  if (state?.workCommentCounts && workId in state.workCommentCounts) {
    delete state.workCommentCounts[workId];
  }
}

function removeLocalPostComments(postId) {
  const all = getLS(LS_KEYS.forumFallbackComments, {});
  if (postId in all) {
    delete all[postId];
    setLS(LS_KEYS.forumFallbackComments, all);
  }
  if (state?.postCommentCounts && postId in state.postCommentCounts) {
    delete state.postCommentCounts[postId];
  }
}

function getLS(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function setLS(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
    return true;
  } catch (err) {
    console.warn('localStorage write failed:', key, err);
    return false;
  }
}

const rawOpts = (typeof window !== 'undefined' && window.IU_SITE_OPTIONS) || {};
const UNIFIED_COOLDOWN_SEC = 3; // 前台所有操作統一冷卻 3 秒（覆寫 config.js 舊設定）
const SITE_OPTIONS = {
  ENV_MODE: String(rawOpts.ENV_MODE || 'auto'),
  USE_STORAGE: Boolean(rawOpts.USE_STORAGE),
  COOLDOWN_WORK_SEC: UNIFIED_COOLDOWN_SEC,
  COOLDOWN_POST_SEC: UNIFIED_COOLDOWN_SEC,
  COOLDOWN_COMMENT_SEC: UNIFIED_COOLDOWN_SEC,
  COOLDOWN_REPORT_SEC: UNIFIED_COOLDOWN_SEC,
  FRONTEND_URL: String(rawOpts.FRONTEND_URL || 'https://vgogoplay.github.io/iu-2027tw/')
};

function loadLeanPrintQueue() {
  const raw = getLS(LS_KEYS.queue, []);
  if (!Array.isArray(raw)) return [];
  let stripped = false;
  const clean = raw.map((q) => {
    if (!q || typeof q !== 'object') return null;
    if ('imageUrl' in q) {
      stripped = true;
      const { imageUrl, ...rest } = q;
      return rest;
    }
    return q;
  }).filter(Boolean);
  if (stripped) setLS(LS_KEYS.queue, clean);
  return clean;
}

const state = {
  currentTab: 'gallery',
  activeCategory: '全部',
  galleryViewMode: getLS(LS_KEYS.galleryViewMode, 'normal') === 'compact' ? 'compact' : 'normal',
  isLocalMode: IS_LOCAL_MODE,
  firebaseReady: false,
  firebaseInitError: '',
  currentUser: null,
  isAdmin: false,
  adminEmail: '',
  memberProfile: null,

  remoteItems: [],
  allItems: [...SEED_ITEMS],
  workCommentCounts: {},
  likedIds: new Set(getLS(LS_KEYS.likes, [])),
  printQueue: loadLeanPrintQueue(),
  currentDetailItemId: null,

  forumBoard: 'all',
  forumTag: '',
  forumSort: 'latest',
  forumCommentSort: 'hot',
  forumRemotePosts: [],
  forumAllPosts: [...SEED_FORUM_POSTS],
  forumCloudCursor: null,
  forumHasMoreCloud: false,
  forumAllLoaded: false,
  postCommentCounts: {},
  currentPostId: null,
  currentPostComments: [],
  forumLikedPosts: new Set(getLS(LS_KEYS.forumLikedPosts, [])),
  forumSavedPosts: new Set(getLS(LS_KEYS.forumSavedPosts, [])),
  forumLikedComments: new Set(getLS(LS_KEYS.forumLikedComments, [])),

  siteConfig: { ...DEFAULT_SITE_CONFIG, ...getLS(LS_KEYS.siteConfigLocal, {}) },
  siteConfigExists: null,
  reportsList: [],
  membersList: []
};

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (s) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[s]));
}

function safeUrl(url, fallback = '') {
  const s = String(url ?? '').trim();
  if (!s) return fallback;
  if (s.startsWith('data:image/')) {
    // 僅允許常見安全圖片 MIME
    if (/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);/i.test(s)) return s;
    return fallback;
  }
  if (s.startsWith('./') || s.startsWith('../')) return s;
  try {
    const parsed = /^https?:/i.test(window.location.href)
      ? new URL(s, window.location.href)
      : new URL(s);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {}
  return fallback;
}

function safeHttpUrl(url) {
  let s = String(url ?? '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s) && /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(s)) {
    s = 'https://' + s;
  }
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {}
  return '';
}

function isMemberLoggedIn() {
  return Boolean(state.memberProfile || state.isAdmin);
}

function isOwnerOfRecord(rec) {
  if (!rec) return false;
  if (state.isAdmin) return true;
  if (!state.memberProfile) return false;
  if (rec.memberId && state.memberProfile.id && rec.memberId === state.memberProfile.id) return true;
  if (!rec.memberId && rec.authorUid && state.currentUser && rec.authorUid === state.currentUser.uid) return true;
  return false;
}

function escapeAttrJs(str) {
  return escapeHtml(String(str ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' '));
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      fallbackCopy(text);
    }
    return true;
  } catch {
    fallbackCopy(text);
    return true;
  }
}

function _hasPendingIcons(scope) {
  if (!scope || typeof scope.querySelector !== 'function') return false;
  if (scope.querySelector('i[data-lucide]')) return true;
  const svgs = scope.querySelectorAll('svg[data-lucide]');
  for (let i = 0; i < svgs.length; i += 1) {
    if (svgs[i].getAttribute('data-lucide') !== svgs[i].getAttribute('data-lucide-rendered')) return true;
  }
  return false;
}

let _iconRafId = null;
function refreshIcons(rootEl) {
  if (typeof window === 'undefined' || !window.lucide || typeof window.lucide.createIcons !== 'function') return;
  const scope = (rootEl && typeof rootEl.querySelector === 'function') ? rootEl : document;
  if (!_hasPendingIcons(scope)) return;
  if (_iconRafId !== null) return;
  const schedule = typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame
    : (cb) => setTimeout(cb, 16);
  _iconRafId = schedule(() => {
    _iconRafId = null;
    if (_hasPendingIcons(document)) {
      window.lucide.createIcons();
    }
  });
}

function debounce(fn, wait = 180) {
  let timer = null;
  return function debounced(...args) {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn.apply(this, args);
    }, wait);
  };
}

// 共用純 JS SHA-256 與 5 碼備用碼工具（供 member.js / admin-page.js 共用，相容 file://）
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

function _rotr(x, n) {
  return (x >>> n) | (x << (32 - n));
}

function _utf8Bytes(str) {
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
  const bytes = _utf8Bytes(str);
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
      const s0 = (_rotr(w[i - 15], 7) ^ _rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (_rotr(w[i - 2], 17) ^ _rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i += 1) {
      const S1 = (_rotr(e, 6) ^ _rotr(e, 11) ^ _rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ ((~e) & g)) >>> 0;
      const temp1 = (hh + S1 + ch + SHA_K[i] + w[i]) >>> 0;
      const S0 = (_rotr(a, 2) ^ _rotr(a, 13) ^ _rotr(a, 22)) >>> 0;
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

function normalizeBackupCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function hashBackupCode(raw) {
  return sha256Hex(HASH_PREFIX + normalizeBackupCode(raw));
}

function generateBackupCode(len = 5) {
  const n = Number.isInteger(len) && len > 0 ? len : 5;
  const arr = new Uint8Array(n);
  if (typeof window !== 'undefined' && window.crypto && typeof window.crypto.getRandomValues === 'function') {
    window.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < n; i += 1) arr[i] = Math.floor(Math.random() * 256);
  }
  let s = '';
  for (let i = 0; i < n; i += 1) s += CODE_ALPHABET[arr[i] % CODE_ALPHABET.length];
  return s;
}

// 統一改用台灣 24 小時制 MM/DD HH:mm（不再顯示相對時間）
function formatRelativeTime(ms) {
  return formatMonthDayTime(ms);
}

let _taipeiDateTimeFmt = null;
let _taipeiDateFmt = null;
let _taipeiShortDateTimeFmt = null;
try {
  _taipeiDateTimeFmt = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  _taipeiDateFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  _taipeiShortDateTimeFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  });
} catch {}

function formatDateTime(ms) {
  if (!ms) return '--';
  try {
    const d = new Date(ms);
    return _taipeiDateTimeFmt ? _taipeiDateTimeFmt.format(d) : d.toLocaleString('zh-TW');
  } catch {
    return '--';
  }
}

function formatMonthDayTime(ms) {
  const num = Number(ms);
  if (!Number.isFinite(num) || num <= 0) return '--';
  try {
    if (_taipeiShortDateTimeFmt && typeof _taipeiShortDateTimeFmt.formatToParts === 'function') {
      const parts = _taipeiShortDateTimeFmt.formatToParts(new Date(num));
      let mo = '', da = '', hr = '', mi = '';
      for (let i = 0; i < parts.length; i += 1) {
        const p = parts[i];
        if (p.type === 'month') mo = p.value;
        else if (p.type === 'day') da = p.value;
        else if (p.type === 'hour') hr = p.value === '24' ? '00' : p.value;
        else if (p.type === 'minute') mi = p.value;
      }
      if (mo && da && hr && mi) return `${mo}/${da} ${hr}:${mi}`;
    }
    // 備援：台灣固定 UTC+8（無夏令時間）
    const tw = new Date(num + 8 * 60 * 60 * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(tw.getUTCMonth() + 1)}/${pad(tw.getUTCDate())} ${pad(tw.getUTCHours())}:${pad(tw.getUTCMinutes())}`;
  } catch {
    return '--';
  }
}

let _cachedTaiwanToday = '';
let _cachedTaiwanTodayAt = 0;
function getTaiwanTodayStr() {
  const now = Date.now();
  if (_cachedTaiwanToday && (now - _cachedTaiwanTodayAt) < 60000) {
    return _cachedTaiwanToday;
  }
  try {
    _cachedTaiwanToday = _taipeiDateFmt
      ? _taipeiDateFmt.format(new Date(now))
      : new Date(now).toISOString().slice(0, 10);
  } catch {
    _cachedTaiwanToday = new Date(now).toISOString().slice(0, 10);
  }
  _cachedTaiwanTodayAt = now;
  return _cachedTaiwanToday;
}

function isExpiredItem(item) {
  if (!item) return false;
  if (item.expired === true || item.isExpired === true) return true;
  if (item.shareMode === 'ibon' && item.expiryMode === 'date' && item.expiryDate) {
    return String(item.expiryDate) < getTaiwanTodayStr();
  }
  return false;
}

function getWorkCommentCount(item) {
  if (!item) return 0;
  if (state.workCommentCounts && Object.prototype.hasOwnProperty.call(state.workCommentCounts, item.id)) {
    return Number(state.workCommentCounts[item.id] || 0);
  }
  return Number(item.commentsCount ?? item.commentCount ?? 0);
}

function getPostCommentCount(p) {
  if (!p) return 0;
  if (state.postCommentCounts && Object.prototype.hasOwnProperty.call(state.postCommentCounts, p.id)) {
    return Number(state.postCommentCounts[p.id] || 0);
  }
  return Number(p.commentsCount ?? p.commentCount ?? 0);
}

// 暱稱長度限制：中文最多 6 字、英文最多 10 字（混合依比例：非 ASCII=5、半形 ASCII=3，上限 30）
const NICK_MAX_SCORE = 30;
const NICK_HINT_DEFAULT = '中文最多 6 字、英文最多 10 字';

function getNicknameStats(raw) {
  const str = String(raw ?? '').trim();
  const chars = Array.from(str);
  let score = 0;
  let cjkCount = 0;
  let asciiCount = 0;
  for (const ch of chars) {
    if (/^[\x00-\x7F]$/.test(ch)) {
      score += 3;
      asciiCount += 1;
    } else {
      score += 5;
      cjkCount += 1;
    }
  }
  return { str, length: chars.length, cjkCount, asciiCount, score, ok: score <= NICK_MAX_SCORE };
}

function validateNickname(raw, { required = false, label = '暱稱' } = {}) {
  const stats = getNicknameStats(raw);
  if (!stats.str) {
    if (required) return { ok: false, value: '', message: `請輸入${label}！`, stats };
    return { ok: true, value: '', message: '', stats };
  }
  if (!stats.ok) {
    return {
      ok: false,
      value: stats.str,
      message: `${label}超過長度上限（中文最多 6 字、英文最多 10 字）`,
      stats
    };
  }
  return { ok: true, value: stats.str, message: '', stats };
}

function checkNicknameInput(inputId, hintId, compact = false) {
  const el = document.getElementById(inputId);
  const hint = document.getElementById(hintId);
  if (!el || !hint) return true;
  const stats = getNicknameStats(el.value);
  if (!stats.ok) {
    hint.textContent = compact ? '超出上限' : `超出上限（${NICK_HINT_DEFAULT}）`;
    hint.style.color = '#DC2626';
    hint.classList.add('font-semibold');
    return false;
  }
  hint.textContent = compact ? '中6/英10' : NICK_HINT_DEFAULT;
  hint.style.color = 'var(--text-muted)';
  hint.classList.remove('font-semibold');
  return true;
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  const bg = type === 'success' ? '#128050' : type === 'error' ? '#B91C1C' : '#4B3154';
  el.className = 'toast-enter px-4 py-2.5 rounded-full text-xs sm:text-sm font-semibold text-white shadow-lg flex items-center gap-2 max-w-[92vw] text-center';
  el.style.backgroundColor = bg;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2600);
}

let _canvasWebpSupported = null;
function supportsCanvasWebP() {
  if (_canvasWebpSupported !== null) return _canvasWebpSupported;
  try {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    _canvasWebpSupported = c.toDataURL('image/webp').startsWith('data:image/webp');
    c.width = 0;
    c.height = 0;
  } catch {
    _canvasWebpSupported = false;
  }
  return _canvasWebpSupported;
}

function compressImage(file, maxWidth = 800, quality = 0.72, maxChars = 300000) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Invalid image file'));
      return;
    }
    const useObjectUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
    let objectUrl = '';
    const cleanupUrl = () => {
      if (objectUrl && useObjectUrl && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(objectUrl); } catch {}
        objectUrl = '';
      }
    };

    const loadImg = (src) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        try {
          let w = img.width || 1;
          let h = img.height || 1;
          const scale = Math.min(1, maxWidth / w);
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));

          canvas.width = w;
          canvas.height = h;
          let ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);

          const outMime = supportsCanvasWebP() ? 'image/webp' : 'image/jpeg';
          let q = quality;
          let dataUrl = canvas.toDataURL(outMime, q);
          while (dataUrl.length > maxChars && q > 0.35) {
            q -= 0.1;
            dataUrl = canvas.toDataURL(outMime, q);
          }
          // 若還是太大則依等比例縮小尺寸（避免長寬變形）
          if (dataUrl.length > maxChars) {
            const shrink = Math.min(0.95, Math.sqrt(maxChars / dataUrl.length) * 0.9);
            const sw = Math.max(1, Math.round(w * shrink));
            const sh = Math.max(1, Math.round(h * shrink));
            canvas.width = sw;
            canvas.height = sh;
            ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, sw, sh);
            dataUrl = canvas.toDataURL(outMime, 0.6);
          }
          resolve(dataUrl);
        } catch (err) {
          reject(err);
        } finally {
          canvas.width = 0;
          canvas.height = 0;
          img.onload = null;
          img.onerror = null;
          img.src = '';
          cleanupUrl();
        }
      };
      img.onerror = (err) => {
        img.onload = null;
        img.onerror = null;
        cleanupUrl();
        reject(err);
      };
      img.src = src;
    };

    if (useObjectUrl) {
      try {
        objectUrl = URL.createObjectURL(file);
        loadImg(objectUrl);
        return;
      } catch {
        cleanupUrl();
      }
    }
    const reader = new FileReader();
    reader.onload = (ev) => loadImg(ev.target.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// 將既有 data:image/* 圖片再縮小為極輕量縮圖（供討論區列表顯示，節省 90%+ 流量）
function compressDataUrl(dataUrl, maxWidth = 180, quality = 0.55, maxChars = 14000) {
  return new Promise((resolve) => {
    const src = String(dataUrl || '');
    if (!src || !src.startsWith('data:image/')) {
      resolve(src);
      return;
    }
    if (src.length <= maxChars) {
      resolve(src);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      try {
        let w = img.width || 1;
        let h = img.height || 1;
        const scale = Math.min(1, maxWidth / w);
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));
        canvas.width = w;
        canvas.height = h;
        let ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);

        const outMime = supportsCanvasWebP() ? 'image/webp' : 'image/jpeg';
        let q = quality;
        let out = canvas.toDataURL(outMime, q);
        while (out.length > maxChars && q > 0.3) {
          q -= 0.1;
          out = canvas.toDataURL(outMime, q);
        }
        if (out.length > maxChars) {
          const shrink = Math.min(0.9, Math.sqrt(maxChars / out.length) * 0.88);
          const sw = Math.max(1, Math.round(w * shrink));
          const sh = Math.max(1, Math.round(h * shrink));
          canvas.width = sw;
          canvas.height = sh;
          ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, sw, sh);
          out = canvas.toDataURL(outMime, 0.5);
        }
        resolve(out);
      } catch {
        resolve('');
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        img.onload = null;
        img.onerror = null;
        img.src = '';
      }
    };
    img.onerror = () => {
      img.onload = null;
      img.onerror = null;
      resolve('');
    };
    img.src = src;
  });
}

function dataUrlToBlob(dataUrl) {
  const [meta, b64] = dataUrl.split(',');
  const mimeMatch = meta.match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

// 防洗版冷卻檢查（前台統一 3 秒；站長登入後不受限制）
function checkCooldown(actionKey, seconds) {
  const limitSec = (Number.isFinite(seconds) && seconds <= 0) ? 0 : UNIFIED_COOLDOWN_SEC;
  if (state.isAdmin || limitSec <= 0) return { allowed: true, remaining: 0 };
  const map = getLS(LS_KEYS.cooldown, {});
  const last = Number(map[actionKey] || 0);
  const elapsed = (Date.now() - last) / 1000;
  if (elapsed < limitSec) {
    return { allowed: false, remaining: Math.ceil(limitSec - elapsed) };
  }
  return { allowed: true, remaining: 0 };
}

function recordCooldown(actionKey) {
  const map = getLS(LS_KEYS.cooldown, {});
  map[actionKey] = Date.now();
  setLS(LS_KEYS.cooldown, map);
}

// 緊急暫停判斷（站長仍可操作）
function isUploadsBlocked() {
  return state.siteConfig?.uploadsPaused === true && !state.isAdmin;
}

// 套用 site_config/public 至全站 UI
function applySiteConfigUI() {
  const cfg = state.siteConfig || DEFAULT_SITE_CONFIG;
  const bar = document.getElementById('site-announcement-bar');
  const textEl = document.getElementById('site-announcement-text');
  const dismissed = getLS(LS_KEYS.dismissedNotice, '');
  const msg = String(cfg.announcement || '').trim();

  if (bar && textEl) {
    const show = Boolean(cfg.announcementEnabled && msg && dismissed !== msg);
    textEl.textContent = msg;
    bar.classList.toggle('hidden', !show);
  }

  const paused = cfg.uploadsPaused === true;
  document.getElementById('global-pause-banner')?.classList.toggle('hidden', !paused);
  document.getElementById('upload-paused-notice')?.classList.toggle('hidden', !paused || state.isAdmin);
  document.getElementById('cp-paused-notice')?.classList.toggle('hidden', !paused || state.isAdmin);

  const uploadBtn = document.getElementById('submit-upload-btn');
  if (uploadBtn) uploadBtn.disabled = isUploadsBlocked();
  const cpBtn = document.getElementById('cp-submit-btn');
  if (cpBtn) cpBtn.disabled = isUploadsBlocked();
  const cmBtn = document.getElementById('pm-submit-btn');
  if (cmBtn) cmBtn.disabled = isUploadsBlocked();

  refreshIcons();
}

function dismissAnnouncement() {
  const msg = String(state.siteConfig?.announcement || '').trim();
  if (msg) setLS(LS_KEYS.dismissedNotice, msg);
  document.getElementById('site-announcement-bar')?.classList.add('hidden');
}

// 通用自訂確認彈窗（取代原生 confirm()）
let pendingConfirmFn = null;

function openConfirmModal({ title, message, confirmText = '確認刪除', onConfirm }) {
  pendingConfirmFn = typeof onConfirm === 'function' ? onConfirm : null;
  const titleEl = document.getElementById('confirm-modal-title');
  const msgEl = document.getElementById('confirm-modal-message');
  const okBtn = document.getElementById('confirm-modal-ok-btn');
  if (titleEl) titleEl.textContent = title || '確定要執行此操作嗎？';
  if (msgEl) msgEl.textContent = message || '此動作執行後將無法復原。';
  if (okBtn) okBtn.textContent = confirmText;
  document.getElementById('confirm-action-modal')?.classList.remove('hidden');
  refreshIcons();
}

function closeConfirmModal() {
  pendingConfirmFn = null;
  document.getElementById('confirm-action-modal')?.classList.add('hidden');
}

async function runConfirmAction() {
  const fn = pendingConfirmFn;
  closeConfirmModal();
  if (fn) await fn();
}

// 暴露共用工具至 window（供 HTML inline event 使用）
window.showToast = showToast;
window.checkNicknameInput = checkNicknameInput;
window.dismissAnnouncement = dismissAnnouncement;
window.closeConfirmModal = closeConfirmModal;
window.runConfirmAction = runConfirmAction;

  _mods.state = { LS_KEYS, IS_LOCAL_MODE, clearAllLocalTestData, removeLocalWorkComments, removeLocalPostComments, getLS, setLS, SITE_OPTIONS, state, escapeHtml, safeUrl, safeHttpUrl, isMemberLoggedIn, isOwnerOfRecord, escapeAttrJs, copyText, refreshIcons, debounce, sha256Hex, normalizeBackupCode, hashBackupCode, generateBackupCode, formatRelativeTime, formatDateTime, formatMonthDayTime, isExpiredItem, getWorkCommentCount, getPostCommentCount, validateNickname, checkNicknameInput, showToast, compressImage, compressDataUrl, dataUrlToBlob, checkCooldown, recordCooldown, isUploadsBlocked, applySiteConfigUI, dismissAnnouncement, openConfirmModal, closeConfirmModal, runConfirmAction };
})();
