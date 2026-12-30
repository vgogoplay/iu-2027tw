# 2027 IU〈A Known Person〉高雄場・台北場 · 應援 ibon 共享站

前後台同儲存庫整合版（GitHub Pages：`vgogoplay/iu-2027tw` + Firebase Spark 免費方案）。

* **前台（`index.html`）**：公開瀏覽與會員互動介面，不含任何後台入口或路由。
* **後台（`admin.html`）**：獨立管理頁面（已加入 `noindex, nofollow` 與網站圖示），需通過 Firebase Auth 站長 Email／密碼與 `firestore.rules` 的 `isAdmin()` UID 驗證。若要進一步隱藏網址，可自行將 `admin.html` 改名為隨機檔名（並刪除原本的 `admin.html`）。

## 本版優化重點（v42）

* **v42 快取優先、零常駐監聽與精簡內嵌圖示**
  * **IndexedDB 快取優先（重整零流量）**：`fetchWorksOnce()` 與 `fetchPostsOnce()` 改為優先讀取 `getDocsFromCache()`（5 分鐘 TTL），短時間內重新整理網頁直接本機秒開（0 讀取、0 傳出流量）；點擊「更新」按鈕時則強制向伺服器同步最新資料。
  * **純瀏覽訪客延遲載入 Auth**：前台開啟時僅載入 `firebase-app` + `firebase-firestore` 立即抓取作品，不再強制下載 `firebase-auth.js` 或建立一次性匿名帳號；唯有已登入會員或執行按讚、留言、上傳、回報、登入／註冊等操作時才透過 `ensureSignedIn()` 按需驗證。
  * **單篇留言改單次讀取＋2 分鐘記憶體快取**：作品與討論區留言改由 `fetchWorkCommentsOnce()`／`fetchPostCommentsOnce()` 搭配 2 分鐘記憶體 `Map` 快取（前台全程 **0 個常駐快照監聽器**），重複開關同一篇留言秒開零讀取，留言區標題旁附「更新」按鈕可隨時拉取最新回覆。
  * **移除外部 Lucide CDN（精簡 60 圖示內嵌）**：新增本地 `js/icons.js`（僅包含全站前後台實際使用之 60 個 SVG 圖示，約 10 KB），完全移除 `unpkg.com/lucide@latest` 外部依賴與整包腳本解析，並修復會員登入狀態切換時頂部圖示即時更新。
  * **CPU 減負、後台分批渲染與死碼清理**：`js/state.js` 改用單例快取 `Intl.DateTimeFormat` 與 60 秒台灣日期快取；後台作品／文章／留言／會員列表新增每批 **30 筆**「載入更多」；清理 `js/main.js`、`js/firebase.js`、`js/seed-data.js`、`js/state.js` 內未再使用的死碼與匯出。
* **v41 流量止血、延遲載入與渲染減負**
  * **前台改單次讀取（快照監聽器歸零）**：`site_config/public` 改單次 `getDoc` 搭配 10 分鐘 `sessionStorage` 快取；`works` 與 `posts` 改單次 `getDocs`（徹底消除按讚／複製編號時把 Base64 圖片重推給全員的廣播流量），並於應援牆與討論區加上「更新」手動重整鈕（3 秒防連點）；新發布作品／文章會立即同步進本機畫面。
  * **討論區延遲載入與分批渲染**：訪客未切入討論區（或會員中心／`#post=` 連結）時完全不拉取 `posts`；討論區新增每批 **15 篇**「載入更多文章」按鈕，避免長列表吃記憶體；同時修正 v40 `updatePostCardUI()` 的容器 ID。
  * **上傳圖片優先 WebP 編碼**：`compressImage()` 自動偵測並優先以 `image/webp` 壓縮（不支援時自動退回 JPEG），再省約 25%–35% Base64 體積。
  * **背景跳過重繪與後台演算法加速**：移除 `onSiteConfig` 多餘重繪；非應援牆分頁或列印清單抽屜關閉時跳過背景 DOM 建構；後台作品／文章／會員列表改用 `Map` 一次建立統計索引（複雜度由 O(N*M) 降至 O(N+M)），`initFirebase()` 不再於後台建立重複空監聽器；後台匯出備份優先使用記憶體內現有資料（0 額外讀取），`fetchAllForBackup()` 改 `Promise.all` 並行。
  * **首屏微調**：新增 `favicon-48.png`（約 3.1 KB，取代頁籤讀取 154 KB 大圖）；Lucide CDN `<script>` 補上 `defer`；移除 Hero 圓點 `animate-pulse`；為應援卡片與討論文章加上 `content-visibility: auto`。
* **v40 深度減負與效能優化**
  * **省流量／省讀寫**：拔除討論區 `views` 瀏覽計數寫入（停止因瀏覽推播整張 Base64 附圖）；`adjustDocCounter()` 改用原子 `increment(±1)` 取代 `runTransaction`（每次互動省下 1 次讀取）；`listenWorks`／`listenPosts`／`listenReports` 改用 `Map`＋`snap.docChanges()` 增量更新；前台 `getMemberCloud()` 加上 1 小時本機節流；後台次要集合（`work_comments`／`post_comments`／`members`）改為單次讀取＋操作後即時更新（掛機監聽器從 7 個降至 4 個）。
  * **省 CPU／記憶體**：`refreshIcons()` 改為 `requestAnimationFrame` 合併批次並跳過無待渲染圖示；新增共用 `debounce()`（180ms）套用至全站 6 個搜尋框與上傳即時預覽；討論區新增 `updatePostCardUI()` 局部重繪；後台監聽渲染改為 `scheduleAdminRender()` 合併執行；`printQueue` 改為不將 Base64 圖片寫入 `localStorage`（自動瘦身舊紀錄）；`compressImage()` 改用 `URL.createObjectURL` 並於完成後歸零 `canvas` 記憶體、修正縮圖等比例；抽出共用 `sha256Hex()` 與 5 碼備用碼工具至 `js/state.js`，移除未使用的 `LS_KEYS`。
  * **首屏載入減重**：5 張底部導覽圖轉為 WebP（q=82，省 61.2% 體積）並補齊 `width`/`height`/`decoding="async"`；主視覺 `hero-bg.webp` 補齊 `fetchpriority="high"`；前後台本地 `<script>` 全數加上 `defer`；精簡 Google Fonts 未使用的字重（`Noto Serif TC` 移除 `500`、`JetBrains Mono` 改為 `600;700;800`）。
* **安全性補強（需同步發布 `firestore.rules`）**
  * `members/{memberId}` 改為僅本人（`authUid == request.auth.uid`）或站長可讀取，防堵匿名訪客讀出備用碼明碼。
  * `member_codes/{codeHash}` 禁止對既有會員新增偽造登入碼（僅限註冊新會員時透過 `writeBatch` + `getAfter()` 成對建立），並鎖定 `update` 僅限站長。
  * `works`、`work_comments`、`posts`、`post_comments`、`reports` 的 `create` 規則強制驗證 `authorUid`／`reporterUid` 與非空 `memberId` 歸屬。
  * 備用碼維持原本 **5 碼**規格（未更動長度與既有操作體驗）。
* **Firebase 流量與效能優化**
  * `js/firebase.js` 升級至啟用 IndexedDB 多頁籤本機持久化快取（上限 80 MiB），並取消前台首頁全量訂閱 `work_comments`／`post_comments`（快照監聽器從 5 個降至 3 個，點開彈窗時才載入該篇留言）。
  * Base64 上傳圖片壓縮上限調降：主圖／討論區附圖上限 `800px` / `q=0.72` / `300,000` 字元；QR Code 上限 `480px` / `q=0.75` / `150,000` 字元。
  * 靜態圖片瘦身：`favicon.png`（256 色 PNG）、`og-cover.png`（256 色 PNG）、`images/hero-bg.webp`（WebP q=82），總體減少約 61% 靜態圖體積。
  * 應援牆改為局部更新單張卡片（`updateWorkCardUI`），複製編號、按讚、加減清單與載入留言時不再整牆重繪；補齊清單與後台縮圖 `loading="lazy"`，移除隱藏彈窗背景的 `backdrop-blur`。
* **功能與舊設定修復**
  * 補回前台 `#site-announcement-bar` 全站公告橫幅（後台開啟公告即可顯示並支援關閉）。
  * `config.js` 與 `js/state.js` 同步將作品上傳冷卻設為 `3` 秒、預設網址與備份檔名統一為 `iu-2027tw`，並清理已移除的 `#hero-venue-*` DOM 更新程式。
  * `index.html` 的 `theme-color` 更新為薰衣草主色 `#935B90`；`admin.html` 看板統一改為「高雄交通住宿」（`js/admin-page.js` 相容舊資料「世運交通住宿」）。
  * `css/styles.css` 移除未使用的舊主題選擇器；統一作品詳情與卡片上的「留言」文字。

## 儲存庫整理與部署步驟

1. **上傳覆蓋本更新包（`iu-2027tw-optimize-v42.zip`）內的檔案**（路徑直接對應儲存庫根目錄）。
2. **發布最新 `firestore.rules`（必要）**：到 **Firebase Console → Firestore Database → 規則（Rules）**，貼上最新版 `firestore.rules` 全文並按 **「發布（Publish）」**。
3. **在 GitHub 儲存庫手動刪除以下舊檔／冗餘檔**：
   * `iu-ops-8k3p9x.html`（舊版高雄單場後台）
   * `images/hero-bg.jpg`（已改由 `images/hero-bg.webp` 取代）
   * `images/nav-gallery.jpg`、`images/nav-forum.jpg`、`images/nav-upload.jpg`、`images/nav-guide.jpg`、`images/nav-queue.jpg`（已改由 `.webp` 取代）
   * `.DS_Store`、`js/.DS_Store`（與任何 `__MACOSX/` 目錄）
4. 等 GitHub Pages 部署完成（約 1～2 分鐘）後強制重新整理測試。

## 目前網站檔案結構（共 25 個檔案）

| 路徑 | 說明 |
| :--- | :--- |
| `index.html` | 公開前台主頁（含主視覺、應援牆、討論區、上傳、教學、公告橫幅） |
| `admin.html` | 站長管理後台主頁（含 `noindex` 與網站圖示） |
| `config.js` | Firebase 連線設定與冷卻時間（`COOLDOWN_WORK_SEC: 3`） |
| `firestore.rules` | Firestore 安全規則（含防備用碼外洩與防偽造身分） |
| `.gitignore` | 排除 macOS／編輯器隱藏檔 |
| `README.md` | 本說明 |
| `favicon-48.png` / `favicon.png` / `og-cover.png` | 48×48 頁籤小圖、512×512 主畫面圖示與社群分享封面 |
| `css/styles.css` | 薰衣草淡紫色票主題樣式（已移除舊主題選擇器） |
| `images/hero-bg.webp` | 主視覺人像 WebP 圖（取代原 JPG） |
| `images/nav-*.webp` | 手機版底部導覽列 5 張頭像（WebP） |
| `js/icons.js` | 精簡內嵌 60 個 SVG 圖示引擎（取代 Lucide CDN） |
| `js/seed-data.js` | 分類、看板與預設設定 |
| `js/state.js` | 共用狀態、圖片壓縮預設與工具函式 |
| `js/firebase.js` | Firebase 11.6.1 封裝（多頁籤本機快取、延遲載入留言、安全登入流程） |
| `js/member.js` | 會員系統（維持 5 碼備用碼） |
| `js/gallery.js` | 應援共享牆、局部更新、作品編輯與留言編輯／刪除 |
| `js/upload.js` | 上傳作品表單（票夾專屬欄位與緊縮壓縮上限） |
| `js/forum.js` | 討論區、文章與樓層留言編輯／刪除 |
| `js/report.js` | 檢舉與全站回報彈窗 |
| `js/main.js` | 前台分頁路由與啟動入口 |
| `js/admin-page.js` | 後台邏輯（相容舊看板名稱、5 碼重設、7 集合備份） |
