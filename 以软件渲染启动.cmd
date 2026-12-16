@echo off
chcp 65001 >nul
setlocal
title BobbyFilm 软件渲染启动

rem Sometimes a computer's graphics driver cannot run Chromium's GPU process and the app shows a black window.
rem This starts the exact same app with all drawing on the CPU (slower previews, but the window opens).
set BOBBYFILM_SOFTWARE_GPU=1
start "" "%~dp0bobbyfilm.exe" %*
echo 已用软件渲染启动 BobbyFilm。预览会慢一些，但通常能避开黑屏。
echo 如果你是用本文件解决黑屏的，说明显卡驱动不兼容；更新显卡驱动后可以改回直接双击 bobbyfilm.exe。
timeout /t 4 >nul
