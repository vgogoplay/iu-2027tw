# 2027 IU〈A Known Person〉高雄場 · 應援 ibon 共享站（前後台同儲存庫整合版・16 檔）

本版本已將前台與後台的共用檔（`config.js`、`css/styles.css`、`js/state.js`、`js/firebase.js`）完整合併，可直接整包放進同一個 GitHub 儲存庫（`vgogoplay/iu-2027-kh`），**不會再有同名覆蓋衝突**。

* **前台（`index.html`）**：畫面內**沒有任何後台入口、按鈕、分頁或 `#admin` 路由**。
* **後台（`admin.html`）**：獨立頁面管理，需通過 **Firebase Auth 站長 Email／密碼** 與 **`firestore.rules` 的 `isAdmin()` UID 驗證** 才能讀取與操作資料。
  * 若想降低網址被猜到的機率，可直接把 `admin.html` 改名為隨機檔名（例如 `iu-ops-8k3p9x.html`），所有功能皆不受影響。
  * 前台開啟時不會登出同網域已登入的後台工作階段。

## 本版更新重點（v15）

* **修正後台登入錯誤（承 v14）**：`js/admin-page.js` 補齊 `listenAllWorkComments`、`listenAllPostComments` 匯入。
* **會員中心簡化與鎖定**：
  * **備用碼狀態**僅保留單行：「`備用碼狀態`｜`5 碼備用碼`｜`複製`」（移除說明文字與「重新產生 5 碼備用碼」按鈕；站長仍可從後台重設）。
  * **顯示名稱**註冊後不可修改（移除輸入框與「更新」按鈕，並同步收緊 `firestore.rules` 禁止一般使用者修改 `name`）。
* **討論區發文與留言固定使用會員名稱**：
  * 發文／編輯文章的「暱稱」自動帶入會員自身名稱且設為唯讀不可修改（送出時亦強制以會員名稱寫入）。
  * 留言區**移除「匿名留言」選項與自訂暱稱輸入框**，改為固定顯示自身會員名稱且不可修改。

## 既有整合功能（v13）

* 合併 v12 所有最新前台與後台功能，解決 `js/firebase.js` 與 `js/state.js` 混傳衝突。
* 應援牆支援「**一般／縮圖（2×1 純圖片）**」切換模式並記住偏好。
* 暱稱／顯示名稱統一限制「**中文最多 6 字、英文最多 10 字**」。
* 頂部站名與會員暱稱列僅在「應援牆」分頁顯示（手機版其餘分頁隱藏空 header）。
* 註冊點保存後自動生成 **5 碼備用碼**，會員中心「備用碼狀態」與後台會員列表皆可直接查看與複製。
* 前台新增「**問題回報給管理員**」（右下角浮動「回報」鈕、頁尾、會員中心），送出至後台回報佇列。
* 後台含 **會員列表管理**、回報類型篩選（全站回報／作品／文章）、7 集合 JSON 備份；本地測試模式下與同資料夾前台共用 `localStorage`。

## 上傳與部署（16 檔）

| 檔案路徑 | 用途 |
| :--- | :--- |
| `index.html` | 公開前台主頁（無任何後台介面與連結） |
| `admin.html` | 站長管理後台主頁（可自行改為隨機檔名） |
| `config.js` | 共用 Firebase 設定與 `ENV_MODE: 'auto'` |
| `firestore.rules` | Firestore 安全規則（請貼至 Firebase Console → Rules → Publish；不需上傳到公開網址亦可刪除） |
| `README.md` | 本說明 |
| `css/styles.css` | 薰衣草淡紫色票前台＋後台合併樣式 |
| `js/seed-data.js` | 分類、看板與空預設公告 |
| `js/state.js` | 合併後共用狀態（含 `galleryViewMode`、`isAdmin`、暱稱長度驗證） |
| `js/firebase.js` | 合併後 Firebase 11.6.1 封裝（含 `isAdminPage` 隔離、5 碼備用碼、全站回報與全部後台管理 API） |
| `js/member.js` | 會員註冊（5 碼備用碼）、登入與會員中心 |
| `js/gallery.js` | 應援牆、一般／縮圖切換、編輯作品與返圖留言 |
| `js/upload.js` | 全選填上傳表單與即時預覽 |
| `js/forum.js` | 討論區、文章編輯與樓層留言 |
| `js/report.js` | 作品／文章檢舉與全站文字回報彈窗 |
| `js/main.js` | 前台路由與啟動（明確傳入 `isAdminPage: false`） |
| `js/admin-page.js` | 後台邏輯（明確傳入 `isAdminPage: true`，本地連結自動對接 `./index.html`） |
