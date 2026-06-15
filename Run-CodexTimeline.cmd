@echo off
setlocal
cd /d "%~dp0"

set "NODE_EXE="
if defined CODEX_TIMELINE_NODE if exist "%CODEX_TIMELINE_NODE%" set "NODE_EXE=%CODEX_TIMELINE_NODE%"
if not defined NODE_EXE for %%N in (node.exe) do set "NODE_EXE=%%~$PATH:N"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\nodejs\node.exe"

if not defined NODE_EXE (
  echo Node.js was not found. Install Node.js or set CODEX_TIMELINE_NODE.
  pause
  exit /b 1
)

"%NODE_EXE%" "%~dp0launch-codex-timeline.mjs"
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo Codex Timeline did not finish cleanly. See logs\launcher.log for details.
  timeout /t 2 /nobreak >nul
)
exit /b %EXIT_CODE%
