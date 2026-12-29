# 2027 IU〈A Known Person〉高雄場 · 應援 ibon 共享站（前台修復與模組化 12 檔包）

此壓縮包為**免打包工具**版本（純 HTML / CSS / 原生 ES Modules），可直接覆蓋上傳至 **GitHub Pages**（`vgogoplay/iu-2027-kh`），並完整對齊 `firestore.rules` 的頂層 6 集合。

---

## 檔案清單（共 12 檔）

| 檔案路徑 | 用途 |
| :--- | :--- |
| `index.html` | 精簡 HTML 骨架、公告橫幅、4 大分頁＋站長後台與所有彈窗 |
| `config.js` | Firebase 公開設定與 `window.IU_SITE_OPTIONS`（預設 `USE_STORAGE: false`） |
| `README.md` | 本說明與 GitHub 覆蓋上傳／驗收步驟 |
| `css/styles.css` | 雙主題色票（`Ver.1 Green` / `Ver.2 White`）、紙質感與後台／徽章樣式 |
| `js/seed-data.js` | 4 組內嵌 SVG、4 筆應援示範、8 看板、6 標籤、7 篇示範文章與留言 |
| `js/state.js` | 共用狀態、`localStorage`、安全跳脫、Toast、圖片壓縮、冷卻防洗版、確認彈窗 |
| `js/firebase.js` | Firebase 11.6.1 初始化、頂層 6 集合 CRUD、Transaction 計數、選用 Storage |
| `js/gallery.js` | 應援牆（補回缺失的 4 函式）、列印清單、詳情彈窗、QR 燈箱、PNG 備忘卡、返圖留言 |
| `js/upload.js` | 上傳表單、拖曳上傳、即時預覽、體積防護與冷卻 |
| `js/forum.js` | Dcard 三欄討論區、文章彈窗、B1/B2 樓層留言、發文彈窗、燈箱 |
| `js/admin.js` | 檢舉／失效回報、站長登入、管理後台 4 子分頁、公告開關、JSON 匯出 |
| `js/main.js` | 主題切換、2027-02-13 倒數計時、分頁路由、`#post=` 分享連結、ESC 關閉 |

---

## 免指令覆蓋上傳 GitHub 步驟（重要：保留 `css/` 與 `js/` 資料夾）

1. **先解壓縮**這個 ZIP 檔，打開裡面的 `iu-2027-kh-frontend-fixed` 資料夾，你會看到 `index.html`、`config.js`、`README.md` 與 `css/`、`js/` 兩個子資料夾。
2. 用瀏覽器打開你的 GitHub 儲存庫 `https://github.com/vgogoplay/iu-2027-kh`（確認左上角分支顯示 **`main`**）。
3. 點擊檔案列表右上方的 **`Add file`** → **`Upload files`**。
4. **框選 `iu-2027-kh-frontend-fixed` 裡面的全部 5 個項目**（`index.html`、`config.js`、`README.md`、`css` 資料夾、`js` 資料夾），**一次拖曳進 GitHub 上傳框**。
   - ⚠️ **切勿**把外層 `iu-2027-kh-frontend-fixed` 整個資料夾拖進去，否則網址會變成多一層目錄。
   - ⚠️ **也不要**只單獨拖裡面的 `.js` 檔，否則會失去 `css/` 與 `js/` 資料夾路徑導致白畫面。
5. 上傳進度跑完後，確認清單內看到 `css/styles.css` 與 `js/main.js` 等路徑完整，捲到最下方點綠色按鈕 **`Commit changes`**。
6. 等待約 1～2 分鐘讓 GitHub Pages 自動重新部署，再用**無痕視窗**打開 `https://vgogoplay.github.io/iu-2027-kh/`（或按 `Ctrl+Shift+R` / `Cmd+Shift+R` 強制重新整理）。

---

## Firebase 規則核對提醒

* **`firestore.rules`**：實查你的後台壓縮包，第 16 行已填入站長 UID **`qkI7seRgjveZ0yXT3T5mOG3CWXO2`**。請到 Firebase Console → **Firestore Database → Rules** 確認內容一致並已按下 **Publish**。
* **`storage.rules`**：目前仍為 `'REPLACE_WITH_ADMIN_UID'`。**未升級 Blaze 方案前**請保持 `config.js` 內的 `USE_STORAGE: false`；未來若啟用 Storage，再替換 UID 並 Publish，然後把 `USE_STORAGE` 改為 `true` 即可。
* **安全提醒**：`config.js` 是公開給瀏覽器連線的設定值，可放心放上 GitHub；切勿將 `firebase-adminsdk` / `serviceAccount` 私鑰 JSON 或任何密碼上傳至公開儲存庫。

---

## 上線前 3 分鐘驗收清單

1. **畫面與 Console 無報錯**：打開公開網址後按 `F12` → **Console**，確認不再出現 `applyFilters is not defined` 或 `404 Not Found`（代表 `css/`、`js/`、`config.js` 路徑全正確）。
2. **雲端連線狀態**：首頁倒數卡片右下角應顯示綠點 **`雲端同步中`**（若顯示「本機模式」，請檢查 Firebase Console 的 **Authentication → Sign-in method** 是否已啟用 **Anonymous**，以及 **Authorized domains** 是否包含 `vgogoplay.github.io`）。
3. **應援牆與上傳**：篩選／搜尋正常 → 上傳 1 筆測試作品 → 回到應援牆可立即看到 → 點開詳情按「複製編號」與送出一則返圖留言，重新整理頁面後資料仍存在。
4. **討論區**：切換「討論區」→ 測試新增貼文與 B1 樓層留言，確認可正常顯示。
5. **檢舉與站長後台**：點作品詳情內的「回報編號失效 / 檢舉」送出一筆 → 點右上角**盾牌圖示**用站長 Email／密碼登入 → 進「管理後台」確認可看到該筆回報、測試置頂／標記失效／公告橫幅開關／匯出 JSON 備份，並刪除測試資料。
