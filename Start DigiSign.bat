@echo off
cd /d "%~dp0"

if not exist "node_modules" (
	echo Installing dependencies, this only happens once...
	call npm install
)

start "" "node_modules\.bin\electron.cmd" .
