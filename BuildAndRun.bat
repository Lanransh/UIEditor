@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title UI Editor - Build and Run
set "EDITOR_DIR=%~dp0Editor"
set "RUNTIME_DIR=%~dp0ToolRuntime\Runtime"
set "npm_config_cache=%RUNTIME_DIR%\npm-cache"
set "electron_config_cache=%RUNTIME_DIR%\ElectronDownloadCache"
if not defined ELECTRON_MIRROR set "ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/"
set "ELECTRON_RUN_AS_NODE="
if exist "%RUNTIME_DIR%\nodejs\node.exe" if exist "%RUNTIME_DIR%\nodejs\npm.cmd" set "PATH=%RUNTIME_DIR%\nodejs;%PATH%"
where node >nul 2>nul
if errorlevel 1 goto :missing_node
where npm >nul 2>nul
if errorlevel 1 goto :missing_node
cd /d "%EDITOR_DIR%"
if errorlevel 1 goto :error
if not exist node_modules\.ui-editor-install goto :install
node scripts\dependency-cache.mjs
if not "%ERRORLEVEL%"=="0" goto :install
echo Reusing installed dependencies.
goto :electron
:install
echo Installing dependencies from package-lock.json... Extracting large packages may take a minute.
call npm ci --include=dev --no-audit --prefer-offline --timing
if not "%ERRORLEVEL%"=="0" goto :error
node scripts\dependency-cache.mjs --record
if not "%ERRORLEVEL%"=="0" goto :error
:electron
echo Preparing Electron runtime...
call node node_modules\electron\install.js
if errorlevel 1 goto :error
echo Building UI Editor...
if not exist native-bin\ui-luau.exe set "UI_EDITOR_BUILD_NATIVE=1"
if not exist native-bin\editor.luau set "UI_EDITOR_BUILD_NATIVE=1"
if not defined UI_EDITOR_BUILD_NATIVE (
  node -e "const fs=require('node:fs');process.exit(fs.statSync('native/main.cpp').mtimeMs > fs.statSync('native-bin/ui-luau.exe').mtimeMs ? 1 : 0)"
  if errorlevel 1 set "UI_EDITOR_BUILD_NATIVE=1"
)
if defined UI_EDITOR_BUILD_NATIVE (
  echo Building Luau host - requires CMake and a C++ compiler...
  call npm run build:runtime
  if errorlevel 1 goto :error
)
call npm run package
if errorlevel 1 goto :error
call "%~dp0Run.bat"
exit /b %ERRORLEVEL%
:missing_node
echo Node.js with npm was not found. Install Node.js 24 LTS or newer.
echo Or place node.exe and npm.cmd in ToolRuntime\Runtime\nodejs.
:error
echo Build failed. Check the output above.
pause
exit /b 1
