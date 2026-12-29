// =========================================================================
// 訪客模式與會員系統：僅填名稱註冊 → 配發 5 組備用碼 → 備用碼登入 → 會員中心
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
    openConfirmModal
  } = _mods.state;
  const {
    createMemberCloud,
    loginMemberWithCodeCloud,
    getMemberCloud,
    updateMemberNameCloud,
    regenerateMemberCodesCloud
  } = _mods.firebase;

  const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const HASH_PREFIX = 'iu2027:';
  let latestIssuedCodes = [];
  let latestIssuedName = '';
  let latestIssuedTitle = '註冊成功！請妥善保存這 5 組備用碼';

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
    const arr = new Uint8Array(8);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(arr);
    } else {
      for (let i = 0; i < 8; i += 1) arr[i] = Math.floor(Math.random() * 256);
    }
    let s = '';
    for (let i = 0; i < 8; i += 1) s += CODE_ALPHABET[arr[i] % CODE_ALPHABET.length];
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  }

  function generateFiveCodes() {
    const set = new Set();
    while (set.size < 5) set.add(generateOneCode());
    return [...set];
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
          remainingCodes: found.codeHashes.length,
          totalCodes: found.totalCodes || 5,
          codeGen: found.codeGen || 1,
          createdAtMs: found.createdAtMs || Date.now()
        });
      }
      return;
    }
    const remote = await getMemberCloud(state.memberProfile.id);
    if (remote) saveMemberSession(remote);
  }

  function isCloudMemberMode() {
    return !IS_LOCAL_MODE && state.firebaseReady;
  }

  // 更新頂部會員狀態、訪客橫幅、上傳頁鎖定畫面
  function syncMemberUI() {
    const logged = isMemberLoggedIn();
    const guestBanner = document.getElementById('guest-mode-banner');
    const hdrBtn = document.getElementById('header-member-btn');
    const hdrText = document.getElementById('header-member-label');
    const hdrIcon = document.getElementById('header-member-icon');

    guestBanner?.classList.toggle('hidden', logged);

    if (hdrBtn && hdrText) {
      if (state.memberProfile) {
        hdrText.textContent = state.memberProfile.name;
        hdrBtn.title = `會員中心：${state.memberProfile.name}`;
        hdrBtn.className = 'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold theme-surface hover:opacity-90 transition max-w-[140px]';
        if (hdrIcon) hdrIcon.setAttribute('data-lucide', 'user-check');
      } else if (state.isAdmin) {
        hdrText.textContent = '站長';
        hdrBtn.title = '站長已登入';
        hdrBtn.className = 'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-[#128050] text-white hover:opacity-90 transition';
        if (hdrIcon) hdrIcon.setAttribute('data-lucide', 'shield-check');
      } else {
        hdrText.textContent = '登入 / 註冊';
        hdrBtn.title = '登入或註冊會員';
        hdrBtn.className = 'flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold btn-primary shadow-sm';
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
    } else if (state.isAdmin) {
      if (typeof window.switchTab === 'function') window.switchTab('admin');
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

  function showIssuedBackupCodes(codes, name, title) {
    latestIssuedCodes = codes.slice();
    latestIssuedName = name || '';
    latestIssuedTitle = title || '註冊成功！請妥善保存這 5 組備用碼';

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
      listEl.innerHTML = codes.map((c, i) => `
        <div class="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white border font-mono-code font-extrabold text-sm tracking-wider" style="border-color: var(--border-subtle); color: var(--secondary);">
          <span class="text-[11px] font-sans font-semibold opacity-55">第 ${i + 1} 組</span>
          <span>${escapeHtml(c)}</span>
          <button type="button" onclick="copySingleBackupCode('${escapeAttrJs(c)}')" class="text-[11px] font-sans font-bold px-2 py-0.5 rounded-md theme-soft hover:opacity-80">複製</button>
        </div>
      `).join('');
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
    const name = String(input?.value || '').trim();
    if (!name) {
      showAuthErr('請輸入名稱！');
      return;
    }

    const btn = document.getElementById('reg-submit-btn');
    if (btn) { btn.disabled = true; btn.textContent = '建立中...'; }
    try {
      const codes = generateFiveCodes();
      const codeHashes = codes.map(hashBackupCode);
      const memberId = `m_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      let profile;
      if (isCloudMemberMode()) {
        profile = await createMemberCloud({ memberId, name, codeHashes });
      } else {
        const members = getLS(LS_KEYS.membersLocal, []);
        const nowMs = Date.now();
        const rec = {
          id: memberId,
          name,
          codeHashes,
          totalCodes: 5,
          remainingCodes: 5,
          codeGen: 1,
          createdAtMs: nowMs,
          updatedAtMs: nowMs
        };
        members.push(rec);
        setLS(LS_KEYS.membersLocal, members);
        profile = { id: memberId, name, remainingCodes: 5, totalCodes: 5, codeGen: 1, createdAtMs: nowMs };
      }

      saveMemberSession(profile);
      if (input) input.value = '';
      syncMemberUI();
      notifyAuthStateChanged();
      showIssuedBackupCodes(codes, name, '註冊成功！以下是你的 5 組備用碼');
      showToast(`歡迎加入，${name}！請妥善保存 5 組備用碼`, 'success');
    } catch (err) {
      console.error('Member register failed:', err);
      const msg = err?.code === 'permission-denied'
        ? '雲端資料庫尚未允許會員註冊，請站長先至 Firebase Console → Firestore Database → Rules 貼上最新 firestore.rules 並 Publish。'
        : (err?.message || '註冊失敗，請稍後再試');
      showAuthErr(msg);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '保存並產生 5 組備用碼'; }
    }
  }

  async function handleMemberLogin(e) {
    e.preventDefault();
    const input = document.getElementById('login-backup-code');
    const norm = normalizeBackupCode(input?.value || '');
    if (norm.length < 6) {
      showAuthErr('請輸入有效的備用碼！');
      return;
    }

    const btn = document.getElementById('login-submit-btn');
    if (btn) { btn.disabled = true; btn.textContent = '驗證中...'; }
    try {
      const codeHash = hashBackupCode(norm);
      let profile;
      if (isCloudMemberMode()) {
        profile = await loginMemberWithCodeCloud(codeHash);
      } else {
        const members = getLS(LS_KEYS.membersLocal, []);
        const target = members.find((m) => Array.isArray(m.codeHashes) && m.codeHashes.includes(codeHash));
        if (!target) {
          throw new Error('找不到此備用碼，或該組備用碼已被使用／失效。');
        }
        target.codeHashes = target.codeHashes.filter((h) => h !== codeHash);
        target.remainingCodes = target.codeHashes.length;
        target.updatedAtMs = Date.now();
        setLS(LS_KEYS.membersLocal, members);
        profile = {
          id: target.id,
          name: target.name,
          remainingCodes: target.remainingCodes,
          totalCodes: target.totalCodes || 5,
          codeGen: target.codeGen || 1,
          createdAtMs: target.createdAtMs || Date.now()
        };
      }

      saveMemberSession(profile);
      if (input) input.value = '';
      closeMemberAuthModal();
      syncMemberUI();
      notifyAuthStateChanged();
      showToast(`歡迎回來，${profile.name}！（剩餘 ${profile.remainingCodes} 組備用碼）`, 'success');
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

  async function copyAllBackupCodes() {
    if (!latestIssuedCodes.length) return;
    const text = `【2027 IU 高雄場應援 ibon 共享站 · 會員備用碼】\n會員名稱：${latestIssuedName}\n\n` +
      latestIssuedCodes.map((c, i) => `${i + 1}. ${c}`).join('\n') +
      `\n\n※ 每組備用碼可用於重新登入一次，請妥善保存。`;
    await copyText(text);
    showToast('已複製全部 5 組備用碼！', 'success');
  }

  function downloadBackupCodesTxt() {
    if (!latestIssuedCodes.length) return;
    const text = `2027 IU〈A Known Person〉高雄場 · 應援 ibon 共享站\n會員名稱：${latestIssuedName}\n產生時間：${new Date().toLocaleString('zh-TW')}\n\n你的 5 組登入備用碼（每組限用一次）：\n` +
      latestIssuedCodes.map((c, i) => `${i + 1}. ${c}`).join('\n') +
      `\n\n請妥善保存此檔案，若備用碼即將用完，登入後可至「會員中心」重新產生 5 組新備用碼。\n`;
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
    const remainEl = document.getElementById('mc-remaining-codes');
    if (remainEl) remainEl.textContent = `${p.remainingCodes ?? 0} / ${p.totalCodes || 5} 組`;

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
    const newName = String(document.getElementById('mc-edit-name')?.value || '').trim();
    if (!newName) { showToast('名稱不可為空白', 'error'); return; }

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
      title: '重新產生 5 組備用碼？',
      message: '產生新備用碼後，先前剩下的舊備用碼將立即全部失效，請務必保存新的一組。',
      confirmText: '確認重產',
      onConfirm: async () => {
        try {
          const codes = generateFiveCodes();
          const codeHashes = codes.map(hashBackupCode);
          const nextGen = Number(state.memberProfile.codeGen || 1) + 1;

          if (isCloudMemberMode()) {
            await regenerateMemberCodesCloud({
              memberId: state.memberProfile.id,
              nextCodeGen: nextGen,
              codeHashes
            });
          } else {
            const members = getLS(LS_KEYS.membersLocal, []);
            const target = members.find((m) => m.id === state.memberProfile.id);
            if (target) {
              target.codeHashes = codeHashes;
              target.remainingCodes = 5;
              target.totalCodes = 5;
              target.codeGen = nextGen;
              target.updatedAtMs = Date.now();
              setLS(LS_KEYS.membersLocal, members);
            }
          }

          saveMemberSession({ ...state.memberProfile, remainingCodes: 5, totalCodes: 5, codeGen: nextGen });
          showIssuedBackupCodes(codes, state.memberProfile.name, '已重新產生 5 組新備用碼');
          showToast('舊備用碼已失效，請妥善保存新備用碼！', 'success');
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
