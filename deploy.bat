@echo off
chcp 65001 >nul
cd /d "%~dp0"
call node scripts\deploy.mjs %*
exit /b %ERRORLEVEL%
