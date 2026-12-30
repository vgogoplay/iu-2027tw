// =========================================================================
// 共用狀態管理、LocalStorage、安全跳脫、Toast、圖片壓縮與冷卻防洗版
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const { SEED_ITEMS, SEED_FORUM_POSTS, DEFAULT_SITE_CONFIG } = _mods.seedData;

const LS_KEYS = {
  theme: 'iu_ibon_theme_v1',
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
  forumUserNick: 'iu_forum_user_nick_v1',
  cooldown: 'iu_cooldown_v1',
  siteConfigLocal: 'iu_site_config_local_v1',
  reportsLocal: 'iu_reports_local_v1',
  dismissedNotice: 'iu_dismissed_notice_v1',
  localAdminSession: 'iu_local_admin_session_v1',
  membersLocal: 'iu_members_local_v1',
  memberSessionLocal: 'iu_member_session_local_v1',
  memberSessionCloud: 'iu_member_session_cloud_v1'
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
    LS_KEYS.cooldown,
    LS_KEYS.siteConfigLocal,
    LS_KEYS.reportsLocal,
    LS_KEYS.dismissedNotice,
    LS_KEYS.membersLocal,
    LS_KEYS.memberSessionLocal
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
const SITE_OPTIONS = {
  ENV_MODE: String(rawOpts.ENV_MODE || 'auto'),
  USE_STORAGE: Boolean(rawOpts.USE_STORAGE),
  COOLDOWN_WORK_SEC: Number.isFinite(rawOpts.COOLDOWN_WORK_SEC) ? rawOpts.COOLDOWN_WORK_SEC : 30,
  COOLDOWN_POST_SEC: Number.isFinite(rawOpts.COOLDOWN_POST_SEC) ? rawOpts.COOLDOWN_POST_SEC : 20,
  COOLDOWN_COMMENT_SEC: Number.isFinite(rawOpts.COOLDOWN_COMMENT_SEC) ? rawOpts.COOLDOWN_COMMENT_SEC : 5,
  COOLDOWN_REPORT_SEC: Number.isFinite(rawOpts.COOLDOWN_REPORT_SEC) ? rawOpts.COOLDOWN_REPORT_SEC : 10,
  FRONTEND_URL: String(rawOpts.FRONTEND_URL || 'https://vgogoplay.github.io/iu-2027-kh/')
};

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
  printQueue: getLS(LS_KEYS.queue, []),
  currentDetailItemId: null,

  forumBoard: 'all',
  forumTag: '',
  forumSort: 'hot',
  forumCommentSort: 'hot',
  forumRemotePosts: [],
  forumAllPosts: [...SEED_FORUM_POSTS],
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

function refreshIcons() {
  if (typeof window !== 'undefined' && window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

function formatRelativeTime(ms) {
  const diffSec = Math.max(0, Math.floor((Date.now() - (ms || Date.now())) / 1000));
  if (diffSec < 60) return '剛剛';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min} 分鐘前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小時前`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day} 天前`;
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function formatDateTime(ms) {
  if (!ms) return '--';
  try {
    return new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString('zh-TW');
  }
}

function getTaiwanTodayStr() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
    return parts; // YYYY-MM-DD
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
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

function compressImage(file, maxWidth = 960, quality = 0.78, maxChars = 560000) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Invalid image file'));
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        const scale = Math.min(1, maxWidth / w);
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);

        let q = quality;
        let dataUrl = canvas.toDataURL('image/jpeg', q);
        while (dataUrl.length > maxChars && q > 0.35) {
          q -= 0.1;
          dataUrl = canvas.toDataURL('image/jpeg', q);
        }
        // 若還是太大則進一步縮小尺寸
        if (dataUrl.length > maxChars) {
          const shrink = Math.sqrt(maxChars / dataUrl.length) * 0.9;
          canvas.width = Math.max(320, Math.round(w * shrink));
          canvas.height = Math.max(240, Math.round(h * shrink));
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          dataUrl = canvas.toDataURL('image/jpeg', 0.6);
        }
        resolve(dataUrl);
      };
      img.onerror = reject;
      img.src = ev.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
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

// 防洗版冷卻檢查（站長登入後不受限制）
function checkCooldown(actionKey, seconds) {
  if (state.isAdmin || seconds <= 0) return { allowed: true, remaining: 0 };
  const map = getLS(LS_KEYS.cooldown, {});
  const last = Number(map[actionKey] || 0);
  const elapsed = (Date.now() - last) / 1000;
  if (elapsed < seconds) {
    return { allowed: false, remaining: Math.ceil(seconds - elapsed) };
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

  const venueEl = document.getElementById('hero-venue-text');
  if (venueEl) {
    const rawVenue = String(cfg.venue || '').trim();
    venueEl.textContent = (!rawVenue || rawVenue === '高雄國家體育場（世運主場館）')
      ? '高雄國家體育場'
      : rawVenue;
  }
  const venueTaipeiEl = document.getElementById('hero-venue-taipei-text');
  if (venueTaipeiEl) {
    const rawVenueTaipei = String(cfg.venueTaipei || '').trim();
    venueTaipeiEl.textContent = (!rawVenueTaipei || rawVenueTaipei === '台北場（場館資訊待公告）')
      ? '臺北大巨蛋'
      : rawVenueTaipei;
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

  _mods.state = { LS_KEYS, detectLocalTestMode, IS_LOCAL_MODE, clearAllLocalTestData, removeLocalWorkComments, removeLocalPostComments, getLS, setLS, SITE_OPTIONS, state, escapeHtml, safeUrl, safeHttpUrl, isMemberLoggedIn, isOwnerOfRecord, escapeAttrJs, fallbackCopy, copyText, refreshIcons, formatRelativeTime, formatDateTime, getTaiwanTodayStr, isExpiredItem, getWorkCommentCount, getPostCommentCount, getNicknameStats, validateNickname, checkNicknameInput, showToast, compressImage, dataUrlToBlob, checkCooldown, recordCooldown, isUploadsBlocked, applySiteConfigUI, dismissAnnouncement, openConfirmModal, closeConfirmModal, runConfirmAction };
})();
