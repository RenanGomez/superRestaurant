@echo off
chcp 65001 >nul
setlocal EnableExtensions
call "%~dp0_comun.bat"
if errorlevel 1 goto :error

echo.
echo Estado de superRestaurant:
echo.
"%SR_NODE%" "%SR_ENTRY%" status
set "CODIGO=%ERRORLEVEL%"

if not "%CODIGO%"=="0" goto :error

echo.
pause
exit /b 0

:error
echo.
echo No se pudo consultar el estado.
echo Revisa que la instalacion este completa.
echo.
pause
exit /b 1
