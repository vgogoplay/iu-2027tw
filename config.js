/**
 * 2027 IU〈A Known Person〉高雄場 · 獨立站長管理後台
 * Firebase 連線與前台網址設定檔
 *
 * 【重要隔離說明】
 * - 請勿將 admin-backend 資料夾上傳至公開前台 GitHub Pages（vgogoplay/iu-2027-kh）！
 * - 可僅放在個人電腦使用，或部署到另一個「獨立私人儲存庫／隨機網址」平台（如 Cloudflare Pages / Vercel）。
 * - 真正權限保護由 Firebase Auth Email/Password 與 firestore.rules 的 isAdmin() UID 名單把關。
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
  //   'auto'  → file:// 或 localhost 自動進入本地測試模式（可按畫面按鈕加 ?env=cloud 切換連正式雲端）
  //   'cloud' → 強制連線正式 Firebase 雲端（若確定本機只用來管理正式站，可改為 'cloud'）
  //   'local' → 強制純本地測試模式
  ENV_MODE: 'auto',

  // 公開前台網站網址（用於後台右上角「開啟前台網站」等外部連結）
  FRONTEND_URL: 'https://vgogoplay.github.io/iu-2027-kh/',

  USE_STORAGE: false,
  COOLDOWN_WORK_SEC: 30,
  COOLDOWN_POST_SEC: 20,
  COOLDOWN_COMMENT_SEC: 5,
  COOLDOWN_REPORT_SEC: 10
};
