@echo off
setlocal enabledelayedexpansion
title Student OTR Portal - Local Runner (AI Forward Software Engineer - Rohit Jain)

echo ============================================================================
echo   FOR LEARNING PURPOSES ONLY
echo   AI Forward Software Engineer - Rohit Jain
echo   Student OTR ^& Multi-Stream Course Application Platform
echo ============================================================================
echo.

cd /d "%~dp0"

REM --- 1. Backend Environment Check ---
if not exist "backend\.venv\Scripts\python.exe" (
    echo [1/4] Creating Python 3.12 virtual environment with uv...
    pushd backend
    uv venv --python 3.12
    uv pip install -e ".[dev]"
    popd
) else (
    echo [1/4] Backend virtual environment ready.
)

REM --- 2. Frontend Dependencies Check ---
if not exist "frontend\node_modules" (
    echo [2/4] Installing Angular frontend dependencies...
    pushd frontend
    call npm install
    popd
) else (
    echo [2/4] Frontend node_modules ready.
)

REM --- 2B. Start Real Local Redis via Docker (PostgreSQL & Ollama remain local on host) ---
docker info >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    echo [2B] Starting Real Redis container on 127.0.0.1:6379 ...
    docker compose -f docker-compose.redis.yml up -d
) else (
    echo [2B] Docker daemon not running. Checking local Redis on 127.0.0.1:6379...
    echo      Tip: Start Docker Desktop or run "docker compose -f docker-compose.redis.yml up -d" for Real Redis.
)

REM --- Detect active LAN IPv4 address (not 127.0.0.1 / localhost) ---
for /f "delims=" %%I in ('backend\.venv\Scripts\python.exe -c "import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(('8.8.8.8', 80)); print(s.getsockname()[0]); s.close()" 2^>nul') do set "LOCAL_IP=%%I"
if "%LOCAL_IP%"=="" set "LOCAL_IP=192.168.137.242"

echo Detected Local LAN IP: %LOCAL_IP%
echo.

REM --- 3. Launch FastAPI Backend on 0.0.0.0:6007 (accessible via 127.0.0.1 & %LOCAL_IP%) ---
echo [3/4] Starting FastAPI Backend on http://%LOCAL_IP%:6007 (0.0.0.0:6007) ...
start "OTR-Backend-FastAPI" cmd /k "cd /d "%~dp0backend" && .venv\Scripts\uvicorn app.main:app --host 0.0.0.0 --port 6007 --reload"

REM --- 4. Launch Angular Frontend on 0.0.0.0:6006 ---
echo [4/4] Starting Angular Frontend on http://%LOCAL_IP%:6006 ...
start "OTR-Frontend-Angular" cmd /k "cd /d "%~dp0frontend" && npx ng serve --host 0.0.0.0 --port 6006 --proxy-config proxy.conf.json"

echo.
echo Waiting 4 seconds for services to initialize...
timeout /t 4 /nobreak >nul

echo.
echo ============================================================================
echo   LOCAL SERVICES LAUNCHED ON LAN IP:
echo   - Frontend UI : http://%LOCAL_IP%:6006
echo   - Backend API : http://%LOCAL_IP%:6007/docs
echo   - Health Check: http://%LOCAL_IP%:6007/health
echo.
echo   Demo Credentials (For Learning Purposes Only):
echo   - Student  : student@demo.org     / Student@123
echo   - Operator : operator@demo.org    / Operator@123
echo   - Admin    : admin@demo.org       / Admin@123
echo ============================================================================
start http://%LOCAL_IP%:6006
endlocal
