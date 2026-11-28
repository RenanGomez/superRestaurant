Estado: implementado; cuatro comandos exit 0. Node desde apps/api.
```
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json
node .test-dist/reports.export.test.js
# pass 3
# fail 0
pnpm --filter @super-restaurant/api run typecheck
$ tsc --noEmit --project tsconfig.json
pnpm --filter @super-restaurant/api run lint
$ eslint --max-warnings=0 --config ../../eslint.config.mjs src
```
Cambio: token válido y handler real; principal solo actorId UUID.
