@echo off
cd /d "%~dp0"
python certificates.py
if errorlevel 1 (
 pause
 exit /b 1
)
node launch.mjs --lan
if errorlevel 1 pause