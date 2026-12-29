/**
 * 2027 IU〈A Known Person〉高雄場・台北場 · 應援 ibon 共享站
 * Firebase 連線與網站選項設定檔（同儲存庫前後台共用版）
 *
 * 說明：
 * - Firebase Web 設定值原本就是設計給前端公開讀取的，可安心上傳 GitHub Pages。
 * - 真正保護資料安全與權限的是 Firebase Auth（站長 Email/密碼）與 firestore.rules 的 isAdmin() UID 名單。
 * - 若未升級 Blaze 方案啟用 Storage，請維持 USE_STORAGE: false（自動改用 Canvas 壓縮圖存 Firestore）。
 */
window.IU_FIREBASE_CONFIG = {
  apiKey: "AIzaSyA_aJ5RC8YTjdp19POK30y8qIzNpknY1oI",
  authDomain: "iu-2027-kh-ibon.firebaseapp.com",
  projectId: "iu-2027-kh-ibon",
  storageBucket: "iu-2027-kh-ibon.firebasestorage.app",
  messagingSenderId: "929523793067",
  appId: "1:929523793067:web:2a2aaa110621ef032d0bee",
  measurementId: "G-Y4CCGG7CR7"
};

window.IU_SITE_OPTIONS = {
  // 環境模式：
  //   'auto'  → file:// 或 localhost 自動進入「本地測試模式」（後台可用 ?env=cloud 改連正式雲端）
  //             正式網域（如 vgogoplay.github.io）自動使用 Firebase 正式雲端環境
  //   'local' → 強制純本地測試模式
  //   'cloud' → 強制連線正式 Firebase
  ENV_MODE: 'auto',

  // 公開前台網站網址（用於正式環境下後台「開啟前台網站」連結；本地測試模式會自動連到同資料夾 ./index.html）
  FRONTEND_URL: 'https://vgogoplay.github.io/iu-2027-kh/',

  // 是否啟用 Firebase Storage 儲存圖片（若已完成 Blaze 升級並發布 storage.rules 再改為 true）
  USE_STORAGE: false,

  // 防洗版冷卻秒數（站長於後台操作不受限制）
  COOLDOWN_WORK_SEC: 30,
  COOLDOWN_POST_SEC: 20,
  COOLDOWN_COMMENT_SEC: 5,
  COOLDOWN_REPORT_SEC: 10
};
