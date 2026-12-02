@echo off
chcp 65001 >nul
setlocal EnableExtensions DisableDelayedExpansion
call "%~dp0_comun.bat"
if errorlevel 1 goto :error

set "RESPALDOS=%SR_ROOT%\data\backups"
set "LISTA=%TEMP%\superrestaurant-respaldos-%RANDOM%-%RANDOM%.txt"
set "ENTRADA=%TEMP%\superrestaurant-entrada-%RANDOM%-%RANDOM%.txt"

if not exist "%RESPALDOS%" goto :sin_respaldos

dir /b /a-d /o-d "%RESPALDOS%\*.dump" 2>nul | findstr /n /r "^" > "%LISTA%"

set "N=0"
for /f "usebackq delims=" %%L in ("%LISTA%") do set /a N+=1
if "%N%"=="0" goto :sin_respaldos

echo.
echo Respaldos disponibles, del mas reciente al mas antiguo:
echo.
for /f "usebackq tokens=1,* delims=:" %%A in ("%LISTA%") do echo   %%A. %%B
echo.
echo   0. Cancelar
echo.
set "SEL="
set /p "SEL=Elige el numero del respaldo que quieres restaurar: "
if not defined SEL goto :cancelar

> "%ENTRADA%" set SEL
findstr /r "^SEL=[0-9][0-9]*$" "%ENTRADA%" >nul 2>nul
if errorlevel 1 goto :invalido
for /f "tokens=2 delims==" %%A in ('findstr /r "^SEL=[0-9][0-9]*$" "%ENTRADA%"') do set "SEL=%%A"

if not "%SEL:~6%"=="" goto :invalido
if %SEL% EQU 0 goto :cancelar
if %SEL% LSS 1 goto :invalido
if %SEL% GTR %N% goto :invalido

set "ELEGIDO="
for /f "usebackq tokens=1,* delims=:" %%A in ("%LISTA%") do (
  if %%A EQU %SEL% set "ELEGIDO=%%B"
)
if not defined ELEGIDO goto :invalido

echo.
echo Vas a restaurar: "%ELEGIDO%"
echo Esto reemplaza los datos actuales y no se puede deshacer.
echo.
set "CONF="
set /p "CONF=Escribe SI para continuar: "
if not defined CONF goto :cancelar
> "%ENTRADA%" set CONF
findstr /i /r "^CONF=SI$" "%ENTRADA%" >nul 2>nul
if errorlevel 1 goto :cancelar

echo.
echo Restaurando el respaldo...
echo No cierres esta ventana.
echo.
"%SR_NODE%" "%SR_ENTRY%" restore "%RESPALDOS%\%ELEGIDO%"
set "CODIGO=%ERRORLEVEL%"

if not "%CODIGO%"=="0" goto :error

echo.
echo Restauracion terminada correctamente.
echo.
call :limpiar
pause
exit /b 0

:cancelar
call :limpiar
echo.
echo Operacion cancelada. No se cambio ningun dato.
exit /b 0

:sin_respaldos
call :limpiar
echo.
echo Todavia no hay respaldos disponibles.
echo Crea un respaldo con "Respaldar.bat".
echo.
pause
exit /b 0

:invalido
call :limpiar
echo.
echo Opcion no valida. No se cambio ningun dato.
echo.
pause
exit /b 1

:error
call :limpiar
echo.
echo No se pudo restaurar el respaldo.
echo Los datos actuales no se borraron.
echo.
pause
exit /b 1

:limpiar
if defined LISTA del "%LISTA%" 2>nul
if defined ENTRADA del "%ENTRADA%" 2>nul
exit /b 0
