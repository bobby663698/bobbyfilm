@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title BobbyFilm 黑屏诊断

echo ============================================
echo   BobbyFilm 黑屏诊断 - 请把本窗口内容发回
echo ============================================
echo.

echo [1/6] 系统与显卡
systeminfo | findstr /B /C:"OS 名称" /C:"OS Name" /C:"OS 版本" /C:"OS Version" /C:"系统类型" /C:"System Type"
echo.
wmic path win32_videocontroller get name,driverVersion,adapterRAM 2>nul
echo.

echo [2/6] 安装目录
set "EXE=%~dp0bobbyfilm.exe"
if exist "%EXE%" (
  echo 找到主程序: %EXE%
) else (
  echo 未找到 bobbyfilm.exe，请把本文件放到软件安装目录再运行。
  goto :done
)

echo.
echo [3/6] 运行时文件
for %%F in (resources\app.asar resources\runtime\node\node.exe resources\cli\bobbyfilm.cmd resources\templates) do (
  if exist "%~dp0%%F" (echo   OK   %%F) else (echo   缺失 %%F)
)

echo.
echo [4/6] 日志位置与最近错误
set "LOG=%APPDATA%\bobbyfilm\logs\editor.log"
if exist "%LOG%" (
  echo 日志: %LOG%
  echo ---- 最近 25 行 ----
  powershell -NoProfile -Command "Get-Content -LiteralPath $env:APPDATA\bobbyfilm\logs\editor.log -Tail 25"
) else (
  echo 没有日志: %LOG%
  echo 说明主进程没能启动，或启动就退出了。
)

echo.
echo [5/6] 用软件渲染重试（跳过显卡加速）
echo 正在关闭已有 BobbyFilm 进程...
taskkill /IM bobbyfilm.exe /F >nul 2>&1
set BOBBYFILM_SOFTWARE_GPU=1
start "" "%EXE%"
echo 已用 BOBBYFILM_SOFTWARE_GPU=1 启动，请看窗口是否不再黑屏。
echo 如果这次能显示，说明是显卡驱动不兼容，已经找到原因。

echo.
echo [6/6] 端口与进程
timeout /t 5 >nul
tasklist | findstr /I bobbyfilm
echo.

:done
echo ============================================
echo   诊断结束。请把本窗口全部内容复制发回。
echo ============================================
pause
