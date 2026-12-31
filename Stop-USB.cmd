@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0backend\usb-live.ps1" -Stop
