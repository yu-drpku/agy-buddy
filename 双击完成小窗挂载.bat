@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

echo [AGY Buddy] 正在关闭运行中的 Antigravity 以释放 app.asar 文件锁...
taskkill /F /IM Antigravity.exe >nul 2>&1
timeout /t 2 /nobreak >nul

echo [AGY Buddy] 正在无损写入一键控制小窗并执行自检...
node "%~dp0scripts\setup.mjs" --skip-build --skip-plugin
if %ERRORLEVEL% NEQ 0 (
  echo [AGY Buddy] 第一次写入等待文件句柄释放，2 秒后重试...
  timeout /t 2 /nobreak >nul
  node "%~dp0scripts\setup.mjs" --skip-build --skip-plugin
)

if %ERRORLEVEL% NEQ 0 (
  echo.
  echo [AGY Buddy] 写入未成功，请确认所有 Antigravity 窗口均已关闭后重试。
  pause
  exit /b %ERRORLEVEL%
)

set "AGY_EXE="
if exist "%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe" set "AGY_EXE=%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe"
if not defined AGY_EXE if exist "%LOCALAPPDATA%\Antigravity\Antigravity.exe" set "AGY_EXE=%LOCALAPPDATA%\Antigravity\Antigravity.exe"
if not defined AGY_EXE if exist "%ProgramFiles%\Antigravity\Antigravity.exe" set "AGY_EXE=%ProgramFiles%\Antigravity\Antigravity.exe"

if defined AGY_EXE (
  echo [AGY Buddy] 正在重新启动 Antigravity...
  start "" "%AGY_EXE%"
) else (
  echo [AGY Buddy] 挂载完成！请手动打开 Antigravity。
  pause
)
