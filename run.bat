@echo off
rem Builds the engine if needed, then starts it and opens the GUI in your browser.
cd /d "%~dp0"
if not exist build\matrix_server.exe call build.bat || exit /b 1
build\matrix_server.exe %*
