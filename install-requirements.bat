@echo off
echo Installing dependencies for Q-GLB Universal Compressor...
chcp 65001 >nul

:: WAŻNE: używamy CALL przed każdym npm/node
call where node >nul 2>nul
if %ERRORLEVEL% neq 0 (
    echo ERROR: Node.js is not installed or not found in PATH.
    echo Please install Node.js version 18.0.0 or higher from https://nodejs.org/
    pause
    exit /b 1
)

echo Cleaning npm cache...
call npm cache clean --force

echo Installing Node.js dependencies...
call npm install

if %ERRORLEVEL% neq 0 (
    echo ERROR: Failed to install dependencies.
    pause
    exit /b 1
)

echo SUCCESS: All dependencies installed successfully!

call where toktx >nul 2>nul
if %ERRORLEVEL% neq 0 (
    echo WARNING: KTX-Software not found. KTX2 compression will be disabled.
) else (
    echo SUCCESS: KTX-Software detected. KTX2 compression is available.
)

echo.
echo Installation complete!
echo.
pause