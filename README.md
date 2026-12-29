# 2027 IU〈A Known Person〉高雄場 · 獨立站長管理後台（9 檔）

此資料夾為**完全獨立的站長後台系統**，與公開前台 `frontend/` 物理分離。

> **重要安全提醒**
> * **請絕對不要**把 `admin-backend/` 上傳至公開前台儲存庫 `vgogoplay/iu-2027-kh`！
> * 建議做法二選一：
>   1. **僅留本機電腦使用**（最隱密）：用本機伺服器打開（例如在此資料夾執行 `python3 -m http.server 8080` 後瀏覽 `http://localhost:8080/admin.html?env=cloud`），或把 `admin-backend/config.js` 的 `ENV_MODE` 改成 `'cloud'` 後直接開啟。
>   2. **獨立部署到另一個平台或隨機網址**：例如另建一個獨立 GitHub 儲存庫（或 Cloudflare Pages / Vercel / Netlify），並可將 `admin.html` 改名為隨機檔名（如 `iu-ops-8k3p9x.html`）；就算網址外流，未登入站長 Email/密碼與通過 `firestore.rules` 的 `isAdmin()` UID 驗證仍無法存取任何管理資料。

## 本次新增功能（v10）

* **完全獨立化**：與前台物理拆開，前台零後台程式碼、零後台頁面、零後台連結。
* **新增「會員列表管理」分頁**：
  * 即時統計：會員總數、有投稿作品會員數、有發表文章會員數、近 7 天新加入。
  * 支援搜尋（名稱／會員 ID／`authUid`）與排序（最新註冊／最近更新／發布最多／名稱）。
  * 顯示每位會員的作品數、文章數、返圖留言數、討論留言數、註冊與更新時間、備用碼版本號。
  * **操作功能**：
    * **查看動態**：預覽該會員所有作品、文章與近期關聯留言。
    * **編輯名稱**：直接修正會員顯示名稱。
    * **重設備用碼**：會員遺失備用碼時，站長可一鍵產生 1 組新的固定備用碼（舊碼立即失效，可複製或下載 `.txt`）。
    * **刪除會員**：刪除帳號與 `member_codes` 索引，讓舊備用碼失效（保留已發布作品與文章）。
* **7 集合 JSON 備份**：`exportFullBackup()` 明確包含 `works`、`work_comments`、`posts`、`post_comments`、`reports`、`site_config`、`members`。
* **外部前台連結集中管理**：`config.js` 新增 `FRONTEND_URL`（預設 `https://vgogoplay.github.io/iu-2027-kh/`），後台所有開啟前台連結皆讀此設定。


* **同步前台暱稱長度規則（v11）**：編輯會員名稱（必填）及編輯作品／文章作者名稱（僅在修改時驗證，避免卡住舊紀錄）同步套用「中文最多 6 字、英文最多 10 字」。

* **同步前台 5 碼備用碼與全站文字回報（v12）**：
  * 會員列表與會員動態彈窗直接顯示新版 **5 碼備用碼**（點擊可複製），重設備用碼亦改為生成 5 碼。
  * 「檢舉與失效回報佇列」新增**類型篩選**（全部類型／全站回報／應援作品／討論文章），支援檢視前台文字回報內容、回報者資訊與「查看會員」快速按鈕。

## 檔案清單（9 檔）

| 檔案路徑 | 用途 |
| :--- | :--- |
| `admin.html` | 獨立站長後台介面（含會員列表管理面板、改名與重設備用碼彈窗） |
| `config.js` | 同專案 Firebase 設定 + `FRONTEND_URL` + `ENV_MODE` |
| `firestore.rules` | Firestore 安全規則（請貼至 Firebase Console → Rules 並 Publish） |
| `README.md` | 本說明與隔離部署步驟 |
| `css/styles.css` | 薰衣草淡紫色票與後台專用樣式 |
| `js/seed-data.js` | 分類、看板與空預設公告 |
| `js/state.js` | 共用狀態、`FRONTEND_URL`、`membersList` 與工具 |
| `js/firebase.js` | 完整站長管理 API（新增 `listenMembers`、`adminResetMemberCodeCloud`、`adminDeleteMember`） |
| `js/admin-page.js` | 後台完整邏輯（新增會員列表、純 JS SHA-256 重設備用碼、7 集合備份） |

## 本機快速啟動管理「正式雲端站」

在 `admin-backend/` 資料夾內開啟終端機執行：

```bash
python3 -m http.server 8080
```

接著打開瀏覽器前往 `http://localhost:8080/admin.html?env=cloud`，使用 Firebase Authentication 的站長 Email／密碼登入即可管理正式網站！
