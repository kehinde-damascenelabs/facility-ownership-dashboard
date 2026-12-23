@echo off
rem Runs the same check as the dashboard's Run Check button, once.
rem It only reads the website and the CRM. It never sends a change to the CRM:
rem changes are sent only when a person approves an item in the dashboard.
rem
rem Exit code 0 = the check finished. 1 = it failed and the findings were left
rem as they were. Output is appended to data\logs\daily-check.log (not committed).

cd /d "%~dp0.."
if not exist "data\logs" mkdir "data\logs"
call npm run -s check >> "data\logs\daily-check.log" 2>&1
exit /b %ERRORLEVEL%
