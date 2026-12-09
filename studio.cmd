@echo off
rem Startet die VideoStudio-Kommandozeile aus dem Projektordner, egal von wo aufgerufen.
setlocal
cd /d "%~dp0"
call "%~dp0node_modules\.bin\tsx.cmd" "%~dp0src\services\cli.ts" %*
