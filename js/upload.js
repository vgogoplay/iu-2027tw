// =========================================================================
// 上傳作品表單、圖片拖曳與壓縮最佳化、即時卡片預覽與防洗版冷卻
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});
  const { EMPTY_IMAGE_PLACEHOLDER } = _mods.seedData;
  const { state, LS_KEYS, SITE_OPTIONS, getLS, setLS, showToast, compressImage, validateNickname, checkNicknameInput, isUploadsBlocked, checkCooldown, recordCooldown, refreshIcons, debounce, safeHttpUrl } = _mods.state;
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
    // 降低 Base64 圖片體積以節省 Firestore 每月 10 GiB 傳出流量（並預留文件空間）
    const maxW = type === 'main' ? 800 : 480;
    const maxChars = type === 'main' ? 300000 : 150000;
    const quality = type === 'main' ? 0.72 : 0.75;
    const dataUrl = await compressImage(file, maxW, quality, maxChars);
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

function isTicketHolderCategory(category) {
  return String(category || '票夾') === '票夾';
}

function toggleUploadCategoryFields() {
  const category = document.getElementById('f-category')?.value || '票夾';
  const isTicket = isTicketHolderCategory(category);
  document.getElementById('upload-share-section')?.classList.toggle('hidden', !isTicket);
  document.getElementById('upload-print-settings-section')?.classList.toggle('hidden', !isTicket);
  const hint = document.getElementById('f-category-hint');
  if (hint) {
    hint.textContent = isTicket
      ? '目前為「票夾」：可選填下方分享方式（ibon 取件編號／期限／QR Code）與建議列印設定。'
      : `目前為「${category}」：不用填寫分享方式與建議列印設定，直接上傳圖片與填寫說明即可。`;
  }
  if (isTicket) {
    const shareMode = document.querySelector('input[name="shareMode"]:checked')?.value || 'ibon';
    document.getElementById('ibon-fields-wrap')?.classList.toggle('hidden', shareMode !== 'ibon');
    const expiryMode = document.querySelector('input[name="expiryMode"]:checked')?.value || 'unlimited';
    document.getElementById('f-expiry-date')?.classList.toggle('hidden', expiryMode !== 'date');
  }
  updateLivePreview();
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

  const category = document.getElementById('f-category')?.value || '票夾';
  const isTicket = isTicketHolderCategory(category);
  const shareMode = isTicket ? (document.querySelector('input[name="shareMode"]:checked')?.value || 'ibon') : 'download';
  const expiryMode = (isTicket && shareMode === 'ibon') ? (document.querySelector('input[name="expiryMode"]:checked')?.value || 'unlimited') : 'unlimited';
  const mockItem = {
    id: 'preview',
    title: document.getElementById('f-title')?.value || '未命名應援作品',
    creator: document.getElementById('f-creator')?.value || state.memberProfile?.name || '匿名 UAENA',
    handle: document.getElementById('f-handle')?.value || '',
    category,
    session: document.getElementById('f-session')?.value || '全場通用',
    version: document.getElementById('f-version')?.value || '',
    shareMode,
    ibonCode: (isTicket && shareMode === 'ibon') ? (document.getElementById('f-ibon-code')?.value || '') : '',
    expiryMode,
    expiryDate: (isTicket && shareMode === 'ibon' && expiryMode === 'date') ? (document.getElementById('f-expiry-date')?.value || '') : '',
    settings: isTicket ? getCheckedSettings() : [],
    notes: document.getElementById('f-notes')?.value || '尚未填寫文案說明',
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

  const notesVal = (document.getElementById('f-notes')?.value || '').trim();
  if (!notesVal) {
    showToast('請填寫如何領取／發放等文案說明（必填）', 'error');
    document.getElementById('f-notes')?.focus();
    return;
  }

  const cd = checkCooldown('work_upload', SITE_OPTIONS.COOLDOWN_WORK_SEC);
  if (!cd.allowed) {
    showToast(`操作太頻繁，請等待 ${cd.remaining} 秒後再發布作品`);
    return;
  }

  const category = document.getElementById('f-category')?.value || '票夾';
  const isTicket = isTicketHolderCategory(category);
  const shareMode = isTicket ? (document.querySelector('input[name="shareMode"]:checked')?.value || 'ibon') : 'download';
  const ibonCode = (isTicket && shareMode === 'ibon') ? (document.getElementById('f-ibon-code')?.value || '').trim().toUpperCase() : '';
  const expiryMode = (isTicket && shareMode === 'ibon') ? (document.querySelector('input[name="expiryMode"]:checked')?.value || 'unlimited') : 'unlimited';
  const expiryDate = (isTicket && shareMode === 'ibon' && expiryMode === 'date') ? (document.getElementById('f-expiry-date')?.value || '') : '';

  const btn = document.getElementById('submit-upload-btn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '發布中...';
  }

  try {
    const finalImageUrl = uploadMainBase64
      ? await uploadImageIfEnabled(uploadMainBase64, 'works', 'work')
      : '';
    const finalQrUrl = (isTicket && shareMode === 'ibon' && uploadQrBase64)
      ? await uploadImageIfEnabled(uploadQrBase64, 'qrcodes', 'qr')
      : '';

    const newWork = {
      title: (document.getElementById('f-title')?.value || '').trim(),
      creator: (document.getElementById('f-creator')?.value || '').trim(),
      handle: (document.getElementById('f-handle')?.value || '').trim(),
      category,
      session: document.getElementById('f-session')?.value || '全場通用',
      version: (document.getElementById('f-version')?.value || '').trim(),
      shareMode,
      ibonCode,
      fileName: isTicket ? (document.getElementById('f-filename')?.value || '').trim() : '',
      expiryMode,
      expiryDate,
      settings: isTicket ? getCheckedSettings() : [],
      notes: notesVal,
      promoUrl: safeHttpUrl(document.getElementById('f-promo-url')?.value || ''),
      memberId: state.memberProfile?.id || '',
      allowDownload: true,
      imageUrl: finalImageUrl,
      qrUrl: finalQrUrl
    };

    if (state.firebaseReady) {
      const createdId = await createWorkDoc(newWork);
      state.remoteItems = [
        {
          id: createdId,
          ...newWork,
          pinned: false,
          expired: false,
          likes: 0,
          copies: 0,
          commentsCount: 0,
          reports: 0,
          authorUid: state.currentUser?.uid || 'anon',
          createdAtMs: Date.now()
        },
        ...state.remoteItems
      ];
      mergeAndRender();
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
    toggleUploadCategoryFields();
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
window.toggleUploadCategoryFields = toggleUploadCategoryFields;
window.toggleShareMode = toggleShareMode;
window.toggleExpiryMode = toggleExpiryMode;
const debouncedUpdateLivePreview = debounce(updateLivePreview, 180);
window.updateLivePreview = updateLivePreview;
window.debouncedUpdateLivePreview = debouncedUpdateLivePreview;
window.handleUploadSubmit = handleUploadSubmit;

  _mods.upload = { handleImageFile, initUploadDropzone, toggleUploadCategoryFields, toggleShareMode, toggleExpiryMode, updateLivePreview, debouncedUpdateLivePreview, handleUploadSubmit };
})();
