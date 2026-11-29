@echo off
rem Provjera veze s termostatom (nista ne mijenja). Rezultat je u dijagnostika.txt.
cd /d "%~dp0"
title Termostat - dijagnostika
set /p IP="IP adresa prijemnika (Enter za preskakanje): "
node dijagnostika.js %IP%
pause
