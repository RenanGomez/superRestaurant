# codex-selftest — comprobar que codex puede leer y escribir en este equipo

Nivel: **Trivial** (prueba del harness; no toca producto).

## Objetivo
Demostrar que el ejecutor de codex funciona: lectura de archivos, escritura y ejecución de un comando.

## Pasos
1. Ejecuta `Get-Content package.json -TotalCount 3` y conserva la salida.
2. Crea `codex-selftest.txt` en la raíz con el texto `ok`.
3. Ejecuta `Get-Content codex-selftest.txt`.

## Verificación (pegar salida real)
```
Get-Content package.json -TotalCount 3
Get-Content codex-selftest.txt
```

## Formato de salida
Informe de 4 líneas con la salida literal de los dos comandos.
