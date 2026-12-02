@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
call "%~dp0_comun.bat"
if errorlevel 1 goto :error

set "RESPALDOS=%SR_ROOT%\data\backups"

if not exist "%RESPALDOS%" goto :sin_respaldos

set "N=0"
for /f "delims=" %%F in ('dir /b /a-d /o-d "%RESPALDOS%\*.dump" 2^>nul') do (
  set /a N+=1
  set "RESPALDO[!N!]=%%F"
)

if "%N%"=="0" goto :sin_respaldos

echo.
echo Respaldos disponibles, del mas reciente al mas antiguo:
echo.
for /l %%I in (1,1,%N%) do echo   %%I. !RESPALDO[%%I]!
echo.
echo   0. Cancelar
echo.
set "SEL="
set /p "SEL=Elige el numero del respaldo que quieres restaurar: "
set "SEL=%SEL: =%"
if not defined SEL goto :cancelar
if "%SEL%"=="0" goto :cancelar

for /f "delims=0123456789" %%X in ("%SEL%") do goto :invalido
if %SEL% LSS 1 goto :invalido
if %SEL% GTR %N% goto :invalido

set "ELEGIDO=!RESPALDO[%SEL%]!"
echo.
echo Vas a restaurar: !ELEGIDO!
echo Esto reemplaza los datos actuales y no se puede deshacer.
echo.
set "CONF="
set /p "CONF=Escribe SI para continuar: "
if /i not "%CONF%"=="SI" goto :cancelar

echo.
echo Restaurando el respaldo...
echo No cierres esta ventana.
echo.
"%SR_NODE%" "%SR_ENTRY%" restore "%RESPALDOS%\!ELEGIDO!"
set "CODIGO=%ERRORLEVEL%"

if not "%CODIGO%"=="0" goto :error

echo.
echo Restauracion terminada correctamente.
echo.
pause
exit /b 0

:cancelar
echo.
echo Operacion cancelada. No se cambio ningun dato.
exit /b 0

:sin_respaldos
echo.
echo Todavia no hay respaldos disponibles.
echo Crea un respaldo con "Respaldar.bat".
echo.
pause
exit /b 0

:invalido
echo.
echo Opcion no valida. No se cambio ningun dato.
echo.
pause
exit /b 1

:error
echo.
echo No se pudo restaurar el respaldo.
echo Los datos actuales no se borraron.
echo.
pause
exit /b 1
