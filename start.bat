@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 내 플래너를 http://localhost:8080 에서 실행합니다. (이 창을 닫으면 종료)
start "" http://localhost:8080
python -m http.server 8080
