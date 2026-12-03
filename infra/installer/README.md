# Instalador de Windows (Inno Setup)

Empaqueta el bundle de `tools/release/bundle.mjs` (`dist-release/superRestaurant-<ver>/`)
en un `setup.exe` por usuario, sin administrador, que instala en `C:\superRestaurant`.

## Compilar

Requiere Inno Setup 6.7.4 x64 (`ISCC.exe`). La ruta del bundle y la version se pasan con `/D`:

```powershell
ISCC.exe /DSourceDir="C:\ruta\dist-release\superRestaurant-1.0.0" `
         /DAppVersion=1.0.0 `
         /DOutputDir="C:\ruta\dist-installer" `
         infra\installer\superRestaurant.iss
```

Salida: `dist-installer\superRestaurant-<ver>-setup.exe`.

- `AppVersion` debe ser numerica (`1.0.0`); Inno la usa tambien en `VersionInfoVersion`.
- `SourceDir` debe contener `app\<ver>\`, `runtime\`, los `.bat` y `INVENTARIO.sha256`.
  Si falta algo, la compilacion falla.
- El instalador no firma el ejecutable: Windows SmartScreen mostrara el aviso habitual.

## Que hace

- Instala en `C:\superRestaurant` (el usuario puede cambiar la carpeta en el asistente).
- Copia `app\<ver>\`, `runtime\`, los `.bat` y `INVENTARIO.sha256`.
- Crea `app\current` como junction a `app\<ver>` (via `mklink /J`).
- Crea `data\{pgdata,storage,config,logs,backups,ca}` solo si no existen.
- Accesos directos: escritorio (opcional) e inicio > superRestaurant
  (Iniciar, Detener, Estado, Desinstalar).
- Al desinstalar elimina `app\` y `runtime\`; **conserva `data\`** (base, storage,
  secretos, logs y respaldos). Actualizar tampoco toca `data\`.

## Verificacion

No se pudo compilar en el entorno de la tarea (sin Inno Setup ni red). La verificacion
real es el CI (`windows-latest`, Inno 6.7.4): compilar con `/D` y luego ejecutar
`setup.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART` en la prueba de instalacion limpia
(OL-80). Comprobar que `app\current` existe, que los accesos directos apuntan al
`.bat`, y que tras desinstalar solo queda `data\`.
