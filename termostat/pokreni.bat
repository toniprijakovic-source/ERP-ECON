@echo off
rem Pokrece aplikaciju za termostat. Prozor ostaje otvoren; zatvaranjem prozora aplikacija staje.
cd /d "%~dp0"
title Termostat
node server.js
pause
