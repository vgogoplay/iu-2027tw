// =========================================================================
// 檢舉／失效回報、全站意見回報給管理員、我的回報紀錄與管理員回信查看
// 完全對齊頂層集合：reports（站長可回信至 adminReply / adminReplyAtMs / adminReplyBy）
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const {
    state,
    LS_KEYS,
    SITE_OPTIONS,
    IS_LOCAL_MODE,
    getLS,
    setLS,
    escapeHtml,
    formatDateTime,
    formatRelativeTime,
    refreshIcons,
    showToast,
    checkCooldown,
    recordCooldown
  } = _mods.state;
  const { createReportDoc, fetchMyReportsOnce, adjustDocCounter } = _mods.firebase;
  const { requireMemberLogin } = _mods.member;

  const WORK_REPORT_REASONS = [
    'ibon 取件編號已失效／過期',
    '圖片或 QR Code 無法使用',
    '內容侵權／盜圖／非原創',
    '含不當或廣告資訊',
    '其他問題'
  ];
  const POST_REPORT_REASONS = [
    '疑似詐騙／黃牛／不實資訊',
    '惡意洗版／廣告導流',
    '人身攻擊／違反板規',
    '分類錯誤／重複發文',
    '其他問題'
  ];

  const MY_REPORTS_CACHE_TTL_MS = 2 * 60 * 1000;
  const MY_REPORTS_BG_CHECK_TTL_MS = 5 * 60 * 1000;
  const MY_REPORTS_REFRESH_COOLDOWN_MS = 3000;
  const MY_REPORTS_MAX_SHOW = 20;

  let currentReportTarget = { type: 'work', id: '', title: '' };
  let activeFeedbackTab = 'form';
  let myReportsCache = { items: [], ts: 0, scopeKey: '' };
  let lastMyReportsRefreshMs = 0;
  let activeMyReportsReqId = 0;

  function currentScopeKey() {
    return state.memberProfile?.id || 'device';
  }

  function loadReplyState() {
    const raw = getLS(LS_KEYS.reportReplyState, {});
    const obj = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
    return {
      hasSent: Boolean(obj.hasSent),
      lastCheckMs: Number(obj.lastCheckMs || 0),
      seenReplyAtMs: (obj.seenReplyAtMs && typeof obj.seenReplyAtMs === 'object') ? obj.seenReplyAtMs : {}
    };
  }

  function saveReplyState(st) {
    setLS(LS_KEYS.reportReplyState, st);
  }

  function getSeenMap(st) {
    const key = currentScopeKey();
    const bucket = st.seenReplyAtMs[key];
    return (bucket && typeof bucket === 'object') ? bucket : {};
  }

  function setSeenMap(st, seenMap) {
    const key = currentScopeKey();
    st.seenReplyAtMs[key] = seenMap;
    saveReplyState(st);
  }

  function hasAdminReply(r) {
    return Boolean(r && String(r.adminReply || '').trim());
  }

  function isReplyUnread(r, seenMap) {
    if (!hasAdminReply(r) || !r.id) return false;
    const replyTs = Number(r.adminReplyAtMs || 1);
    const seenTs = Number(seenMap[r.id] || 0);
    return replyTs > seenTs;
  }

  function countUnreadReplies(items) {
    const st = loadReplyState();
    const seenMap = getSeenMap(st);
    return (Array.isArray(items) ? items : []).filter((r) => isReplyUnread(r, seenMap)).length;
  }

  function setReportBadgeVisual(unreadCount) {
    const n = Math.max(0, Number(unreadCount || 0));
    const fabBadge = document.getElementById('fab-report-badge');
    const tabBadge = document.getElementById('sf-tab-unread-badge');
    const fabBtn = document.getElementById('fab-report-btn');
    const txt = n > 99 ? '99+' : `+${n}`;

    if (fabBadge) {
      fabBadge.textContent = txt;
      fabBadge.classList.toggle('hidden', n === 0);
    }
    if (tabBadge) {
      tabBadge.textContent = txt;
      tabBadge.classList.toggle('hidden', n === 0);
    }
    if (fabBtn) {
      const label = n > 0 ? `回報（管理員有 ${n} 則新回信）` : '輸入文字回報給後台管理員或查看站長回信';
      fabBtn.title = label;
      fabBtn.setAttribute('aria-label', label);
    }
  }

  function syncReportReplyBadge() {
    if (IS_LOCAL_MODE || !state.firebaseReady) {
      const localItems = getLocalMyReports();
      setReportBadgeVisual(countUnreadReplies(localItems));
      return;
    }
    const key = currentScopeKey();
    if (myReportsCache.scopeKey === key && myReportsCache.items.length > 0) {
      setReportBadgeVisual(countUnreadReplies(myReportsCache.items));
      return;
    }
    setReportBadgeVisual(0);
  }

  function getLocalMyReports() {
    const all = getLS(LS_KEYS.reportsLocal, []);
    if (!Array.isArray(all)) return [];
    const mid = state.memberProfile?.id || '';
    const filtered = all.filter((r) => {
      if (!r) return false;
      if (mid && r.reporterMemberId === mid) return true;
      if (!r.reporterMemberId && (r.reporterUid === 'local' || !r.reporterUid)) return true;
      if (r.reporterUid === 'local') return true;
      return false;
    });
    filtered.sort((a, b) => (Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0)));
    return filtered;
  }

  function markHasSentReport(newItem) {
    const st = loadReplyState();
    st.hasSent = true;
    saveReplyState(st);
    const key = currentScopeKey();
    if (myReportsCache.scopeKey !== key) {
      myReportsCache = { items: [], ts: 0, scopeKey: key };
    }
    if (newItem && newItem.id) {
      myReportsCache.items = [newItem, ...myReportsCache.items.filter((x) => x.id !== newItem.id)];
      myReportsCache.ts = Date.now();
    }
  }

  // -----------------------------------------------------------------------
  // 作品／討論文章檢舉彈窗（#report-modal）
  // -----------------------------------------------------------------------
  function openReportModal(type, targetId, targetTitle) {
    if (!requireMemberLogin('回報問題或檢舉')) return;
    currentReportTarget = {
      type: type === 'post' ? 'post' : 'work',
      id: String(targetId || ''),
      title: String(targetTitle || targetId || '')
    };

    const badge = document.getElementById('rp-target-badge');
    const titleEl = document.getElementById('rp-target-title');
    const select = document.getElementById('rp-reason');
    const detail = document.getElementById('rp-detail');

    if (badge) badge.textContent = currentReportTarget.type === 'post' ? '討論文章檢舉' : '應援作品回報';
    if (titleEl) titleEl.textContent = currentReportTarget.title;
    if (detail) detail.value = '';

    const reasons = currentReportTarget.type === 'post' ? POST_REPORT_REASONS : WORK_REPORT_REASONS;
    if (select) {
      select.innerHTML = reasons.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');
    }

    document.getElementById('report-modal')?.classList.remove('hidden');
    refreshIcons();
  }

  function closeReportModal() {
    document.getElementById('report-modal')?.classList.add('hidden');
  }

  async function submitReport(e) {
    e.preventDefault();
    if (!requireMemberLogin('送出回報')) return;
    if (!currentReportTarget.id) return;

    const cd = checkCooldown('report_submit', SITE_OPTIONS.COOLDOWN_REPORT_SEC);
    if (!cd.allowed) {
      showToast(`回報太頻繁，請等待 ${cd.remaining} 秒後再試`);
      return;
    }

    const reason = (document.getElementById('rp-reason')?.value || '').trim();
    const detail = (document.getElementById('rp-detail')?.value || '').trim();
    if (!reason) return;

    const btn = document.getElementById('rp-submit-btn');
    if (btn) { btn.disabled = true; btn.textContent = '送出中...'; }

    const reporterName = state.memberProfile?.name || 'UAENA';
    const reporterMemberId = state.memberProfile?.id || '';
    const nowMs = Date.now();

    try {
      let createdRec;
      if (state.firebaseReady && !IS_LOCAL_MODE) {
        const docId = await createReportDoc({
          targetType: currentReportTarget.type,
          targetId: currentReportTarget.id,
          targetTitle: currentReportTarget.title,
          reason,
          detail,
          reporterName,
          reporterMemberId
        });
        createdRec = {
          id: docId,
          targetType: currentReportTarget.type,
          targetId: currentReportTarget.id,
          targetTitle: currentReportTarget.title,
          reason,
          detail,
          reporterName,
          reporterMemberId,
          reporterUid: state.currentUser?.uid || 'anon',
          status: 'open',
          createdAtMs: nowMs
        };
        const col = currentReportTarget.type === 'post' ? 'posts' : 'works';
        if (!String(currentReportTarget.id).startsWith('local-') && !String(currentReportTarget.id).startsWith('fp-local-')) {
          adjustDocCounter(col, currentReportTarget.id, 'reports', 1).catch(() => {});
        }
      } else {
        const list = getLS(LS_KEYS.reportsLocal, []);
        createdRec = {
          id: `rp-local-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          targetType: currentReportTarget.type,
          targetId: currentReportTarget.id,
          targetTitle: currentReportTarget.title,
          reason,
          detail,
          reporterName,
          reporterMemberId,
          reporterUid: 'local',
          status: 'open',
          createdAtMs: nowMs
        };
        list.unshift(createdRec);
        if (!setLS(LS_KEYS.reportsLocal, list)) {
          throw new Error('瀏覽器本地儲存空間已滿，無法送出回報');
        }
        state.reportsList = list;
      }

      markHasSentReport(createdRec);
      recordCooldown('report_submit');
      closeReportModal();
      showToast('已送出回報！之後可於右下角「回報 → 我的回報紀錄」查看站長回信', 'success');
    } catch (err) {
      console.error('Submit report failed:', err);
      const msg = err?.code === 'permission-denied'
        ? '回報送出失敗（permission-denied），請確認是否已重新登入或通知站長檢查規則'
        : (err?.message || '送出回報失敗，請稍後再試');
      showToast(msg, 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '送出回報'; }
    }
  }

  // -----------------------------------------------------------------------
  // 全站回報與「我的回報紀錄／管理員回信」（#site-feedback-modal）
  // -----------------------------------------------------------------------
  function switchFeedbackTab(tab) {
    activeFeedbackTab = tab === 'history' ? 'history' : 'form';
    const isHistory = activeFeedbackTab === 'history';
    const btnForm = document.getElementById('sf-tab-form');
    const btnHist = document.getElementById('sf-tab-history');
    const formPane = document.getElementById('site-feedback-form');
    const histPane = document.getElementById('sf-history-pane');

    if (btnForm) {
      btnForm.classList.toggle('bg-white', !isHistory);
      btnForm.classList.toggle('shadow-sm', !isHistory);
      btnForm.style.color = !isHistory ? 'var(--secondary)' : 'var(--text-muted)';
      btnForm.style.fontWeight = !isHistory ? '700' : '600';
    }
    if (btnHist) {
      btnHist.classList.toggle('bg-white', isHistory);
      btnHist.classList.toggle('shadow-sm', isHistory);
      btnHist.style.color = isHistory ? 'var(--secondary)' : 'var(--text-muted)';
      btnHist.style.fontWeight = isHistory ? '700' : '600';
    }
    formPane?.classList.toggle('hidden', isHistory);
    histPane?.classList.toggle('hidden', !isHistory);

    if (isHistory) {
      loadMyReportsList(false);
    }
  }

  function openSiteFeedbackModal(initialTab) {
    const contactEl = document.getElementById('sf-contact');
    if (contactEl && !contactEl.value && state.memberProfile?.name) {
      contactEl.value = state.memberProfile.name;
    }
    document.getElementById('site-feedback-modal')?.classList.remove('hidden');

    let targetTab = initialTab;
    if (!targetTab) {
      const items = (!IS_LOCAL_MODE && state.firebaseReady && myReportsCache.scopeKey === currentScopeKey())
        ? myReportsCache.items
        : getLocalMyReports();
      targetTab = countUnreadReplies(items) > 0 ? 'history' : 'form';
    }
    switchFeedbackTab(targetTab);
    refreshIcons();
  }

  function closeSiteFeedbackModal() {
    activeMyReportsReqId += 1;
    document.getElementById('site-feedback-modal')?.classList.add('hidden');
  }

  async function submitSiteFeedback(e) {
    e.preventDefault();
    const cd = checkCooldown('site_feedback', SITE_OPTIONS.COOLDOWN_REPORT_SEC);
    if (!cd.allowed) {
      showToast(`送出太頻繁，請等待 ${cd.remaining} 秒後再試`);
      return;
    }

    const reason = (document.getElementById('sf-reason')?.value || '其他問題').trim();
    const contact = (document.getElementById('sf-contact')?.value || '').trim();
    const detail = (document.getElementById('sf-detail')?.value || '').trim();
    if (!detail) {
      showToast('請填寫回報內容', 'error');
      return;
    }

    const btn = document.getElementById('sf-submit-btn');
    if (btn) { btn.disabled = true; btn.textContent = '送出中...'; }

    const reporterName = contact || state.memberProfile?.name || '匿名 UAENA';
    const reporterMemberId = state.memberProfile?.id || '';
    const nowMs = Date.now();

    try {
      let createdRec;
      if (state.firebaseReady && !IS_LOCAL_MODE) {
        const docId = await createReportDoc({
          targetType: 'site',
          targetId: 'site',
          targetTitle: `全站回報：${reason}`,
          reason,
          detail,
          reporterName,
          reporterMemberId
        });
        createdRec = {
          id: docId,
          targetType: 'site',
          targetId: 'site',
          targetTitle: `全站回報：${reason}`,
          reason,
          detail,
          reporterName,
          reporterMemberId,
          reporterUid: state.currentUser?.uid || 'anon',
          status: 'open',
          createdAtMs: nowMs
        };
      } else {
        const list = getLS(LS_KEYS.reportsLocal, []);
        createdRec = {
          id: `rp-local-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          targetType: 'site',
          targetId: 'site',
          targetTitle: `全站回報：${reason}`,
          reason,
          detail,
          reporterName,
          reporterMemberId,
          reporterUid: 'local',
          status: 'open',
          createdAtMs: nowMs
        };
        list.unshift(createdRec);
        if (!setLS(LS_KEYS.reportsLocal, list)) {
          throw new Error('瀏覽器本地儲存空間已滿，無法送出回報');
        }
        state.reportsList = list;
      }

      markHasSentReport(createdRec);
      recordCooldown('site_feedback');

      const detailEl = document.getElementById('sf-detail');
      const cntEl = document.getElementById('sf-detail-count');
      if (detailEl) detailEl.value = '';
      if (cntEl) cntEl.textContent = '0 / 500';

      showToast('已送出回報給管理員！可在此查看站長回信', 'success');
      switchFeedbackTab('history');
    } catch (err) {
      console.error('Submit site feedback failed:', err);
      const msg = err?.code === 'permission-denied'
        ? '送出失敗（permission-denied），請確認是否已重新登入或通知站長發布最新 firestore.rules'
        : (err?.message || '送出失敗，請稍後再試');
      showToast(msg, 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '送出回報'; }
    }
  }

  function renderMyReportsList(items, errorMsg = '') {
    const wrap = document.getElementById('sf-history-list');
    const sumEl = document.getElementById('sf-history-summary');
    const markBtn = document.getElementById('sf-mark-read-btn');
    if (!wrap) return;

    if (errorMsg) {
      if (sumEl) sumEl.textContent = '讀取失敗';
      markBtn?.classList.add('hidden');
      wrap.innerHTML = `<div class="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">${escapeHtml(errorMsg)}</div>`;
      return;
    }

    const list = (Array.isArray(items) ? items : []).slice(0, MY_REPORTS_MAX_SHOW);
    const st = loadReplyState();
    const seenMap = getSeenMap(st);
    const unreadCount = list.filter((r) => isReplyUnread(r, seenMap)).length;

    if (sumEl) {
      if (list.length === 0) sumEl.textContent = '目前尚無回報紀錄';
      else if (unreadCount > 0) sumEl.textContent = `共 ${list.length} 筆（${unreadCount} 則新回信）`;
      else sumEl.textContent = `共 ${list.length} 筆紀錄`;
    }
    markBtn?.classList.toggle('hidden', unreadCount === 0);

    if (list.length === 0) {
      wrap.innerHTML = `<div class="py-10 px-4 text-center space-y-2">
        <div class="w-11 h-11 rounded-2xl mx-auto flex items-center justify-center theme-soft" style="color: var(--text-muted);">
          <i data-lucide="message-circle" class="w-5 h-5"></i>
        </div>
        <p class="text-xs font-semibold" style="color: var(--secondary);">你還沒有送出過回報紀錄</p>
        <p class="text-[11px]" style="color: var(--text-muted);">送出後可以在這裡查看回報內容與站長回信。</p>
      </div>`;
      refreshIcons(wrap);
      return;
    }

    wrap.innerHTML = list.map((r) => {
      const rawType = r.targetType || 'site';
      const typeLabel = rawType === 'site' ? '全站回報' : (rawType === 'work' ? '應援作品' : '討論文章');
      const replied = hasAdminReply(r);
      const unread = isReplyUnread(r, seenMap);
      const status = r.status || 'open';
      const statusText = replied && status === 'open'
        ? '已回信'
        : (status === 'resolved' ? '已處理' : (status === 'dismissed' ? '已忽略' : '待處理'));
      const statusStyle = replied || status === 'resolved'
        ? 'background-color: #D1FAE5; color: #065F46;'
        : (status === 'dismissed' ? 'background-color: #F3F4F6; color: #4B5563;' : 'background-color: #FEF3C7; color: #92400E;');
      const cardBorder = unread ? 'border-color: rgba(147, 91, 144, 0.45); background-color: rgba(147, 91, 144, 0.04);' : 'border-color: var(--border-subtle); background-color: #FFFFFF;';

      return `
        <div class="p-3.5 rounded-2xl border space-y-2.5" style="${cardBorder}">
          <div class="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            <div class="flex flex-wrap items-center gap-1.5">
              ${unread ? '<span class="inline-block w-1.5 h-1.5 rounded-full bg-rose-500" aria-label="新回信"></span>' : ''}
              <span class="px-2 py-0.5 rounded-full font-bold" style="${statusStyle}">${statusText}</span>
              <span class="px-2 py-0.5 rounded-full font-semibold theme-soft">${typeLabel}</span>
              <span class="font-bold" style="color: var(--secondary);">${escapeHtml(r.reason || '問題回報')}</span>
            </div>
            <span style="color: var(--text-muted);">${formatRelativeTime(r.createdAtMs)}</span>
          </div>

          ${rawType !== 'site' && r.targetTitle ? `<div class="text-[11px] font-semibold truncate" style="color: var(--secondary);">對象：${escapeHtml(r.targetTitle)}</div>` : ''}

          <div class="rounded-xl p-2.5 theme-soft text-xs space-y-0.5">
            <div class="text-[10px] font-bold" style="color: var(--text-muted);">你的回報內容</div>
            <p class="whitespace-pre-line break-words leading-relaxed" style="color: var(--text-main);">${escapeHtml(r.detail || '（無補充說明）')}</p>
          </div>

          ${replied ? `
            <div class="rounded-xl p-2.5 border text-xs space-y-1" style="background-color: #F0FDF4; border-color: #BBF7D0;">
              <div class="flex items-center justify-between gap-2 text-[10px]">
                <span class="font-bold text-emerald-800 inline-flex items-center gap-1">
                  <i data-lucide="reply" class="w-3 h-3"></i>管理員回信${unread ? ' <span class="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[9px] font-bold">新</span>' : ''}
                </span>
                <span class="text-emerald-700/80">${r.adminReplyAtMs ? formatDateTime(r.adminReplyAtMs) : ''}</span>
              </div>
              <p class="whitespace-pre-line break-words leading-relaxed text-emerald-950">${escapeHtml(r.adminReply)}</p>
            </div>
          ` : `
            <div class="text-[11px]" style="color: var(--text-muted);">站長尚未回信，處理後會在這裡顯示回覆內容。</div>
          `}
        </div>
      `;
    }).join('');
    refreshIcons(wrap);
  }

  async function loadMyReportsList(force = false) {
    const wrap = document.getElementById('sf-history-list');
    const sumEl = document.getElementById('sf-history-summary');
    if (!wrap) return;

    const reqId = ++activeMyReportsReqId;

    if (IS_LOCAL_MODE || !state.firebaseReady) {
      const items = getLocalMyReports();
      renderMyReportsList(items);
      setReportBadgeVisual(countUnreadReplies(items));
      return;
    }

    const st = loadReplyState();
    const key = currentScopeKey();
    // 未登入且本裝置從未送出過回報：直接顯示空狀態（省去 Auth 與 Firestore 讀取）
    if (!force && !st.hasSent && !state.memberProfile?.id) {
      renderMyReportsList([]);
      setReportBadgeVisual(0);
      return;
    }

    if (!force && myReportsCache.scopeKey === key && myReportsCache.ts && (Date.now() - myReportsCache.ts) < MY_REPORTS_CACHE_TTL_MS) {
      renderMyReportsList(myReportsCache.items);
      setReportBadgeVisual(countUnreadReplies(myReportsCache.items));
      return;
    }

    if (sumEl) sumEl.textContent = '載入中...';
    wrap.innerHTML = `<p class="text-xs py-10 text-center" style="color: var(--text-muted);">正在讀取你的回報與回信...</p>`;

    try {
      const items = await fetchMyReportsOnce(state.memberProfile?.id || '');
      myReportsCache = { items, ts: Date.now(), scopeKey: key };
      const freshSt = loadReplyState();
      freshSt.lastCheckMs = Date.now();
      if (items.length > 0) freshSt.hasSent = true;
      // 自動清理已不存在的回報已讀時間戳，避免 localStorage 膨脹
      const validIds = new Set(items.map((x) => x.id));
      const oldSeen = getSeenMap(freshSt);
      const cleanSeen = {};
      Object.entries(oldSeen).forEach(([rid, ts]) => {
        if (validIds.has(rid)) cleanSeen[rid] = ts;
      });
      freshSt.seenReplyAtMs[key] = cleanSeen;
      saveReplyState(freshSt);

      if (reqId !== activeMyReportsReqId) return;
      renderMyReportsList(items);
      setReportBadgeVisual(countUnreadReplies(items));
    } catch (err) {
      console.warn('loadMyReportsList failed:', err);
      if (reqId !== activeMyReportsReqId) return;
      const msg = err?.code === 'permission-denied'
        ? '目前雲端權限尚未開放讀取本人回報紀錄，請站長至 Firebase Console 發布最新版 firestore.rules 後再按「更新」。'
        : '暫時無法讀取回報紀錄，請稍後再按「更新」重試。';
      renderMyReportsList([], msg);
    }
  }

  async function refreshMyReports() {
    const now = Date.now();
    if (now - lastMyReportsRefreshMs < MY_REPORTS_REFRESH_COOLDOWN_MS) {
      showToast('剛剛才更新過，請稍候再試');
      return;
    }
    lastMyReportsRefreshMs = now;
    const btn = document.getElementById('sf-history-refresh-btn');
    if (btn) btn.disabled = true;
    try {
      await loadMyReportsList(true);
      showToast('已更新回報紀錄！', 'success');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function markAllReportRepliesRead() {
    const items = (!IS_LOCAL_MODE && state.firebaseReady && myReportsCache.scopeKey === currentScopeKey())
      ? myReportsCache.items
      : getLocalMyReports();
    const st = loadReplyState();
    const seenMap = { ...getSeenMap(st) };
    items.forEach((r) => {
      if (hasAdminReply(r) && r.id) {
        seenMap[r.id] = Math.max(Number(seenMap[r.id] || 0), Number(r.adminReplyAtMs || 1));
      }
    });
    setSeenMap(st, seenMap);
    renderMyReportsList(items);
    setReportBadgeVisual(0);
    showToast('已將站長回信標記為已讀', 'success');
  }

  // 啟動背景檢查（僅限「本裝置確實曾送出過回報」且超過 5 分鐘 TTL；一般訪客 0 讀取）
  async function checkReportRepliesOnLoad() {
    if (IS_LOCAL_MODE || !state.firebaseReady) {
      syncReportReplyBadge();
      return;
    }
    const st = loadReplyState();
    if (!st.hasSent) {
      setReportBadgeVisual(0);
      return;
    }
    if (st.lastCheckMs && (Date.now() - st.lastCheckMs) < MY_REPORTS_BG_CHECK_TTL_MS) {
      return;
    }
    try {
      const items = await fetchMyReportsOnce(state.memberProfile?.id || '');
      const key = currentScopeKey();
      myReportsCache = { items, ts: Date.now(), scopeKey: key };
      const freshSt = loadReplyState();
      freshSt.lastCheckMs = Date.now();
      saveReplyState(freshSt);
      setReportBadgeVisual(countUnreadReplies(items));
    } catch (err) {
      console.warn('checkReportRepliesOnLoad skipped:', err?.code || err);
    }
  }

  window.openReportModal = openReportModal;
  window.closeReportModal = closeReportModal;
  window.submitReport = submitReport;
  window.openSiteFeedbackModal = openSiteFeedbackModal;
  window.closeSiteFeedbackModal = closeSiteFeedbackModal;
  window.submitSiteFeedback = submitSiteFeedback;
  window.switchFeedbackTab = switchFeedbackTab;
  window.refreshMyReports = refreshMyReports;
  window.markAllReportRepliesRead = markAllReportRepliesRead;

  _mods.report = {
    openReportModal,
    closeReportModal,
    submitReport,
    openSiteFeedbackModal,
    closeSiteFeedbackModal,
    submitSiteFeedback,
    switchFeedbackTab,
    syncReportReplyBadge,
    checkReportRepliesOnLoad
  };
})();
