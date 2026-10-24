@echo off
rem Builds the C++ engine with g++ (MinGW).  Usage:
rem   build.bat         build build\matrix_server.exe
rem   build.bat test    build and run the unit tests
rem   build.bat run     build and start the app
setlocal
cd /d "%~dp0"
if not exist build mkdir build

echo Building matrix_server.exe ...
g++ -std=c++11 -O2 -Wall -o build\matrix_server.exe src\server.cpp -lws2_32 -lshell32 -static-libgcc -static-libstdc++
if errorlevel 1 (
  echo BUILD FAILED
  exit /b 1
)
echo OK: build\matrix_server.exe

if /i "%1"=="test" (
  echo Building tests ...
  g++ -std=c++11 -O2 -Wall -o build\test_core.exe tests\test_core.cpp -static-libgcc -static-libstdc++
  if errorlevel 1 exit /b 1
  build\test_core.exe
  exit /b %errorlevel%
)
if /i "%1"=="run" (
  build\matrix_server.exe
)
endlocal
