# 2027 IU〈A Known Person〉高雄場 · Firebase 後台代碼包

此壓縮包提供前台網頁（`index.html`，請另外自先前產出的網頁檔案下載後放進同一 GitHub 儲存庫）所需的 **Firebase 後台規則、索引、設定檔範本與部署腳本**，支援公開部署於 **GitHub Pages + Firebase**。

---

## 檔案清單

| 檔案／資料夾 | 用途 |
| :--- | :--- |
| `firestore.rules` | Cloud Firestore 正式環境安全規則（保護 6 個集合） |
| `storage.rules` | Firebase Storage 安全規則（僅允許登入者上傳 `< 5 MB` 圖片） |
| `firestore.indexes.json` | 應援牆、討論區、留言與檢舉常用複合索引 |
| `firebase.json` | Firebase CLI 部署設定 |
| `.firebaserc` | Firebase 專案 ID 設定範本 |
| `config.js` | 前台連線設定檔（填妥後與 `index.html` 放同層） |
| `config.example.js` | `config.js` 空白備份範本 |
| `seed/site_config_public.json` | `site_config/public` 初始公告與緊急開關參考範本 |
| `scripts/set-config.mjs` | 選用腳本：一鍵將專案 ID 與站長 UID 填入規則與 `.firebaserc` |
| `scripts/deploy-firestore-only.*` | 未啟用 Storage 時（免費 Spark 方案）一鍵部署 Firestore |
| `scripts/deploy-all.*` | 已啟用 Storage 時一鍵部署 Firestore + Storage |
| `.gitignore` | Git 忽略設定（避免誤上傳除錯紀錄或私密金鑰） |

---

## 6 個資料集合對應說明

| 集合名稱 | 用途 | 一般粉絲權限 | 站長權限 |
| :--- | :--- | :--- | :--- |
| `works` | ibon 應援作品 | 讀、新增、按讚/複製數 ±1 | 全部（置頂、標記失效、編輯、刪除） |
| `work_comments` | 應援返圖／感謝留言 | 讀、新增、按讚數 ±1 | 全部 |
| `posts` | Dcard 風格討論區文章 | 讀、新增、按讚/瀏覽/留言數 ±1 | 全部（置頂、編輯、刪除） |
| `post_comments` | 討論區 B1/B2 樓層留言 | 讀、新增、按讚數 ±1 | 全部 |
| `reports` | 過期回報與貼文檢舉 | 僅新增（無法讀取他人檢舉） | 讀、更新狀態、刪除 |
| `site_config` | 全站公告與暫停上傳開關 | 僅讀取 | 讀、寫入 |

---

## 方式 A：免指令，直接到 Firebase 控制台貼上（推薦新手）

1. 到 [Firebase Console](https://console.firebase.google.com/) 建立專案（例如 `iu-2027-kh-ibon`）。
2. 左側 **Build → Authentication → Get started**：
   - 在 **Sign-in method** 啟用 **Anonymous（匿名）** 與 **Email/Password**。
   - 在 **Users** 按 **Add user** 建立站長 Email／密碼，並複製 **`User UID`**。
   - 在 **Settings → Authorized domains** 新增 `你的GitHub帳號.github.io`（不加 `https://` 或結尾斜線）。
3. 左側 **Build → Firestore Database → Create database**：
   - 位置選 `asia-east1`（台灣）或 `asia-northeast1`（東京）。
   - 模式選 **Start in production mode**。
   - 進 **Rules** 分頁，複製本包 `firestore.rules` 內容貼上，將 `REPLACE_WITH_ADMIN_UID` 換成你的站長 UID → 按 **Publish**。
4. （選用）左側 **Build → Storage → Get started**：
   - 若要求升級至 Blaze 方案但不想綁定信用卡，可跳過此步，並在 `index.html` 中把 `USE_STORAGE` 設為 `false`。
   - 若要啟用，進 **Rules** 分頁貼上 `storage.rules`，替換 `REPLACE_WITH_ADMIN_UID` → 按 **Publish**。
5. 左上角齒輪 → **Project settings → General → Your apps** → 新增 Web App（`</>`），取得 6 個設定值並填入本包的 `config.js`。
6. 將 `config.js` 與你的 `index.html` 放在 GitHub 儲存庫根目錄同一層，並在 `index.html` 的主程式 `<script>` **之前**加上：
   ```html
   <script src="./config.js"></script>
   ```
7. 推送至 GitHub，開啟 **Settings → Pages** 部署即可。

---

## 方式 B：用 Firebase CLI 一鍵部署規則與索引（需安裝 Node.js）

1. 登入 Firebase CLI：
   ```bash
   npx firebase-tools login
   ```
2. 自動填入專案 ID 與站長 UID（支援多位版主以逗號分隔）：
   ```bash
   node scripts/set-config.mjs --project 你的專案ID --uid 你的站長UID
   ```
3. 部署規則與索引：
   - **只用 Firestore（未開 Storage）**：
     - Mac / Linux：`bash scripts/deploy-firestore-only.sh`
     - Windows：雙擊 `scripts\deploy-firestore-only.bat`
   - **同時啟用 Firestore + Storage**：
     - Mac / Linux：`bash scripts/deploy-all.sh`
     - Windows：雙擊 `scripts\deploy-all.bat`

---

## 常見問題排查

1. **出現 `Missing or insufficient permissions`**
   - 確認 `Authentication → Sign-in method` 已啟用 **Anonymous**。
   - 若是站長登入後報錯，確認 `firestore.rules` 中的 UID 與 `Authentication → Users` 顯示的 UID 完全一致且已 **Publish**。
   - 若有欄位寫入被擋，對照 `index.html` 實際送出的欄位名稱，補進 `firestore.rules` 對應的 `hasOnly([...])` 陣列中。
2. **暫停上傳開關測試**
   - 在 `站長管理` 後台儲存一次公告，或依照 `seed/site_config_public.json` 手動建立 `site_config` 集合與 `public` 文件，即可控制 `uploadsPaused` 緊急暫停開關。
3. **查詢跳出 `The query requires an index`**
   - 打開瀏覽器開發者工具 Console，直接點擊錯誤訊息內 Firebase 提供的連結，就能一鍵建立對應索引；或直接透過本包的 `firestore.indexes.json` 部署。
4. **公開前安全提醒**
   - `config.js` 的 6 個欄位本來就是給前端公開讀取的，可安心上傳 GitHub Pages；切勿將 `firebase-adminsdk` 服務帳戶私鑰 JSON 放進儲存庫。
   - 建議到 Firebase 控制台開啟預算警示（若有啟用 Blaze 方案）與 App Check 防機器人刷流量。
