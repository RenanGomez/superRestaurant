@echo off
chcp 65001 >nul
setlocal EnableExtensions
call "%~dp0_comun.bat"
if errorlevel 1 goto :error

echo.
echo Recopilando informacion de diagnostico...
echo Los registros se revisan y no se incluyen contrasenas ni claves.
echo No cierres esta ventana.
echo.
"%SR_NODE%" "%SR_ENTRY%" diagnose
set "CODIGO=%ERRORLEVEL%"

if not "%CODIGO%"=="0" goto :error

echo.
echo Diagnostico terminado. Envia el archivo generado a soporte.
echo.
pause
exit /b 0

:error
echo.
echo No se pudo generar el diagnostico.
echo Vuelve a intentarlo. Si el problema continua, llama a soporte.
echo.
pause
exit /b 1
