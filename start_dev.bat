@echo off
rem Opens Whale Local from this folder. The installed Whale Local app is not touched.
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" goto :setup
if not exist "engine\.venv\Scripts\python.exe" goto :setup
start "" "node_modules\electron\dist\electron.exe" .
exit /b 0
:setup
echo Whale Local is not set up in this folder yet. Run setup_dev.bat first.
pause
