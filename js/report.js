// =========================================================================
// 前台公開問題回報／編號失效檢舉彈窗（reports 集合・純前台，不含任何後台管理程式碼）
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const { state, LS_KEYS, SITE_OPTIONS, getLS, setLS, escapeHtml, showToast, refreshIcons, checkCooldown, recordCooldown } = _mods.state;
  const { createReportDoc, adjustDocCounter } = _mods.firebase;
  const { requireMemberLogin } = _mods.member;

  let pendingReportTarget = null;

  const REPORT_REASONS = {
    work: [
      'ibon 取件編號已過期或失效',
      '列印設定／說明資訊有誤',
      '疑似侵權／盜圖／商業營利販售',
      '其他問題'
    ],
    post: [
      '疑似詐騙／違規高價售票',
      '不實資訊／廣告洗版',
      '人身攻擊／不當內容',
      '其他問題'
    ]
  };

  function openReportModal(targetType, targetId, targetTitle) {
    if (!requireMemberLogin('提交檢舉或失效回報')) return;
    pendingReportTarget = { targetType, targetId, targetTitle };
    const badge = document.getElementById('rp-target-badge');
    const titleEl = document.getElementById('rp-target-title');
    const select = document.getElementById('rp-reason');
    const detail = document.getElementById('rp-detail');

    if (badge) badge.textContent = targetType === 'work' ? '回報應援作品' : '檢舉討論文章';
    if (titleEl) titleEl.textContent = targetTitle || targetId;
    if (select) {
      const reasons = REPORT_REASONS[targetType] || REPORT_REASONS.work;
      select.innerHTML = reasons.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');
    }
    if (detail) detail.value = '';
    document.getElementById('report-modal')?.classList.remove('hidden');
    refreshIcons();
  }

  function closeReportModal() {
    pendingReportTarget = null;
    document.getElementById('report-modal')?.classList.add('hidden');
  }

  async function submitReport(e) {
    e.preventDefault();
    if (!pendingReportTarget) return;

    const cd = checkCooldown('report_submit', SITE_OPTIONS.COOLDOWN_REPORT_SEC);
    if (!cd.allowed) {
      showToast(`請稍候 ${cd.remaining} 秒後再提交回報`);
      return;
    }

    const reason = document.getElementById('rp-reason')?.value || '其他問題';
    const detail = (document.getElementById('rp-detail')?.value || '').trim();
    const { targetType, targetId, targetTitle } = pendingReportTarget;
    const btn = document.getElementById('rp-submit-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '送出中...';
    }

    try {
      const isCloudTarget = state.firebaseReady && !String(targetId).startsWith('local-') && !String(targetId).startsWith('fp-local-');
      if (isCloudTarget) {
        await createReportDoc({
          targetType,
          targetId,
          targetTitle,
          reason,
          detail,
          reporterName: state.memberProfile?.name || '',
          reporterMemberId: state.memberProfile?.id || ''
        });
        const col = targetType === 'work' ? 'works' : 'posts';
        adjustDocCounter(col, targetId, 'reports', 1).catch(() => {});
      } else {
        const localReports = getLS(LS_KEYS.reportsLocal, []);
        localReports.unshift({
          id: `rp-local-${Date.now()}`,
          targetType,
          targetId,
          targetTitle,
          reason,
          detail,
          reporterName: state.memberProfile?.name || '',
          reporterMemberId: state.memberProfile?.id || '',
          reporterUid: 'local',
          status: 'open',
          createdAtMs: Date.now()
        });
        setLS(LS_KEYS.reportsLocal, localReports);
        state.reportsList = localReports;
      }

      recordCooldown('report_submit');
      closeReportModal();
      showToast('感謝回報！站長已收到通知並會儘快處理', 'success');
    } catch (err) {
      console.error('Report failed:', err);
      showToast('回報送出失敗，請稍後再試', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '送出回報';
      }
    }
  }

  function openSiteFeedbackModal() {
    const contactEl = document.getElementById('sf-contact');
    const detailEl = document.getElementById('sf-detail');
    const countEl = document.getElementById('sf-detail-count');
    const reasonEl = document.getElementById('sf-reason');
    if (reasonEl) reasonEl.value = '網站問題／Bug';
    if (contactEl && !contactEl.value.trim() && state.memberProfile?.name) {
      contactEl.value = state.memberProfile.name;
    }
    if (detailEl) detailEl.value = '';
    if (countEl) countEl.textContent = '0 / 500';
    document.getElementById('site-feedback-modal')?.classList.remove('hidden');
    refreshIcons();
    setTimeout(() => detailEl?.focus(), 60);
  }

  function closeSiteFeedbackModal() {
    document.getElementById('site-feedback-modal')?.classList.add('hidden');
  }

  async function submitSiteFeedback(e) {
    e.preventDefault();
    const cd = checkCooldown('report_submit', SITE_OPTIONS.COOLDOWN_REPORT_SEC);
    if (!cd.allowed) {
      showToast(`請稍候 ${cd.remaining} 秒後再送出回報`);
      return;
    }

    const reason = document.getElementById('sf-reason')?.value || '網站問題／Bug';
    const contact = (document.getElementById('sf-contact')?.value || '').trim();
    const detail = (document.getElementById('sf-detail')?.value || '').trim();
    if (!detail) {
      showToast('請先輸入回報內容', 'error');
      return;
    }

    const reporterName = contact || state.memberProfile?.name || '訪客';
    const reporterMemberId = state.memberProfile?.id || '';
    const titlePreview = detail.length > 28 ? `${detail.slice(0, 28)}…` : detail;

    const btn = document.getElementById('sf-submit-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '送出中...';
    }

    try {
      if (state.firebaseReady) {
        await createReportDoc({
          targetType: 'site',
          targetId: 'general',
          targetTitle: `全站回報：${titlePreview}`,
          reason,
          detail,
          reporterName,
          reporterMemberId
        });
      } else {
        const localReports = getLS(LS_KEYS.reportsLocal, []);
        localReports.unshift({
          id: `rp-local-${Date.now()}`,
          targetType: 'site',
          targetId: 'general',
          targetTitle: `全站回報：${titlePreview}`,
          reason,
          detail,
          reporterName,
          reporterMemberId,
          reporterUid: 'local',
          status: 'open',
          createdAtMs: Date.now()
        });
        setLS(LS_KEYS.reportsLocal, localReports);
        state.reportsList = localReports;
      }

      recordCooldown('report_submit');
      document.getElementById('site-feedback-form')?.reset();
      const countEl = document.getElementById('sf-detail-count');
      if (countEl) countEl.textContent = '0 / 500';
      closeSiteFeedbackModal();
      showToast('已送出回報！後台管理員會盡快查看', 'success');
    } catch (err) {
      console.error('Site feedback failed:', err);
      showToast('回報送出失敗，請稍後再試', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '送出回報';
      }
    }
  }

  window.openReportModal = openReportModal;
  window.closeReportModal = closeReportModal;
  window.submitReport = submitReport;
  window.openSiteFeedbackModal = openSiteFeedbackModal;
  window.closeSiteFeedbackModal = closeSiteFeedbackModal;
  window.submitSiteFeedback = submitSiteFeedback;

  _mods.report = { openReportModal, closeReportModal, submitReport, openSiteFeedbackModal, closeSiteFeedbackModal, submitSiteFeedback };
})();
