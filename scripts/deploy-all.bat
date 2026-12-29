@echo off
chcp 65001 >nul
cd /d "%~dp0.."

findstr /C:"REPLACE_WITH_ADMIN_UID" firestore.rules storage.rules >nul
if %errorlevel%==0 (
  echo [錯誤] 規則檔內還有 REPLACE_WITH_ADMIN_UID，請先填入站長 UID。
  pause
  exit /b 1
)

findstr /C:"REPLACE_WITH_PROJECT_ID" .firebaserc >nul
if %errorlevel%==0 (
  echo [錯誤] .firebaserc 內還有 REPLACE_WITH_PROJECT_ID，請先填入 Firebase 專案 ID。
  pause
  exit /b 1
)

echo 部署 Firestore 規則、索引與 Storage 規則...
call npx --yes firebase-tools deploy --only firestore,storage
pause
