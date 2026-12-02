@echo off
chcp 65001 >nul
setlocal EnableExtensions
call "%~dp0_comun.bat"
if errorlevel 1 goto :error

echo.
echo Iniciando superRestaurant...
echo Puede tardar un momento. No cierres esta ventana.
echo.
"%SR_NODE%" "%SR_ENTRY%" start
set "CODIGO=%ERRORLEVEL%"

if not "%CODIGO%"=="0" goto :error

echo.
echo superRestaurant esta iniciando.
exit /b 0

:error
echo.
echo No se pudo iniciar superRestaurant.
echo Revisa que la instalacion este completa y vuelve a intentarlo.
echo.
pause
exit /b 1
