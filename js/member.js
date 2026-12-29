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
    openConfirmModal
  } = _mods.state;
  const {
    checkMemberCodeExistsCloud,
    createMemberCloud,
    loginMemberWithCodeCloud,
    getMemberCloud,
    updateMemberNameCloud,
    regenerateMemberCodesCloud
  } = _mods.firebase;

  const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const HASH_PREFIX = 'iu2027:';
  let latestIssuedCode = '';
  let latestIssuedName = '';
  let latestIssuedTitle = '註冊成功！這是你的 5 碼備用碼';

  // 純 JS SHA-256（確保在 file:// 非安全上下文也能 100% 正常計算雜湊）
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

  function normalizeBackupCode(raw) {
    return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function hashBackupCode(raw) {
    return sha256Hex(HASH_PREFIX + normalizeBackupCode(raw));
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

  async function refreshMemberSessionFromStore() {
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
    const remote = await getMemberCloud(state.memberProfile.id);
    if (remote) {
      saveMemberSession({
        ...remote,
        backupCode: remote.backupCode || String(state.memberProfile.backupCode || '')
      });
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

    // 討論區留言列：訪客隱藏輸入框並顯示提示
    const cmGuest = document.getElementById('pm-comment-guest-bar');
    const cmForm = document.getElementById('pm-comment-fields');
    if (cmGuest && cmForm) {
      cmGuest.classList.toggle('hidden', logged);
      cmForm.classList.toggle('hidden', !logged);
    }

    refreshIcons();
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
    const text = `2027 IU〈A Known Person〉高雄場 · 應援 ibon 共享站\n會員名稱：${latestIssuedName}\n產生時間：${new Date().toLocaleString('zh-TW')}\n\n你的 5 碼備用碼（可重複使用）：\n${latestIssuedCode}\n\n請妥善保存此檔案。之後也可在「會員中心 → 備用碼狀態」隨時查看或重新產生。\n`;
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
  function openMemberCenterModal() {
    if (!state.memberProfile) {
      openMemberAuthModal('login');
      return;
    }
    renderMemberCenter();
    document.getElementById('member-center-modal')?.classList.remove('hidden');
    refreshIcons();
  }

  function closeMemberCenterModal() {
    document.getElementById('member-center-modal')?.classList.add('hidden');
  }

  function renderMemberCenter() {
    const p = state.memberProfile;
    if (!p) return;
    const nameInput = document.getElementById('mc-edit-name');
    if (nameInput) nameInput.value = p.name || '';
    checkNicknameInput('mc-edit-name', 'mc-edit-name-hint');
    const codeText = String(p.backupCode || '').trim();
    const remainEl = document.getElementById('mc-remaining-codes');
    const copyCurrentBtn = document.getElementById('mc-copy-current-code-btn');
    if (remainEl) {
      if (codeText) {
        remainEl.textContent = codeText;
        remainEl.className = 'font-mono-code text-base font-extrabold tracking-widest text-[#128050]';
      } else {
        remainEl.textContent = '尚未紀錄（可按下方重新產生）';
        remainEl.className = 'text-xs font-semibold text-amber-700';
      }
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

  async function saveMemberDisplayName(e) {
    e.preventDefault();
    if (!state.memberProfile) return;
    const nameCheck = validateNickname(document.getElementById('mc-edit-name')?.value || '', { required: true, label: '顯示名稱' });
    if (!nameCheck.ok) {
      showToast(nameCheck.message, 'error');
      checkNicknameInput('mc-edit-name', 'mc-edit-name-hint');
      document.getElementById('mc-edit-name')?.focus();
      return;
    }
    const newName = nameCheck.value;

    try {
      if (isCloudMemberMode()) {
        await updateMemberNameCloud(state.memberProfile.id, newName);
      } else {
        const members = getLS(LS_KEYS.membersLocal, []);
        const target = members.find((m) => m.id === state.memberProfile.id);
        if (target) {
          target.name = newName;
          target.updatedAtMs = Date.now();
          setLS(LS_KEYS.membersLocal, members);
        }
      }
      saveMemberSession({ ...state.memberProfile, name: newName });
      syncMemberUI();
      showToast('已更新會員名稱！', 'success');
    } catch (err) {
      console.error(err);
      showToast('更新名稱失敗，請稍後再試', 'error');
    }
  }

  function confirmRegenerateBackupCodes() {
    if (!state.memberProfile) return;
    openConfirmModal({
      title: '重新產生 5 碼備用碼？',
      message: '產生新的 5 碼備用碼後，原本那組舊備用碼將立即失效，請記下新產生的一組。',
      confirmText: '確認更換',
      onConfirm: async () => {
        try {
          let code;
          let codeHash;
          const nextGen = Number(state.memberProfile.codeGen || 1) + 1;

          if (isCloudMemberMode()) {
            const gen = await generateUniqueCloudCode();
            code = gen.code;
            codeHash = gen.codeHash;
            await regenerateMemberCodesCloud({
              memberId: state.memberProfile.id,
              nextCodeGen: nextGen,
              backupCode: code,
              codeHash
            });
          } else {
            code = generateUniqueLocalCode();
            codeHash = hashBackupCode(code);
            const members = getLS(LS_KEYS.membersLocal, []);
            const target = members.find((m) => m.id === state.memberProfile.id);
            if (target) {
              target.backupCode = code;
              target.codeHash = codeHash;
              delete target.codeHashes;
              target.totalCodes = 1;
              target.codeGen = nextGen;
              target.updatedAtMs = Date.now();
              setLS(LS_KEYS.membersLocal, members);
            }
          }

          saveMemberSession({ ...state.memberProfile, backupCode: code, totalCodes: 1, codeGen: nextGen });
          showIssuedBackupCodes(code, state.memberProfile.name, '已重新產生 5 碼備用碼');
          showToast(`舊備用碼已失效，新備用碼：${code}`, 'success');
        } catch (err) {
          console.error(err);
          showToast('重新產生失敗，請稍後再試', 'error');
        }
      }
    });
  }

  function logoutMember() {
    saveMemberSession(null);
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
  window.saveMemberDisplayName = saveMemberDisplayName;
  window.confirmRegenerateBackupCodes = confirmRegenerateBackupCodes;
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
