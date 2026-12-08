@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 goto no_node

echo Packing assets\atlas ...
echo.
node "%~dp0compress-atlas.mjs" %*
set "CODE=%ERRORLEVEL%"
if not "%CODE%"=="0" goto failed
echo.
echo [OK] Done.
if "%~1"=="" pause
exit /b 0

:failed
echo.
echo [FAILED] exit code %CODE%
if "%~1"=="" pause
exit /b %CODE%

:no_node
echo [ERROR] Node.js not found in PATH.
pause
exit /b 1
