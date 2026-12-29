# 2027 IU〈A Known Person〉高雄場 · 應援 ibon 共享站（含獨立站長後台 · 14 檔包）

此壓縮包為**免打包工具**版本（純 HTML / CSS / 原生 ES Modules），可直接覆蓋上傳至 **GitHub Pages**（`vgogoplay/iu-2027-kh`），並完整對齊 `firestore.rules` 的頂層 6 集合。

* **前台公開網址**：`https://vgogoplay.github.io/iu-2027-kh/`
* **獨立站長後台網址**：`https://vgogoplay.github.io/iu-2027-kh/admin.html`

---

## 本次調整重點

0. **精簡 `/admin.html` 登入畫面**：未登入時僅顯示置中登入卡片（圖示、標題、說明、站長 Email、密碼與「安全登入雲端後台」按鈕），隱藏頂部導覽列，並移除本機預覽按鈕、分隔線、底部提醒與折疊教學區塊；登入成功後自動顯示完整管理後台與頂部導覽列。

1. **移除首頁倒數卡片**：已刪除 `Countdown to Day 1`、`距離首場開演還有`、`UTC+8 台灣時間`、倒數數字、`2027-02-13 18:30 準時見面 💛` 與 `雲端同步中` 狀態列，主視覺改為置中排版。
2. **清空所有範例資料**：共享牆（4 件示範作品）與討論區（7 篇示範文章與示範留言）均已全數移除，僅顯示實際上傳／發布之內容。
3. **上傳作品欄位全部選填**：主視覺圖片、作品名稱、創作者暱稱、ibon 取件編號、期限與聲明勾選皆已改為選填，無必填阻擋。
4. **下載圖片改為純原圖下載**：移除原本會加上邊框與文字資訊的「7-11 存圖備忘卡 PNG」產生器；點擊 **「下載圖片」** 會直接下載創作者上傳的原始圖片檔案，不添加任何額外資訊（若有上傳官方 QR Code 截圖，切換至 QR 分頁也可直接下載該張截圖）。

---

## 檔案清單（共 14 檔）

| 檔案路徑 | 用途 |
| :--- | :--- |
| `index.html` | 前台主頁（置中主視覺、應援牆、討論區、全選填上傳表單、ibon 教學、內建站長簡易分頁） |
| `admin.html` | **獨立站長管理後台**（總覽診斷、作品／文章編輯、留言審核、檢舉佇列、公告設定） |
| `config.js` | Firebase 公開設定與 `window.IU_SITE_OPTIONS`（預設 `USE_STORAGE: false`） |
| `README.md` | 本說明與 GitHub 覆蓋上傳／驗收步驟 |
| `css/styles.css` | 雙主題色票（`Ver.1 Green` / `Ver.2 White`）、紙質感與後台專用樣式 |
| `js/seed-data.js` | 分類、討論區看板、熱門標籤、預設公告與中性無圖佔位圖（已清空範例資料） |
| `js/state.js` | 共用狀態、`localStorage`、安全跳脫、Toast、圖片壓縮、冷卻防洗版、確認彈窗 |
| `js/firebase.js` | Firebase 11.6.1 初始化、頂層 6 集合 CRUD、Transaction 計數、診斷與選用 Storage |
| `js/gallery.js` | 應援牆、篩選排序、列印清單、詳情彈窗、QR 燈箱、純原圖直接下載、返圖留言 |
| `js/upload.js` | 全選填上傳表單、拖曳上傳、即時預覽、體積防護與冷卻 |
| `js/forum.js` | Dcard 三欄討論區、文章彈窗、B1/B2 樓層留言、發文彈窗、燈箱 |
| `js/admin.js` | 前台檢舉／失效回報彈窗、站長登入與內建簡易後台分頁 |
| `js/admin-page.js` | 獨立站長後台 `admin.html` 完整邏輯（含本機預覽模式） |
| `js/main.js` | 主題切換、分頁路由、`#post=`／`#upload` 等直達連結 |

---

## 免指令覆蓋上傳 GitHub 步驟（保留資料夾結構）

1. **先解壓縮**這個 ZIP 檔，打開裡面的 `iu-2027-kh-site` 資料夾，會看到 **6 個項目**：`index.html`、`admin.html`、`config.js`、`README.md`、`css` 資料夾、`js` 資料夾。
2. 用瀏覽器打開 GitHub 儲存庫 `https://github.com/vgogoplay/iu-2027-kh`（確認左上角分支為 **`main`**）。
3. 點擊右上方 **`Add file` → `Upload files`**。
4. **一次框選那 6 個項目**，拖曳進 GitHub 上傳框（不要連外層資料夾一起拖，也不要拆開只拖單檔）。
5. 確認清單看得到完整路徑後，捲到最下方點綠色 **`Commit changes`**。
6. 等待約 1～2 分鐘部署完成，改用無痕視窗打開 `https://vgogoplay.github.io/iu-2027-kh/`（或按 `Ctrl+Shift+R` / `Cmd+Shift+R` 強制重新整理）。
