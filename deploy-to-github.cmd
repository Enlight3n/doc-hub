@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

cd /d "%~dp0"

echo ===================================================
echo   Doc Hub (公开阅读外壳) · GitHub Pages 一键发布
echo   注意：本仓仅包含纯前端 UI 外壳，0 字节私人笔记！
echo ===================================================
echo.

where git >nul 2>nul
if errorlevel 1 (
    echo [错误] 未检测到 Git，请先安装 Git。
    pause
    exit /b 1
)

if not exist ".git" (
    echo [1/4] 首次初始化本地 Git 仓库...
    git init -b main
)

git remote get-url origin >nul 2>nul
if errorlevel 1 (
    echo [2/4] 绑定远端公开仓库 https://github.com/Enlight3n/doc-hub.git ...
    git remote add origin https://github.com/Enlight3n/doc-hub.git
)

echo [3/4] 提交最新 UI 外壳代码...
git add -A
git status --short
git commit -m "chore(doc-hub): sync public multi-repo VitePress reader shell"

echo [4/4] 推送到 GitHub (main)...
git push -u origin main
if errorlevel 1 (
    echo.
    echo [提示] HTTPS 推送未通过，尝试切换 SSH 地址 git@github.com:Enlight3n/doc-hub.git ...
    git remote set-url origin git@github.com:Enlight3n/doc-hub.git
    git push -u origin main
)

echo.
echo ===================================================
echo   完成！GitHub Pages 地址：
echo   https://enlight3n.github.io/doc-hub/
echo ===================================================
pause
