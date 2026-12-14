@echo off
setlocal
rem Start the local Community service. Data stays in community-data beside this script.
set "NODE=%~dp0..\runtime\node\node.exe"
if not exist "%NODE%" set "NODE=%~dp0..\..\resources\runtime\node\node.exe"
if not exist "%NODE%" set "NODE=node"
start "bobbyfilm-community" /min "%NODE%" "%~dp0community-server.mjs" --host 127.0.0.1 --port 4510 --data "%~dp0community-data"
echo Community service starting at http://127.0.0.1:4510
