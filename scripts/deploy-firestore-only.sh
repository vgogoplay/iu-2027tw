#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "檢查佔位字串..."
if grep -q "REPLACE_WITH_ADMIN_UID" firestore.rules; then
  echo "錯誤：firestore.rules 內還有 REPLACE_WITH_ADMIN_UID，請先填入站長 UID。"
  exit 1
fi
if grep -q "REPLACE_WITH_PROJECT_ID" .firebaserc; then
  echo "錯誤：.firebaserc 內還有 REPLACE_WITH_PROJECT_ID，請先填入 Firebase 專案 ID。"
  exit 1
fi

echo "部署 Firestore 安全規則與複合索引..."
npx --yes firebase-tools deploy --only firestore
echo "完成！"
