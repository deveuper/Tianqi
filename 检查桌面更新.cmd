@echo off
chcp 65001 >nul
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\update-desktop.ps1"
set "PIAGENT_UPDATE_EXIT=%ERRORLEVEL%"
pause
exit /b %PIAGENT_UPDATE_EXIT%
