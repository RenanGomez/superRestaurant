Resultado: implementación preparada en [local-stack](C:/tmp/sr-wt/local-e2e-stack/tools/agentic/local-stack/), con el ajuste de puerto en la API y la guía actualizada.

Verificación:
```text
node tools/agentic/local-stack/stub-auth-smoke.mjs
Error: TLS generation failed: spawnSync powershell.exe EPERM
```

NO VERIFICADO: TLS, arranque completo, sesiones, rutas HTTP y apagado; el sandbox bloqueó PowerShell y el worktree no tiene dependencias. CodeGraph no está disponible. `git diff --check` y las comprobaciones sintácticas ejecutadas pasaron. La §10 de AGENTS.md consultada no contiene una plantilla de reporte.