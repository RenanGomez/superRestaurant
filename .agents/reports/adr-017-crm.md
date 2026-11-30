# adr-017-crm — hecha

Estado: DONE. Creado `docs/adr/ADR-017.md` (80 líneas); sin código, migraciones, otros documentos ni commits.
Fija: segmentos `new`/`recurring`/`inactive` con precedencia y umbrales del plan; preferencias derivadas (180 d, `minOrders = 5`); consentimiento solo-insertar con estado = último evento; retención/supresión LFPDPPP; 5 preguntas abiertas (P-1…P-5).
Evidencia (comando exacto y salida real):
```
PS> node -e "const s=require('fs').readFileSync('docs/adr/ADR-017.md','utf8'); console.log('\\uFFFD:', s.includes('\uFFFD')); console.log('tiene_ge:', s.includes('≥'), 'tiene_enie:', s.includes('días')); console.log('lineas:', s.split('\n').length)"
\uFFFD: false
tiene_ge: true tiene_enie: true
lineas: 81
```
`git status --short -- docs/adr` → `?? docs/adr/ADR-017.md` (solo el ADR nuevo).
NO VERIFICADO: plazos legales de retención (P-3) y quién captura el consentimiento en mostrador (P-4); quedan marcados para Emmanuel.
Siguiente: `crm-segments-sql` puede abrirse citando §2.1; `crm-consent`, citando §2.3.