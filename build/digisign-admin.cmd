@echo off
rem DigiSign admin command line. Runs the app's own runtime as plain Node, so
rem it works whether or not the Control Center is open.
setlocal
set "ELECTRON_RUN_AS_NODE=1"
"%~dp0DigiSign Control Center.exe" "%~dp0resources\app.asar\src\cli\admin.js" %*
exit /b %ERRORLEVEL%
