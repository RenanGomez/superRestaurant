@echo off
chcp 65001 >nul
setlocal EnableExtensions DisableDelayedExpansion
call "%~dp0_comun.bat" recovery
if errorlevel 1 goto :error

set "RECUPERACION=%SR_ROOT%\tools\local-admin-recovery.mjs"

if not exist "%RECUPERACION%" (
  echo.
  echo Esta herramienta no esta disponible en esta instalacion.
  echo.
  pause
  exit /b 1
)

set "ENTRADA=%TEMP%\superrestaurant-entrada-%RANDOM%-%RANDOM%.txt"

echo.
echo Restablecer acceso del administrador.
echo.
echo Este procedimiento es para el tecnico de instalacion.
echo Se prepara una sola sesion para la cuenta administradora.
echo Solo se puede intentar una vez; si falla, no se reintenta solo.
echo.
set "CONF="
set /p "CONF=Escribe SI para continuar: "
if not defined CONF goto :cancelar
> "%ENTRADA%" set CONF
findstr /i /r "^CONF=SI$" "%ENTRADA%" >nul 2>nul
if errorlevel 1 goto :cancelar

echo.
echo Verificando la configuracion...
echo.
"%SR_NODE%" "%RECUPERACION%" --preflight
if errorlevel 1 goto :error_preflight

echo.
echo La verificacion previa paso correctamente.
set "CONF="
set /p "CONF=Escribe SI para abrir la recuperacion: "
if not defined CONF goto :cancelar
> "%ENTRADA%" set CONF
findstr /i /r "^CONF=SI$" "%ENTRADA%" >nul 2>nul
if errorlevel 1 goto :cancelar

echo.
echo Abre esta direccion en tu navegador: http://127.0.0.1:4319
echo La ventana se cerrara sola al terminar o despues de 15 minutos.
echo.
"%SR_NODE%" "%RECUPERACION%" --serve --confirm=RECOVER_EXISTING_GLOBAL_ADMIN --redirect-preflight=verified
if errorlevel 1 goto :error_servicio

echo.
echo Recuperacion terminada.
echo.
call :limpiar
pause
exit /b 0

:cancelar
call :limpiar
echo.
echo Operacion cancelada. No se cambio ningun acceso.
exit /b 0

:error_preflight
call :limpiar
echo.
echo No se pudo verificar la configuracion de recuperacion.
echo No se abrio ninguna sesion y no se cambio ningun acceso.
echo.
pause
exit /b 1

:error_servicio
call :limpiar
echo.
echo La recuperacion no pudo completarse.
echo No se generara otro enlace automaticamente.
echo.
pause
exit /b 1

:error
call :limpiar
echo.
echo No se pudo iniciar la recuperacion.
echo.
pause
exit /b 1

:limpiar
if defined ENTRADA del "%ENTRADA%" 2>nul
exit /b 0
