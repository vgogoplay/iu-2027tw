#!/usr/bin/env node
/**
 * 協助快速將站長 UID 與 Firebase 專案 ID 寫入 firestore.rules、storage.rules 與 .firebaserc。
 * 用法：
 *   node scripts/set-config.mjs --project 你的專案ID --uid 你的站長UID
 *   （若有多位版主，可用逗號分隔：--uid UID1,UID2）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--project' && argv[i + 1]) {
      args.project = argv[i + 1].trim();
      i += 1;
    } else if (token === '--uid' && argv[i + 1]) {
      args.uid = argv[i + 1].trim();
      i += 1;
    }
  }
  return args;
}

const { project, uid } = parseArgs(process.argv.slice(2));

if (!project && !uid) {
  console.log('用法: node scripts/set-config.mjs --project <Firebase專案ID> --uid <站長UID>');
  process.exit(1);
}

if (uid) {
  const uids = uid
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  if (uids.length === 0) {
    console.error('錯誤：UID 不能為空。');
    process.exit(1);
  }

  // 安全檢查：避免引號破壞規則語法
  const safePattern = /^[A-Za-z0-9_-]+$/;
  for (const id of uids) {
    if (!safePattern.test(id)) {
      console.error(`錯誤：UID "${id}" 含有不允許的字元，請重新確認 Firebase Console 複製的值。`);
      process.exit(1);
    }
  }

  const formattedList = uids.map((id) => `          '${id}'`).join(',\n');
  for (const ruleFile of ['firestore.rules', 'storage.rules']) {
    const filePath = path.join(rootDir, ruleFile);
    let content = fs.readFileSync(filePath, 'utf8');
    const regex = /request\.auth\.uid in \[([\s\S]*?)\]/;
    if (!regex.test(content)) {
      console.error(`警告：在 ${ruleFile} 找不到 UID 替換區塊，請手動檢查。`);
      continue;
    }
    content = content.replace(regex, `request.auth.uid in [\n${formattedList}\n        ]`);
    fs.writeFileSync(filePath, content, 'utf8');
    console.log(`已更新 ${ruleFile}（${uids.length} 位站長／版主 UID）`);
  }
}

if (project) {
  if (!/^[a-z0-9-]+$/.test(project)) {
    console.error(`錯誤：專案 ID "${project}" 格式不正確（Firebase 專案 ID 僅包含小寫英數與連字號）。`);
    process.exit(1);
  }
  const rcPath = path.join(rootDir, '.firebaserc');
  const rc = { projects: { default: project } };
  fs.writeFileSync(rcPath, JSON.stringify(rc, null, 2) + '\n', 'utf8');
  console.log(`已更新 .firebaserc -> ${project}`);
}

console.log('完成！下一步可執行 deploy-firestore-only 或 deploy-all 腳本部署規則。');
