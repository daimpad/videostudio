@echo off
rem Startet das VideoStudio: Server und Oberflaeche, und oeffnet den Browser.
rem Laeuft das Studio schon, oeffnet sich nur seine Oberflaeche, und dieses Fenster schliesst sich wieder.
rem Sonst bleibt das Fenster offen, solange das Studio laeuft. Beenden: Fenster schliessen oder Strg+C.
rem Eine Verknuepfung auf dem Desktop legt scripts\verknuepfung.ps1 an.
setlocal
cd /d "%~dp0"
title VideoStudio
if not exist "%~dp0node_modules\.bin\tsx.cmd" (
  echo Die Einrichtung fehlt noch. Bitte zuerst ausfuehren:
  echo   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
  pause
  exit /b 1
)
echo.
echo   Dieses Fenster ist das VideoStudio. Bitte offen lassen, solange du damit arbeitest.
echo   Die Oberflaeche oeffnet sich gleich im Browser.
echo   Zum Beenden dieses Fenster schliessen.
echo.
call "%~dp0node_modules\.bin\tsx.cmd" "%~dp0src\services\cli.ts" ui %*
if errorlevel 1 pause
