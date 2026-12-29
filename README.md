# 2027 IU〈A Known Person〉高雄場 · 應援 ibon 共享站（16 檔完整包・雙擊即測）

此壓縮包為**免打包工具、免本地伺服器**版本（傳統 `<script>` 依序載入 + `window.IU_MODULES`），**解壓縮後直接雙擊 `index.html` 即可在 `file://` 本地測試**，也能直接覆蓋上傳至 **GitHub Pages**（`vgogoplay/iu-2027-kh`）。

* **地端直接開啟測試**：雙擊 `index.html`（前台）或 `admin.html`（站長後台）
* **前台正式網址**：`https://vgogoplay.github.io/iu-2027-kh/`
* **站長後台正式網址**：`https://vgogoplay.github.io/iu-2027-kh/admin.html`

---

## 本次更新重點

1. **訪客模式 + 名稱註冊配發 5 組備用碼**（`js/member.js`）：
   * 未登入訪客僅能瀏覽作品、閱讀文章／留言、查看教學與點擊宣傳連結；上傳、編輯、複製編號、下載圖片、加入／查看列印清單、按讚、收藏、留言、發文與檢舉皆需先登入。
   * 註冊頁只要填寫**名稱**，保存後立即配發 **5 組備用碼**（可一鍵複製全部或下載 `.txt`）；後續可用任一組未使用的備用碼登入（每組使用後自動失效）。
   * 登入後點擊頂部名稱可開啟「會員中心」，支援修改顯示名稱、重新產生 5 組新備用碼、查看／快速編輯自己的作品與文章、登出。
2. **討論區調整**：
   * 發文彈窗移除 `匿名 UAENA / 使用卡稱／暱稱` 切換，改為單一 **「暱稱」** 輸入框自行填寫（預填會員名稱）。
   * 刪除 `快速範本：`（實測心得、揪團格式、交易防雷提醒）與 `話題標籤`。
   * 發文者本人可於文章彈窗或會員中心 **「編輯」自己的文章**。
   * 文章留言區移除 `我是原PO` 與 `場次標籤（可選）`（原 PO 標記改為系統自動判斷）。
   * 移除右側欄 `高雄世運倒數` 與左側欄 `熱門話題標籤`。
3. **共享牆調整**：
   * 創作者本人可於作品詳情彈窗或會員中心 **「編輯作品」**（包含圖片、QR Code、所有欄位與宣傳網址）。
   * 上傳作品與編輯表單新增選填欄位 **「宣傳自己的文章」**（輸入網址），並顯示於卡片與詳情彈窗。
4. **移除主題切換**：刪除 `Ver.1 Green` / `Ver.2 White` 切換按鈕，統一固定使用暖紙森林橘棕配色。
5. **附上新版 `firestore.rules`**：新增 `members`、`member_codes` 與作者編輯自身 `works` / `posts` 權限。

---

## 正式雲端環境啟用提醒（重要）

部署到 GitHub Pages 後，請站長務必打開 **Firebase Console → Firestore Database → Rules**，將壓縮包內的 **`firestore.rules`** 全文複製貼上覆蓋並按 **`Publish`**，正式站的會員註冊、備用碼登入與作者自行編輯文章／作品才會生效。

（本地雙擊 `file://` 測試模式純用瀏覽器 `localStorage`，不需等待 Rules 發布即可直接測試全部流程！）

---

## 檔案清單（共 16 檔）

| 檔案路徑 | 用途 |
| :--- | :--- |
| `index.html` | 前台主頁（訪客列、會員登入／註冊／備用碼／中心彈窗、作者編輯作品彈窗） |
| `admin.html` | 獨立站長管理後台（正式站未登入僅顯示精簡登入卡片，已加宣傳文章欄位） |
| `config.js` | Firebase 公開設定與 `ENV_MODE: 'auto'` / `USE_STORAGE: false` |
| `firestore.rules` | **新版雲端安全規則**（請貼至 Firebase Console → Rules 並 Publish） |
| `README.md` | 本說明與部署步驟 |
| `css/styles.css` | 全站暖紙質感樣式 |
| `js/seed-data.js` | 分類、看板、預設公告與無圖佔位圖（已清空範例） |
| `js/state.js` | 共用狀態、`IS_LOCAL_MODE`、`safeHttpUrl`、`isMemberLoggedIn`、`isOwnerOfRecord` |
| `js/firebase.js` | 動態載入 Firebase 11.6.1、頂層集合 CRUD、會員備用碼與作者編輯方法 |
| `js/member.js` | **新增**：訪客模式控管、名稱註冊→5 組備用碼、純 JS SHA-256、會員中心 |
| `js/gallery.js` | 應援牆、宣傳文章外連、詳情彈窗、純原圖下載、作者編輯作品彈窗 |
| `js/upload.js` | 全選填上傳表單（含宣傳文章網址欄位）與即時預覽 |
| `js/forum.js` | 討論區（已移除倒數／標籤／範本）、文章作者編輯、留言區精簡 |
| `js/admin.js` | 前台檢舉彈窗、站長登入、本地測試站長切換與內建管理分頁 |
| `js/admin-page.js` | 獨立站長後台 `admin.html` 完整邏輯（含宣傳文章欄位） |
| `js/main.js` | 固定配色、分頁路由、啟動會員狀態與本地測試列控制 |

---

## 免指令覆蓋上傳 GitHub 步驟

1. 先解壓縮 ZIP 檔，打開 `iu-2027-kh-site` 資料夾。
2. 打開儲存庫 `https://github.com/vgogoplay/iu-2027-kh`（確認分支為 **`main`**），點 **`Add file` → `Upload files`**。
3. 選取網站需要的 **6 個項目**：`index.html`、`admin.html`、`config.js`、`README.md`、`css` 資料夾、`js` 資料夾（`firestore.rules` 用來複製貼到 Firebase Console，不上傳到 GitHub 也不影響）。
4. 確認路徑正確後點 **`Commit changes`**，等 1～2 分鐘部署完成並按 `Ctrl+Shift+R` / `Cmd+Shift+R` 強制重新整理。
