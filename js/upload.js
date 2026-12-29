// =========================================================================
// 上傳作品表單、圖片拖曳與壓縮最佳化、即時卡片預覽與防洗版冷卻
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const { EMPTY_IMAGE_PLACEHOLDER } = _mods.seedData;
  const { state, LS_KEYS, SITE_OPTIONS, getLS, setLS, showToast, compressImage, validateNickname, checkNicknameInput, isUploadsBlocked, checkCooldown, recordCooldown, refreshIcons, safeHttpUrl } = _mods.state;
  const { requireMemberLogin } = _mods.member;
  const { createWorkDoc, uploadImageIfEnabled } = _mods.firebase;
  const { buildCardHTML, mergeAndRender } = _mods.gallery;

let uploadMainBase64 = '';
let uploadQrBase64 = '';

function getCheckedSettings() {
  return [...document.querySelectorAll('.setting-chip input:checked')].map((el) => el.value);
}

async function processSelectedFile(file, type) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    showToast('請選擇 JPG、PNG 或 WebP 格式的圖片檔案', 'error');
    return;
  }
  try {
    // 預留總文件空間（Firestore 單筆文件上限 1 MiB）
    const maxW = type === 'main' ? 960 : 560;
    const maxChars = type === 'main' ? 540000 : 210000;
    const dataUrl = await compressImage(file, maxW, 0.78, maxChars);
    const kb = Math.round((dataUrl.length * 0.75) / 1024);

    if (type === 'main') {
      uploadMainBase64 = dataUrl;
      document.getElementById('main-upload-placeholder')?.classList.add('hidden');
      document.getElementById('main-upload-preview-wrap')?.classList.remove('hidden');
      const thumb = document.getElementById('main-upload-thumb');
      if (thumb) thumb.src = dataUrl;
      const info = document.getElementById('main-upload-info');
      if (info) info.textContent = `圖片已壓縮完成（約 ${kb} KB），點擊可更換`;
      updateLivePreview();
    } else {
      uploadQrBase64 = dataUrl;
      const status = document.getElementById('qr-upload-status');
      if (status) {
        status.textContent = `已上傳 ${file.name}（約 ${kb} KB）`;
        status.style.color = 'var(--ibon-green)';
      }
    }
    showToast('圖片最佳化處理完成！', 'success');
  } catch {
    showToast('圖片讀取失敗，請更換其他 JPG/PNG/WebP 檔案', 'error');
  }
}

async function handleImageFile(event, type) {
  const file = event.target?.files?.[0];
  await processSelectedFile(file, type);
}

function initUploadDropzone() {
  const dz = document.getElementById('dropzone-main');
  if (!dz || dz.dataset.bound === '1') return;
  dz.dataset.bound = '1';

  ['dragenter', 'dragover'].forEach((evt) => {
    dz.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dz.classList.add('dropzone-dragover');
    });
  });

  ['dragleave', 'drop'].forEach((evt) => {
    dz.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dz.classList.remove('dropzone-dragover');
    });
  });

  dz.addEventListener('drop', async (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) await processSelectedFile(file, 'main');
  });
}

function toggleShareMode() {
  const mode = document.querySelector('input[name="shareMode"]:checked')?.value || 'ibon';
  document.getElementById('ibon-fields-wrap')?.classList.toggle('hidden', mode !== 'ibon');
  updateLivePreview();
}

function toggleExpiryMode() {
  const mode = document.querySelector('input[name="expiryMode"]:checked')?.value || 'unlimited';
  document.getElementById('f-expiry-date')?.classList.toggle('hidden', mode !== 'date');
  updateLivePreview();
}

function updateLivePreview() {
  const container = document.getElementById('live-preview-container');
  if (!container) return;

  const shareMode = document.querySelector('input[name="shareMode"]:checked')?.value || 'ibon';
  const expiryMode = document.querySelector('input[name="expiryMode"]:checked')?.value || 'unlimited';
  const mockItem = {
    id: 'preview',
    title: document.getElementById('f-title')?.value || '未命名應援作品',
    creator: document.getElementById('f-creator')?.value || state.memberProfile?.name || '匿名 UAENA',
    handle: document.getElementById('f-handle')?.value || '',
    category: document.getElementById('f-category')?.value || '票夾',
    session: document.getElementById('f-session')?.value || '高雄雙日通用',
    version: document.getElementById('f-version')?.value || '',
    shareMode,
    ibonCode: document.getElementById('f-ibon-code')?.value || '',
    expiryMode,
    expiryDate: document.getElementById('f-expiry-date')?.value || '',
    settings: getCheckedSettings(),
    notes: document.getElementById('f-notes')?.value || '尚未填寫備註說明',
    promoUrl: safeHttpUrl(document.getElementById('f-promo-url')?.value || ''),
    imageUrl: uploadMainBase64 || EMPTY_IMAGE_PLACEHOLDER,
    likes: 0,
    copies: 0
  };
  container.innerHTML = buildCardHTML(mockItem, true);
  refreshIcons();
}

async function handleUploadSubmit(e) {
  e.preventDefault();

  if (!requireMemberLogin('上傳作品')) return;

  if (isUploadsBlocked()) {
    showToast('站長目前已暫停開放新增作品，請稍後再試', 'error');
    return;
  }

  const creatorCheck = validateNickname(document.getElementById('f-creator')?.value || '', { required: false, label: '創作者暱稱' });
  if (!creatorCheck.ok) {
    showToast(creatorCheck.message, 'error');
    checkNicknameInput('f-creator', 'f-creator-hint');
    document.getElementById('f-creator')?.focus();
    return;
  }

  const cd = checkCooldown('work_upload', SITE_OPTIONS.COOLDOWN_WORK_SEC);
  if (!cd.allowed) {
    showToast(`操作太頻繁，請等待 ${cd.remaining} 秒後再發布作品`);
    return;
  }

  const shareMode = document.querySelector('input[name="shareMode"]:checked')?.value || 'ibon';
  const ibonCode = (document.getElementById('f-ibon-code')?.value || '').trim().toUpperCase();
  const expiryMode = document.querySelector('input[name="expiryMode"]:checked')?.value || 'unlimited';
  const expiryDate = document.getElementById('f-expiry-date')?.value || '';

  const btn = document.getElementById('submit-upload-btn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '發布中...';
  }

  try {
    const finalImageUrl = uploadMainBase64
      ? await uploadImageIfEnabled(uploadMainBase64, 'works', 'work')
      : '';
    const finalQrUrl = shareMode === 'ibon' && uploadQrBase64
      ? await uploadImageIfEnabled(uploadQrBase64, 'qrcodes', 'qr')
      : '';

    const newWork = {
      title: (document.getElementById('f-title')?.value || '').trim(),
      creator: (document.getElementById('f-creator')?.value || '').trim(),
      handle: (document.getElementById('f-handle')?.value || '').trim(),
      category: document.getElementById('f-category')?.value || '票夾',
      session: document.getElementById('f-session')?.value || '高雄雙日通用',
      version: (document.getElementById('f-version')?.value || '').trim(),
      shareMode,
      ibonCode: shareMode === 'ibon' ? ibonCode : '',
      fileName: (document.getElementById('f-filename')?.value || '').trim(),
      expiryMode: shareMode === 'ibon' ? expiryMode : 'unlimited',
      expiryDate: shareMode === 'ibon' && expiryMode === 'date' ? expiryDate : '',
      settings: getCheckedSettings(),
      notes: (document.getElementById('f-notes')?.value || '').trim(),
      promoUrl: safeHttpUrl(document.getElementById('f-promo-url')?.value || ''),
      memberId: state.memberProfile?.id || '',
      allowDownload: true,
      imageUrl: finalImageUrl,
      qrUrl: finalQrUrl
    };

    if (state.firebaseReady) {
      await createWorkDoc(newWork);
    } else {
      const localList = getLS(LS_KEYS.fallbackItems, []);
      localList.unshift({
        id: `local-${Date.now()}`,
        ...newWork,
        pinned: false,
        expired: false,
        likes: 0,
        copies: 0,
        commentsCount: 0,
        reports: 0,
        authorUid: 'local',
        createdAtMs: Date.now()
      });
      if (!setLS(LS_KEYS.fallbackItems, localList)) {
        throw new Error('瀏覽器本地儲存空間已滿，請先點「清空本地資料」或換較小的圖片');
      }
      state.remoteItems = localList;
      mergeAndRender();
    }

    recordCooldown('work_upload');

    document.getElementById('upload-form')?.reset();
    checkNicknameInput('f-creator', 'f-creator-hint');
    uploadMainBase64 = '';
    uploadQrBase64 = '';
    document.getElementById('main-upload-placeholder')?.classList.remove('hidden');
    document.getElementById('main-upload-preview-wrap')?.classList.add('hidden');
    document.getElementById('ibon-fields-wrap')?.classList.remove('hidden');
    document.getElementById('f-expiry-date')?.classList.add('hidden');
    const qrStatus = document.getElementById('qr-upload-status');
    if (qrStatus) {
      qrStatus.textContent = '尚未上傳';
      qrStatus.style.color = 'var(--text-muted)';
    }

    showToast('作品發布成功！感謝你為 UAENA 的應援 💛', 'success');
    if (typeof window.switchTab === 'function') window.switchTab('gallery');
  } catch (err) {
    console.error('Upload work failed:', err);
    const msg = err?.code === 'permission-denied'
      ? '權限不足或目前已暫停上傳，請確認 Firebase 安全規則與網路狀態'
      : (err?.message?.includes('5 MB') ? err.message : '發布失敗，可能是圖片體積過大，請換張較小的圖片再試');
    showToast(msg, 'error');
  } finally {
    if (btn) {
      btn.disabled = isUploadsBlocked();
      btn.innerHTML = `<i data-lucide="send" class="w-4 h-4"></i>發布至應援共享牆`;
      refreshIcons();
    }
  }
}

window.handleImageFile = handleImageFile;
window.toggleShareMode = toggleShareMode;
window.toggleExpiryMode = toggleExpiryMode;
window.updateLivePreview = updateLivePreview;
window.handleUploadSubmit = handleUploadSubmit;

  _mods.upload = { handleImageFile, initUploadDropzone, toggleShareMode, toggleExpiryMode, updateLivePreview, handleUploadSubmit };
})();
