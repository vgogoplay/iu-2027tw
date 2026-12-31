// =========================================================================
// 訪客模式與會員系統：僅填名稱註冊 → 配發 1 組固定備用碼（可重複使用） → 登入 → 會員中心
// 同時支援 file:// 本地測試模式（localStorage）與 Firebase 正式雲端模式（members + member_codes）
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const {
    state,
    LS_KEYS,
    IS_LOCAL_MODE,
    getLS,
    setLS,
    escapeHtml,
    escapeAttrJs,
    copyText,
    refreshIcons,
    showToast,
    isMemberLoggedIn,
    isOwnerOfRecord,
    validateNickname,
    checkNicknameInput,
    sha256Hex,
    normalizeBackupCode,
    hashBackupCode,
    generateBackupCode
  } = _mods.state;
  const {
    checkMemberCodeExistsCloud,
    createMemberCloud,
    loginMemberWithCodeCloud,
    getMemberCloud,
    fetchMyPostsOnce
  } = _mods.firebase;

  let latestIssuedCode = '';
  let latestIssuedName = '';
  let latestIssuedTitle = '註冊成功！這是你的 5 碼備用碼';
  const generateOneCode = () => generateBackupCode(5);

  async function generateUniqueCloudCode() {
    for (let i = 0; i < 10; i += 1) {
      const code = generateOneCode();
      const codeHash = hashBackupCode(code);
      const exists = await checkMemberCodeExistsCloud(codeHash);
      if (!exists) return { code, codeHash };
    }
    const code = generateOneCode();
    return { code, codeHash: hashBackupCode(code) };
  }

  function generateUniqueLocalCode() {
    const members = getLS(LS_KEYS.membersLocal, []);
    const existing = new Set();
    members.forEach((m) => {
      if (m.codeHash) existing.add(m.codeHash);
      if (Array.isArray(m.codeHashes)) m.codeHashes.forEach((h) => existing.add(h));
    });
    for (let i = 0; i < 20; i += 1) {
      const code = generateOneCode();
      if (!existing.has(hashBackupCode(code))) return code;
    }
    return generateOneCode();
  }

  function sessionStorageKey() {
    return IS_LOCAL_MODE ? LS_KEYS.memberSessionLocal : LS_KEYS.memberSessionCloud;
  }

  function saveMemberSession(profile) {
    state.memberProfile = profile || null;
    if (profile) {
      setLS(sessionStorageKey(), profile);
    } else {
      try { localStorage.removeItem(sessionStorageKey()); } catch {}
    }
  }

  function loadMemberSession() {
    const saved = getLS(sessionStorageKey(), null);
    if (saved && saved.id && saved.name) {
      state.memberProfile = saved;
    } else {
      state.memberProfile = null;
    }
    return state.memberProfile;
  }

  const MEMBER_REFRESH_TTL_MS = 60 * 60 * 1000; // 1 小時內不重複打雲端 getMemberCloud()

  async function refreshMemberSessionFromStore(force = false) {
    if (!state.memberProfile?.id) return;
    if (IS_LOCAL_MODE || !state.firebaseReady) {
      const members = getLS(LS_KEYS.membersLocal, []);
      const found = members.find((m) => m.id === state.memberProfile.id);
      if (found) {
        saveMemberSession({
          id: found.id,
          name: found.name,
          backupCode: String(found.backupCode || state.memberProfile.backupCode || ''),
          totalCodes: 1,
          codeGen: found.codeGen || 1,
          createdAtMs: found.createdAtMs || Date.now()
        });
      }
      return;
    }
    const lastTs = Number(getLS(LS_KEYS.memberRefreshedAt, 0) || 0);
    if (!force && lastTs && (Date.now() - lastTs) < MEMBER_REFRESH_TTL_MS) {
      return;
    }
    const remote = await getMemberCloud(state.memberProfile.id);
    if (remote) {
      saveMemberSession({
        ...remote,
        backupCode: remote.backupCode || String(state.memberProfile.backupCode || '')
      });
      setLS(LS_KEYS.memberRefreshedAt, Date.now());
    }
  }

  function isCloudMemberMode() {
    return !IS_LOCAL_MODE && state.firebaseReady;
  }

  // 更新頂部會員狀態、訪客橫幅、上傳頁鎖定畫面
  function syncMemberUI() {
    const logged = isMemberLoggedIn();
    const hdrBtn = document.getElementById('header-member-btn');
    const hdrText = document.getElementById('header-member-label');
    const hdrIcon = document.getElementById('header-member-icon');

    if (hdrBtn && hdrText) {
      if (state.memberProfile) {
        hdrText.textContent = state.memberProfile.name;
        hdrBtn.title = `會員中心：${state.memberProfile.name}`;
        hdrBtn.className = 'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold theme-surface hover:opacity-90 transition shrink-0 max-w-[140px]';
        if (hdrIcon) hdrIcon.setAttribute('data-lucide', 'user-check');
      } else {
        hdrText.textContent = '登入 / 註冊';
        hdrBtn.title = '登入或註冊會員';
        hdrBtn.className = 'flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold btn-primary shadow-sm shrink-0';
        if (hdrIcon) hdrIcon.setAttribute('data-lucide', 'log-in');
      }
    }

    // 上傳分頁：訪客顯示引導登入卡片，會員／站長顯示表單
    const upGuest = document.getElementById('upload-guest-gate');
    const upGrid = document.getElementById('upload-form-grid');
    if (upGuest && upGrid) {
      upGuest.classList.toggle('hidden', logged);
      upGrid.classList.toggle('hidden', !logged);
    }

    // 討論區留言列：訪客隱藏輸入框並顯示提示；會員固定帶入自身名稱（不可修改、不匿名）
    const cmGuest = document.getElementById('pm-comment-guest-bar');
    const cmForm = document.getElementById('pm-comment-fields');
    if (cmGuest && cmForm) {
      cmGuest.classList.toggle('hidden', logged);
      cmForm.classList.toggle('hidden', !logged);
    }
    const cmNickDisp = document.getElementById('cm-nickname-display');
    if (cmNickDisp) {
      cmNickDisp.textContent = state.memberProfile?.name || '--';
    }
    // 上傳應援作品「創作者名稱」：自動帶入會員註冊名稱並維持唯讀鎖定
    syncLockedCreatorField('f-creator', 'f-creator-hint', state.currentTab === 'upload');
    if (_mods.gallery && typeof _mods.gallery.syncNotifBadge === 'function') {
      _mods.gallery.syncNotifBadge();
    }

    refreshIcons();
  }

  function syncLockedCreatorField(inputId, hintId, updatePreview = false) {
    const el = document.getElementById(inputId);
    if (!el) return;
    const memberName = String(state.memberProfile?.name || '').trim();
    const fallbackName = state.isAdmin ? (el.value.trim() || '站長') : '';
    const lockedName = memberName || fallbackName;
    el.readOnly = true;
    el.setAttribute('aria-readonly', 'true');
    el.value = lockedName;
    const hint = document.getElementById(hintId);
    if (hint) {
      hint.textContent = memberName
        ? '已自動帶入會員註冊名稱（鎖定唯讀）'
        : (state.isAdmin ? '目前為站長身分（鎖定唯讀）' : '登入後自動帶入會員註冊名稱');
      hint.style.color = 'var(--text-muted)';
      hint.classList.remove('font-semibold');
    }
    if (updatePreview && typeof window.updateLivePreview === 'function') {
      window.updateLivePreview();
    }
  }

  function validateRequiredTrimField(inputId, label, event) {
    const el = document.getElementById(inputId);
    if (!el) return true;
    const val = String(el.value || '').trim();
    if (!val) {
      event.preventDefault();
      event.stopImmediatePropagation();
      el.value = '';
      showToast(`請填寫${label}`, 'error');
      try { el.focus(); } catch {}
      return false;
    }
    return true;
  }

  function initWorkCreatorLocksAndValidation() {
    const uploadForm = document.getElementById('upload-form');
    if (uploadForm && !uploadForm.dataset.creatorLockBound) {
      uploadForm.dataset.creatorLockBound = '1';
      uploadForm.addEventListener('submit', (e) => {
        syncLockedCreatorField('f-creator', 'f-creator-hint', false);
        if (!validateRequiredTrimField('f-title', '作品名稱', e)) return;
        if (!validateRequiredTrimField('f-creator', '創作者名稱', e)) return;
        if (!validateRequiredTrimField('f-handle', 'Threads / IG 帳號', e)) return;
      }, true);
      uploadForm.addEventListener('reset', () => {
        setTimeout(() => {
          syncLockedCreatorField('f-creator', 'f-creator-hint', state.currentTab === 'upload');
        }, 0);
      });
    }

    const editForm = document.getElementById('user-edit-work-form');
    if (editForm && !editForm.dataset.creatorLockBound) {
      editForm.dataset.creatorLockBound = '1';
      editForm.addEventListener('submit', (e) => {
        syncLockedCreatorField('uew-creator', 'uew-creator-hint', false);
        if (!validateRequiredTrimField('uew-title', '作品名稱', e)) return;
        if (!validateRequiredTrimField('uew-creator', '創作者名稱', e)) return;
        if (!validateRequiredTrimField('uew-handle', 'Threads / IG 帳號', e)) return;
      }, true);
    }

    // 編輯彈窗開啟時（微任務晚於 gallery.js 填值），強制鎖回會員註冊名稱，避免舊資料空白或手動竄改
    const editModal = document.getElementById('user-edit-work-modal');
    if (editModal && !editModal.dataset.creatorObserverBound && typeof MutationObserver === 'function') {
      editModal.dataset.creatorObserverBound = '1';
      const obs = new MutationObserver(() => {
        if (!editModal.classList.contains('hidden')) {
          syncLockedCreatorField('uew-creator', 'uew-creator-hint', false);
        }
      });
      obs.observe(editModal, { attributes: true, attributeFilter: ['class'] });
    }
  }

  function requireMemberLogin(actionLabel = '使用此功能', defaultTab = 'register') {
    if (isMemberLoggedIn()) return true;
    showToast(`目前為訪客模式，請先登入或註冊後再${actionLabel}`);
    openMemberAuthModal(defaultTab);
    return false;
  }

  function handleHeaderMemberClick() {
    if (state.memberProfile) {
      openMemberCenterModal();
    } else {
      openMemberAuthModal('register');
    }
  }

  function openMemberAuthModal(tab = 'register') {
    switchMemberAuthTab(tab === 'login' ? 'login' : 'register');
    document.getElementById('member-codes-view')?.classList.add('hidden');
    document.getElementById('member-auth-tabs-wrap')?.classList.remove('hidden');
    const errEl = document.getElementById('member-auth-error');
    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
    document.getElementById('member-auth-modal')?.classList.remove('hidden');
    refreshIcons();
  }

  function closeMemberAuthModal() {
    document.getElementById('member-auth-modal')?.classList.add('hidden');
  }

  function switchMemberAuthTab(tab) {
    const isReg = tab === 'register';
    document.getElementById('member-register-form')?.classList.toggle('hidden', !isReg);
    document.getElementById('member-login-form')?.classList.toggle('hidden', isReg);
    const tReg = document.getElementById('ma-tab-register');
    const tLog = document.getElementById('ma-tab-login');
    if (tReg && tLog) {
      tReg.className = isReg
        ? 'flex-1 py-2 rounded-xl text-xs font-bold bg-white shadow-sm'
        : 'flex-1 py-2 rounded-xl text-xs font-semibold opacity-70 hover:opacity-100';
      tReg.style.color = isReg ? 'var(--secondary)' : 'var(--text-muted)';
      tLog.className = !isReg
        ? 'flex-1 py-2 rounded-xl text-xs font-bold bg-white shadow-sm'
        : 'flex-1 py-2 rounded-xl text-xs font-semibold opacity-70 hover:opacity-100';
      tLog.style.color = !isReg ? 'var(--secondary)' : 'var(--text-muted)';
    }
    const errEl = document.getElementById('member-auth-error');
    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
  }

  function showIssuedBackupCodes(code, name, title) {
    latestIssuedCode = String(code || '');
    latestIssuedName = name || '';
    latestIssuedTitle = title || '註冊成功！這是你的 5 碼備用碼';

    document.getElementById('member-auth-tabs-wrap')?.classList.add('hidden');
    document.getElementById('member-register-form')?.classList.add('hidden');
    document.getElementById('member-login-form')?.classList.add('hidden');
    const view = document.getElementById('member-codes-view');
    view?.classList.remove('hidden');

    const titleEl = document.getElementById('mc-issued-title');
    if (titleEl) titleEl.textContent = latestIssuedTitle;
    const nameEl = document.getElementById('mc-issued-name');
    if (nameEl) nameEl.textContent = latestIssuedName;
    const listEl = document.getElementById('mc-codes-grid');
    if (listEl) {
      listEl.innerHTML = `
        <div class="flex flex-col items-center justify-center gap-2 px-4 py-4 rounded-2xl bg-white border-2 text-center" style="border-color: var(--primary);">
          <span class="text-[11px] font-semibold" style="color: var(--text-muted);">你的 5 碼備用碼（可重複登入）</span>
          <span class="font-mono-code font-extrabold text-2xl tracking-widest" style="color: var(--secondary);">${escapeHtml(latestIssuedCode)}</span>
        </div>
      `;
    }

    document.getElementById('member-center-modal')?.classList.add('hidden');
    document.getElementById('member-auth-modal')?.classList.remove('hidden');
    refreshIcons();
  }

  function showAuthErr(msg) {
    const errEl = document.getElementById('member-auth-error');
    if (errEl) {
      errEl.textContent = msg;
      errEl.classList.remove('hidden');
    }
  }

  async function handleMemberRegister(e) {
    e.preventDefault();
    const input = document.getElementById('reg-name');
    const nameCheck = validateNickname(input?.value || '', { required: true, label: '名稱' });
    if (!nameCheck.ok) {
      showAuthErr(nameCheck.message);
      checkNicknameInput('reg-name', 'reg-name-hint');
      input?.focus();
      return;
    }
    const name = nameCheck.value;

    const btn = document.getElementById('reg-submit-btn');
    if (btn) { btn.disabled = true; btn.textContent = '建立中...'; }
    try {
      const memberId = `m_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      let code;
      let codeHash;
      let profile;
      if (isCloudMemberMode()) {
        const gen = await generateUniqueCloudCode();
        code = gen.code;
        codeHash = gen.codeHash;
        profile = await createMemberCloud({ memberId, name, backupCode: code, codeHash });
      } else {
        code = generateUniqueLocalCode();
        codeHash = hashBackupCode(code);
        const members = getLS(LS_KEYS.membersLocal, []);
        const nowMs = Date.now();
        const rec = {
          id: memberId,
          name,
          backupCode: code,
          codeHash,
          totalCodes: 1,
          codeGen: 1,
          createdAtMs: nowMs,
          updatedAtMs: nowMs
        };
        members.push(rec);
        setLS(LS_KEYS.membersLocal, members);
        profile = { id: memberId, name, backupCode: code, totalCodes: 1, codeGen: 1, createdAtMs: nowMs };
      }

      saveMemberSession(profile);
      setLS(LS_KEYS.memberRefreshedAt, Date.now());
      if (input) input.value = '';
      checkNicknameInput('reg-name', 'reg-name-hint');
      syncMemberUI();
      notifyAuthStateChanged();
      showIssuedBackupCodes(code, name, '註冊成功！已自動生成你的 5 碼備用碼');
      showToast(`歡迎加入，${name}！已自動生成備用碼：${code}`, 'success');
    } catch (err) {
      console.error('Member register failed:', err);
      const msg = err?.code === 'permission-denied'
        ? '雲端資料庫尚未允許會員註冊，請站長先至 Firebase Console → Firestore Database → Rules 貼上最新 firestore.rules 並 Publish。'
        : (err?.message || '註冊失敗，請稍後再試');
      showAuthErr(msg);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '保存並生成 5 碼備用碼'; }
    }
  }

  async function handleMemberLogin(e) {
    e.preventDefault();
    const input = document.getElementById('login-backup-code');
    const norm = normalizeBackupCode(input?.value || '');
    if (norm.length < 5) {
      showAuthErr('請輸入有效的 5 碼備用碼！');
      return;
    }

    const btn = document.getElementById('login-submit-btn');
    if (btn) { btn.disabled = true; btn.textContent = '驗證中...'; }
    try {
      const codeHash = hashBackupCode(norm);
      let profile;
      if (isCloudMemberMode()) {
        profile = await loginMemberWithCodeCloud(codeHash, norm);
      } else {
        const members = getLS(LS_KEYS.membersLocal, []);
        const target = members.find((m) => m.codeHash === codeHash || (Array.isArray(m.codeHashes) && m.codeHashes.includes(codeHash)));
        if (!target) {
          throw new Error('找不到此備用碼，請確認輸入是否正確。');
        }
        // 固定備用碼可重複使用，登入時不刪除／不失效
        if (!target.backupCode) target.backupCode = norm;
        target.updatedAtMs = Date.now();
        setLS(LS_KEYS.membersLocal, members);
        profile = {
          id: target.id,
          name: target.name,
          backupCode: String(target.backupCode || norm),
          totalCodes: 1,
          codeGen: target.codeGen || 1,
          createdAtMs: target.createdAtMs || Date.now()
        };
      }

      saveMemberSession(profile);
      setLS(LS_KEYS.memberRefreshedAt, Date.now());
      if (input) input.value = '';
      closeMemberAuthModal();
      syncMemberUI();
      notifyAuthStateChanged();
      showToast(`歡迎回來，${profile.name}！`, 'success');
    } catch (err) {
      console.error('Member login failed:', err);
      const msg = err?.code === 'permission-denied'
        ? '雲端資料庫權限尚未開放備用碼驗證，請站長確認已發布最新 firestore.rules。'
        : (err?.message || '備用碼驗證失敗，請再試一次。');
      showAuthErr(msg);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '驗證並登入'; }
    }
  }

  async function copySingleBackupCode(code) {
    await copyText(code);
    showToast(`已複製備用碼：${code}`, 'success');
  }

  async function copyCurrentBackupCode() {
    const code = String(state.memberProfile?.backupCode || '').trim();
    if (!code) return;
    await copyText(code);
    showToast(`已複製備用碼：${code}`, 'success');
  }

  async function copyAllBackupCodes() {
    if (!latestIssuedCode) return;
    await copyText(latestIssuedCode);
    showToast(`已複製 5 碼備用碼：${latestIssuedCode}`, 'success');
  }

  function downloadBackupCodesTxt() {
    if (!latestIssuedCode) return;
    const text = `2027 IU〈A Known Person〉高雄場・台北場 · 應援 ibon 共享站\n會員名稱：${latestIssuedName}\n產生時間：${new Date().toLocaleString('zh-TW')}\n\n你的 5 碼備用碼（可重複使用）：\n${latestIssuedCode}\n\n請妥善保存此檔案。之後也可在「會員中心 → 備用碼狀態」查看與複製。\n`;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `IU2027_備用碼_${(latestIssuedName || 'member').replace(/[\\/:*?"<>|]/g, '_')}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('已下載備用碼文字檔！', 'success');
  }

  function finishBackupCodesStep() {
    closeMemberAuthModal();
    if (state.currentTab === 'upload' && typeof window.updateLivePreview === 'function') {
      window.updateLivePreview();
    }
    showToast('已完成設定，開始使用完整功能吧！', 'success');
  }

  // 會員中心
  let memberPostsLoadedForId = '';
  function openMemberCenterModal() {
    if (!state.memberProfile) {
      openMemberAuthModal('login');
      return;
    }
    renderMemberCenter();
    document.getElementById('member-center-modal')?.classList.remove('hidden');
    refreshIcons();
    const mp = state.memberProfile;
    const refreshMemberView = () => {
      const modal = document.getElementById('member-center-modal');
      if (modal && !modal.classList.contains('hidden')) renderMemberCenter();
    };
    const loadPostsTask = (_mods.main && typeof _mods.main.ensureForumPostsLoaded === 'function')
      ? _mods.main.ensureForumPostsLoaded(false).catch(() => {})
      : Promise.resolve();
    loadPostsTask.then(() => {
      refreshMemberView();
      if (mp?.id && !IS_LOCAL_MODE && state.firebaseReady && !state.forumAllLoaded && memberPostsLoadedForId !== mp.id && typeof fetchMyPostsOnce === 'function') {
        fetchMyPostsOnce(mp.id).then((mine) => {
          memberPostsLoadedForId = mp.id;
          if (!Array.isArray(mine) || !mine.length) return;
          const map = new Map();
          (state.forumRemotePosts || []).forEach((x) => { if (x?.id) map.set(x.id, x); });
          mine.forEach((x) => { if (x?.id) map.set(x.id, x); });
          state.forumRemotePosts = Array.from(map.values());
          if (_mods.forum && typeof _mods.forum.refreshForumAll === 'function') _mods.forum.refreshForumAll();
          else state.forumAllPosts = state.forumRemotePosts.slice();
          refreshMemberView();
        }).catch(() => {});
      }
    });
  }

  function closeMemberCenterModal() {
    document.getElementById('member-center-modal')?.classList.add('hidden');
  }

  function renderMemberCenter() {
    const p = state.memberProfile;
    if (!p) return;
    const nameDisplay = document.getElementById('mc-display-name');
    if (nameDisplay) nameDisplay.textContent = p.name || '--';
    const codeText = String(p.backupCode || '').trim();
    const remainEl = document.getElementById('mc-remaining-codes');
    const copyCurrentBtn = document.getElementById('mc-copy-current-code-btn');
    if (remainEl) {
      remainEl.textContent = codeText || '--';
      remainEl.className = 'font-mono-code text-base font-extrabold tracking-widest text-[#128050]';
    }
    copyCurrentBtn?.classList.toggle('hidden', !codeText);

    const myWorks = state.allItems.filter((w) => isOwnerOfRecord(w));
    const myPosts = state.forumAllPosts.filter((post) => isOwnerOfRecord(post));

    const wCountEl = document.getElementById('mc-my-works-count');
    if (wCountEl) wCountEl.textContent = String(myWorks.length);
    const pCountEl = document.getElementById('mc-my-posts-count');
    if (pCountEl) pCountEl.textContent = String(myPosts.length);

    const worksWrap = document.getElementById('mc-my-works-list');
    if (worksWrap) {
      worksWrap.innerHTML = myWorks.length === 0
        ? `<p class="text-xs py-2" style="color: var(--text-muted);">尚未上傳任何應援作品</p>`
        : myWorks.map((w) => `
          <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl theme-soft text-xs">
            <span class="truncate font-semibold" style="color: var(--secondary);">${escapeHtml(w.title || '未命名應援作品')}</span>
            <button type="button" onclick="closeMemberCenterModal(); openUserEditWorkModal('${escapeAttrJs(w.id)}')" class="shrink-0 px-2.5 py-1 rounded-lg bg-white border font-bold hover:bg-gray-50" style="border-color: var(--primary); color: var(--primary);">編輯</button>
          </div>
        `).join('');
    }

    const postsWrap = document.getElementById('mc-my-posts-list');
    if (postsWrap) {
      postsWrap.innerHTML = myPosts.length === 0
        ? `<p class="text-xs py-2" style="color: var(--text-muted);">尚未發表任何討論文章</p>`
        : myPosts.map((post) => `
          <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl theme-soft text-xs">
            <span class="truncate font-semibold" style="color: var(--secondary);">${escapeHtml(post.title)}</span>
            <button type="button" onclick="closeMemberCenterModal(); switchTab('forum'); openEditOwnPost('${escapeAttrJs(post.id)}')" class="shrink-0 px-2.5 py-1 rounded-lg bg-white border font-bold hover:bg-gray-50" style="border-color: var(--primary); color: var(--primary);">編輯</button>
          </div>
        `).join('');
    }
  }

  function logoutMember() {
    memberPostsLoadedForId = '';
    saveMemberSession(null);
    try { localStorage.removeItem(LS_KEYS.memberRefreshedAt); } catch {}
    closeMemberCenterModal();
    syncMemberUI();
    notifyAuthStateChanged();
    showToast('已登出會員，目前已切換回訪客模式');
  }

  function notifyAuthStateChanged() {
    if (_mods.gallery && typeof _mods.gallery.applyFilters === 'function') _mods.gallery.applyFilters();
    if (_mods.forum && typeof _mods.forum.renderForumFeed === 'function') {
      _mods.forum.renderForumBoards();
      _mods.forum.renderForumFeed();
    }
    if (state.currentDetailItemId && _mods.gallery && typeof _mods.gallery.openDetailModal === 'function') {
      _mods.gallery.openDetailModal(state.currentDetailItemId);
    }
    if (state.currentPostId && _mods.forum && typeof _mods.forum.renderCurrentPostModal === 'function') {
      _mods.forum.renderCurrentPostModal();
    }
  }

  initWorkCreatorLocksAndValidation();

  window.handleHeaderMemberClick = handleHeaderMemberClick;
  window.openMemberAuthModal = openMemberAuthModal;
  window.closeMemberAuthModal = closeMemberAuthModal;
  window.switchMemberAuthTab = switchMemberAuthTab;
  window.handleMemberRegister = handleMemberRegister;
  window.handleMemberLogin = handleMemberLogin;
  window.copySingleBackupCode = copySingleBackupCode;
  window.copyCurrentBackupCode = copyCurrentBackupCode;
  window.copyAllBackupCodes = copyAllBackupCodes;
  window.downloadBackupCodesTxt = downloadBackupCodesTxt;
  window.finishBackupCodesStep = finishBackupCodesStep;
  window.openMemberCenterModal = openMemberCenterModal;
  window.closeMemberCenterModal = closeMemberCenterModal;
  window.logoutMember = logoutMember;

  _mods.member = {
    loadMemberSession,
    refreshMemberSessionFromStore,
    syncMemberUI,
    requireMemberLogin,
    openMemberAuthModal,
    closeMemberAuthModal,
    openMemberCenterModal,
    closeMemberCenterModal,
    notifyAuthStateChanged,
    sha256Hex
  };
})();
