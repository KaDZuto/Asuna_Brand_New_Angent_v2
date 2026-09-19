@echo off
cd /d "%~dp0"

rem Start Ollama if it is installed and not already responding.
where ollama.exe >nul 2>nul
if not errorlevel 1 (
    curl.exe -s http://127.0.0.1:11434/api/version >nul 2>nul
    if errorlevel 1 (
        start "Ollama" "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" serve
        timeout /t 3 /nobreak >nul
    )
)

rem Start the CUDA-enabled Silero and RVC server.
set "RVC_PY=C:\RVC\RVC\.venv\Scripts\python.exe"
if not exist "%RVC_PY%" (
    echo CUDA Python was not found: %RVC_PY%
    exit /b 1
)

set "PYTHONUTF8=1"
set "PYTHONIOENCODING=utf-8"
set "SILERO_DEVICE=cuda"
set "WHISPER_DEVICE=cpu"
set "RVC_PYTHON=%RVC_PY%"

curl.exe -s http://127.0.0.1:8009/health >nul 2>nul
if not errorlevel 1 exit /b 0

echo Starting CUDA TTS/RVC server...
"%RVC_PY%" tts_server.py
