@echo off
setlocal
cd /d "%~dp0"
echo Setting up Whale Local v2 in this folder. This downloads several GB once.
where python >nul 2>nul || (echo Install 64-bit Python 3.10 or newer from python.org first.& pause & exit /b 1)
where npm.cmd >nul 2>nul || (echo Install Node.js LTS from nodejs.org first.& pause & exit /b 1)
if not exist "engine\.venv\Scripts\python.exe" python -m venv engine\.venv || goto :failed
"engine\.venv\Scripts\python.exe" -m pip install -r engine\requirements.txt || goto :failed
where nvidia-smi >nul 2>nul && ("engine\.venv\Scripts\python.exe" -m pip install -r engine\requirements-whale.txt || goto :failed)
call npm.cmd ci || goto :failed
"engine\.venv\Scripts\python.exe" bench\get_models.py || goto :failed
echo.
echo Done. Double-click "Open Whale v2.bat".
pause
exit /b 0
:failed
echo.
echo Setup stopped. Check the message above, then run this again.
pause
exit /b 1
