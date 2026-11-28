VEREDICTO: APROBAR  
P1 cerrado por inspección: `--remote-only` queda en `argv[2]`, que es la posición que consume el runner.  
No encontré otro llamador directo sin modo explícito ni hallazgos nuevos en el diff.  
Verificación:
```text
node -e "process.argv.push('run-capture-schema-verification','--remote-only'); console.log(JSON.stringify(process.argv.slice(2)))"
["--remote-only"]
```
NO VERIFICADO: ejecución completa del comando; el brief prohíbe ejecutar el verificador.  
NO ESCRITO: `agents_out/reports/rev-o5-p3-capture-r2.md`; el entorno permite solo lectura.