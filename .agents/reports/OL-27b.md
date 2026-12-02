## Estado: done — P1/P2 de #218 corregidos; commit local en `harness/OL-27b`.
## Qué hice
- `Restaurar.bat`: `SEL` solo dígitos/rango y `CONF`=`SI`, validados antes de usarse; sin interpolar ni echo de la entrada; sin `EnableDelayedExpansion` y lista con `findstr /n` que conserva `!`, `%`, `&` y espacios.
- `Restablecer-Acceso.bat`: las dos confirmaciones exigen `SI` exacto mediante el mismo validador; temporales limpiados.
## Archivos tocados: `infra/local/bat/Restaurar.bat`, `infra/local/bat/Restablecer-Acceso.bat`
## Verificación
```text
$ git diff --check; echo rc=$?
rc=0
$ cmd //c "C:\Users\EMMANU~1\AppData\Local\Temp\opencode\ol27b-files.cmd"
  5. a!b.dump
NO_INJECTION
```
## Riesgos / dudas: NO VERIFICADO: no ejecuté los .bat (indicación del brief); validé las primitivas en scripts temporales aislados.
## Notas propuestas: ninguna
