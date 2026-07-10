@echo off
chcp 65001 > nul
title Bitcoin Mining Race

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js が見つかりません。
  echo https://nodejs.org/ から LTS版をインストールしてください。
  echo インストール後、このファイルをもう一度ダブルクリックしてください。
  echo.
  pause
  exit /b 1
)

echo.
echo 必要な部品を準備しています...
call npm install
if errorlevel 1 (
  echo.
  echo npm install に失敗しました。
  pause
  exit /b 1
)

echo.
echo ==========================================
echo Bitcoin Mining Race を起動します
echo ==========================================
echo.
echo 参加者画面:
echo   http://localhost:3000/
echo.
echo 司会者画面:
echo   http://localhost:3000/?host=1
echo.
echo 司会者キー:
echo   bitcoin
echo.
echo この黒い画面は閉じないでください。
echo.
call npm start

pause
