@echo off
chcp 65001 >nul
setlocal EnableExtensions
call "%~dp0_comun.bat"
if errorlevel 1 goto :error

echo.
echo Deteniendo superRestaurant...
echo Puede tardar un momento. No cierres esta ventana.
echo.
"%SR_NODE%" "%SR_ENTRY%" stop
set "CODIGO=%ERRORLEVEL%"

if not "%CODIGO%"=="0" goto :error

echo.
echo superRestaurant se detuvo correctamente.
exit /b 0

:error
echo.
echo No se pudo detener superRestaurant.
echo Vuelve a intentarlo. Si el problema continua, llama a soporte.
echo.
pause
exit /b 1
