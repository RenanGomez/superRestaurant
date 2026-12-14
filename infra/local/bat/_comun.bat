@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "SR_ROOT="
set "SR_NODE="
set "SR_ENTRY="
set "RECUPERACION=0"
set "MARCADOR=apps\local-host\package.json"
if /i "%~1"=="recovery" (
  set "RECUPERACION=1"
  set "MARCADOR=tools\local-admin-recovery.mjs"
)

rem El layout instalado manda sobre el directorio de trabajo: un lanzador
rem instalado abierto desde el repositorio (o desde cualquier otra carpeta)
rem debe resolver la instalacion y no la copia de trabajo del repositorio.
for %%C in ("%~dp0." "%~dp0.." "%~dp0..\.." "%~dp0..\..\.." "%CD%") do (
  if not defined SR_ROOT (
    if exist "%%~fC\%MARCADOR%" set "SR_ROOT=%%~fC"
  )
  if not defined SR_ROOT (
    if exist "%%~fC\app\current\local-host\package.json" set "SR_ROOT=%%~fC"
  )
)

if not defined SR_ROOT (
  echo.
  echo No encontre la instalacion de superRestaurant.
  echo Ejecuta este archivo desde la carpeta de instalacion o desde el repositorio.
  endlocal & exit /b 1
)

if exist "%SR_ROOT%\app\current\local-host\dist\index.js" (
  set "SR_ENTRY=%SR_ROOT%\app\current\local-host\dist\index.js"
) else (
  set "SR_ENTRY=%SR_ROOT%\apps\local-host\dist\index.js"
)

if "%RECUPERACION%"=="0" (
  if not exist "%SR_ENTRY%" (
    echo.
    echo Falta la version compilada de superRestaurant.
    echo Ejecuta "pnpm --filter local-host build" o reinstala la aplicacion.
    endlocal & exit /b 1
  )
)

if exist "%SR_ROOT%\runtime\node\node.exe" (
  set "SR_NODE=%SR_ROOT%\runtime\node\node.exe"
) else (
  for /f "delims=" %%N in ('where node 2^>nul') do (
    if not defined SR_NODE set "SR_NODE=%%N"
  )
)

if not defined SR_NODE (
  echo.
  echo No encontre Node.js. Reinstala superRestaurant o agrega Node al PATH.
  endlocal & exit /b 1
)

set "SR_LOCAL_HOST_DATA_DIR=%SR_ROOT%\data"
set "SR_LOCAL_HOST_INSTALL_DIR=%SR_ROOT%"

endlocal & set "SR_ROOT=%SR_ROOT%" & set "SR_NODE=%SR_NODE%" & set "SR_ENTRY=%SR_ENTRY%" & set "SR_LOCAL_HOST_DATA_DIR=%SR_LOCAL_HOST_DATA_DIR%" & set "SR_LOCAL_HOST_INSTALL_DIR=%SR_LOCAL_HOST_INSTALL_DIR%"
exit /b 0
