@echo off
title Sync Audit files
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0sync-audit-files.ps1"
echo.
pause
