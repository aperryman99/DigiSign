@echo off
cd /d "%~dp0"

if not exist "node_modules" (
	echo Installing dependencies, this only happens once...
	call npm install
)

REM Runs a second, independent instance of DigiSign using its own separate
REM config/profile folder, so it can act as a slave on the same PC that is
REM already running the normal master instance. Useful for testing without
REM a second computer.
start "" "node_modules\.bin\electron.cmd" . --user-data-dir=%~dp0.test-slave-profile
