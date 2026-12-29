/**
 * 2027 IU〈A Known Person〉高雄場 · 應援 ibon 共享站
 * Firebase 前端連線設定檔
 *
 * 使用方式：
 * 1. 前往 Firebase Console -> Project settings -> General -> Your apps -> Web App
 * 2. 將取得的 6 個欄位值填入下方物件
 * 3. 將此檔案放在與 index.html 同一層資料夾，並在主程式 <script> 之前引入：
 *    <script src="./config.js"></script>
 *
 * 注意：
 * - Firebase Web 設定值原本就是設計給前端公開讀取的，可安心放在 GitHub Pages。
 * - 真正保護資料安全與權限的是 firestore.rules 與 storage.rules。
 * - 若未啟用 Storage（不想升級 Blaze 方案），請同時到 index.html 將 USE_STORAGE 設為 false。
 */
window.IU_FIREBASE_CONFIG = {
  apiKey: "填入你的 apiKey",
  authDomain: "填入你的 projectId.firebaseapp.com",
  projectId: "填入你的 projectId",
  storageBucket: "填入你的 storageBucket（以 Firebase 控制台顯示為準）",
  messagingSenderId: "填入你的 messagingSenderId",
  appId: "填入你的 appId"
};
