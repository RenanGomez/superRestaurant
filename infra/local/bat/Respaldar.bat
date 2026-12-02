@echo off
chcp 65001 >nul
setlocal EnableExtensions
call "%~dp0_comun.bat"
if errorlevel 1 goto :error

echo.
echo Creando un respaldo de los datos...
echo No cierres esta ventana.
echo.
"%SR_NODE%" "%SR_ENTRY%" backup
set "CODIGO=%ERRORLEVEL%"

if not "%CODIGO%"=="0" goto :error

echo.
echo Respaldo terminado correctamente.
echo.
pause
exit /b 0

:error
echo.
echo No se pudo crear el respaldo.
echo Los respaldos anteriores no se borraron.
echo.
pause
exit /b 1
