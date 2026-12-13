# Desarrollo local

## Requisitos

- Node.js ≥ 22 (`engines` en `package.json`; CI corre en Node 24, y `@types/node` sigue esa versión).
- pnpm (`packageManager: pnpm@10.30.3`).

## Setup inicial

```bash
pnpm install

# Crear variables de entorno
pnpm exec cp .env.example .env
# Editar .env con TURSO_DATABASE_URL (p. ej. file:./local.db) y TURSO_AUTH_TOKEN
# (puede quedar vacío para file: locales).
#
# ENCRYPTION_KEY es opcional en desarrollo y requerida en producción
# (clave de 32 bytes en base64, para AES-256-GCM):
#   openssl rand -base64 32
```

## Comandos

| Comando | Descripción |
|---|---|
| `pnpm dev` | Levanta Next.js en modo desarrollo. |
| `pnpm build` | Build de producción. |
| `pnpm start` | Inicia servidor de producción. |
| `pnpm lint` | Ejecuta Biome check (lint + formato + orden de imports). |
| `pnpm lint:fix` | Biome check aplicando los fixes seguros. |
| `pnpm format` | Formatea con Biome. |
| `pnpm typecheck` | `next typegen && tsc --noEmit` (genera los tipos de rutas de Next antes de chequear). |
| `pnpm check` | Lint + typecheck + tests: lo mínimo antes de commitear. |
| `pnpm test` | Corre la suite completa de Vitest (una pasada). |
| `pnpm test:watch` | Vitest en modo watch (típico durante desarrollo). |
| `pnpm test:coverage` | Cobertura V8 con umbrales (lines/functions ≥ 80, branches ≥ 70 sobre `src/lib` + `src/server`). Genera `coverage/` en texto, HTML y `json-summary`. |
| `pnpm db:generate` | Genera migraciones de Drizzle. |
| `pnpm db:migrate` | Aplica migraciones. |
| `pnpm db:push` | Push del schema a la DB. |
| `pnpm db:studio` | Abre Drizzle Studio. |

Para `db:*` en desarrollo usar override local para no tocar la DB remota:

```bash
TURSO_DATABASE_URL=file:./local.db pnpm db:migrate
```

Ver [`DATABASE.md`](./DATABASE.md) para variables, migraciones custom y triggers.

## Tests

- Framework: **Vitest** (`vitest.config.mts`: alias `@` → `src/`, entorno
  `node`, cobertura V8 con umbrales).
- Suite actual: **771 tests en 79 archivos**, todos unitarios/de integración/de flujo, sin navegador:
  - `src/lib/**/__tests__/`: módulos puros (money, currency, cursor, ids,
    crypto, recovery, env, validación, caché de balance, sync).
  - `src/server/**/__tests__/`: services contra **DB real** (`file:`
    temporal vía `createTestDb` en `src/db/__tests__/helpers.ts`), actions,
    rate limits, auditoría anti-edición/borrado.
  - `src/db/__tests__/`: schema y triggers de inmutabilidad contra DB real.
  - `src/server/__tests__/flows/` (T087–T091): flujos encadenados contra DB
    real: lifecycle de la cuenta, alcancías, transacciones inmutables + reset,
    compartir con tokens y sync incremental (el cliente real de
    `src/lib/client` conectado por `fetch` al Route Handler real).
  - La UI por permisos (T079) se verifica con la función pura `boxViewState`
    y el render a HTML de servidor, también sin navegador.
- **Sin tests E2E de navegador** (Playwright o similar): decisión del owner.
  Los flujos se prueban a nivel de servicio/handler, que es donde vive la
  lógica; lo puramente visual se verifica a mano.
- Convención de tests: los archivos viven en `__tests__/` junto al módulo
  que prueban; los helpers de dominio compartidos en `__tests__/helpers.ts`
  (p. ej. `createTestDb`). Ver [`DATABASE.md`](./DATABASE.md) para el detalle
  de la DB de test.

### Cobertura (qué se mide y qué no)

- Reporte: `pnpm test:coverage` (V8) → tabla en terminal + HTML en
  `coverage/` + `coverage-summary.json` (consumido por CI). Los umbrales
  (80% líneas / 80% funciones / 70% ramas) fallan la corrida si no se
  alcanzan: son el gate, no una meta informativa.
- Incluye `src/lib/**` y `src/server/**`; excluye UI (`src/app/**`, sin
  tests por decisión del owner), el generador `src/db` y las pruebas.
- Exclusiones justificadas en `vitest.config.mts`:
  - `src/server/**/actions.ts` y `src/server/auth/recovery-actions.ts`:
    wrappers delgados de Server Actions ("use server") cuya lógica vive en
    los services (≥ 90% cubiertos); el glue de request no ejecuta en Vitest.
  - `src/server/auth/session.ts`: glue de cookies con `next/headers` —
    `cookies()` lanza fuera del scope de un request (verificado); cada
    función delega en `resolveSessionUser`/`createSessionRow` (≥ 93%).
- Cobertura actual: **98.2% líneas / 95.6% ramas / 100% funciones**. Los
  reintentos ante `SQLITE_BUSY` y las carreras de canje de tokens se cubren
  simulando la contención con Proxies sobre la DB real (ver
  `busy-retry.test.ts` y `redeem-races.test.ts`), no con sleeps ni flujos
  frágiles.

## CI (GitHub Actions)

`.github/workflows/ci.yml` corre en cada push a `main` y en PRs, con dos
jobs paralelos:

- **quality**: `pnpm lint` + `pnpm typecheck` + `pnpm build` (con env de
  CI dummy: `TURSO_DATABASE_URL=file:./ci.db` y una `ENCRYPTION_KEY` dummy,
  nunca secretos reales).
- **test**: `pnpm test:coverage` — los umbrales de Vitest son el gate; si
  bajan, el job falla. La tabla resumen se publica en el Job Summary
  (`scripts/coverage-summary.mjs`) y el reporte completo queda como
  artefacto descargable 7 días.

Los tests no necesitan servicios externos: cada suite levanta su SQLite
temporal (`file:`), así que CI corre sin DB remota ni secretos.

## Convenciones de código

### Service / action (patrón por dominio)

- **Service** (`src/server/<dominio>/service.ts`): lógica de negocio pura
  respecto al request. Recibe la **db como primer parámetro** y **no toca
  `next/headers`**: así es testeable con una DB real y reutilizable desde
  actions, Route Handlers o jobs.
- **Action** (`src/server/<dominio>/actions.ts`, `"use server"`): capa
  delgada. Resuelve la sesión (`requireCurrentUser`), valida con zod si
  corresponde, llama al service y **mapea los errores de dominio** a
  resultados con códigos estables (`AppError.code`) que la UI interpreta.
- Toda escritura con `db.transaction` va envuelta en `withBusyRetry`
  (`src/server/busy-retry.ts`): el driver libSQL abre las transacciones con
  busy timeout 0 y una escritura concurrente fallaría al instante.
- Errores de dominio en `src/server/errors.ts` (junto con `toFieldErrors`,
  zod → `fieldErrors` por campo): la UI compara **códigos**,
  nunca mensajes.

### Permisos centralizados

Toda autorización pasa por `src/server/permissions/`:

- `access.ts`: `resolveEffectiveAccess` — único lugar que responde qué puede
  hacer un usuario sobre una alcancía (owner ⇒ todo; guest ⇒ permisos de su
  fila `box_access`).
- `assert.ts`: gates `assertPermission` / `requireBoxAccess` /
  `requireBoxOwner` (operaciones solo-owner) que lanzan los errores de
  dominio (`PermissionError`, `NotFoundError` con 404 oculto).

No resolver permisos ad-hoc dentro de un service: agregar el caso al
módulo de permisos.

### Rate limits

Fuente única en `src/server/rate-limits.ts` (tabla `RATE_LIMITS`, T083) +
primitiva `checkRateLimit(db, key, limit, windowMs)` (async) en
`src/server/rate-limit.ts`: contador de ventana fija en la tabla `rate_limits`
de Turso, compartido entre instancias (upsert atómico; limpieza oportunista
de ventanas vencidas). Ante un error de DB es **fail-closed** (el error se
propaga): login/recover/reveal/redeem usan la misma DB enseguida, así que no
se pierde disponibilidad y fail-open permitiría saltarse el límite
provocando errores. `SQLITE_BUSY` se reintenta con `withBusyRetry`. En tests
se limpia con `await resetRateLimit(db, key)`. Valores vigentes:

| Punto | Límite | Ventana | Key |
|---|---|---|---|
| `login` | 5 intentos | 1 min | `login:{email}` |
| `recover` | 5 intentos | 10 min | `recover:{email}` |
| `reveal` (recovery phrase) | 3 intentos | 1 h | `reveal:{userId}` |
| `redeem` (canje de token) | 10 intentos | 1 min | `redeem:{userId}` |

El formato `keyPrefix:identifier` es parte del contrato (los tests
construyen keys con esos literales): no cambiarlo sin revisar los tests.

### Lint (Biome)

`biome.json` parte de `recommended` y suma reglas más estrictas que el
código ya cumplía (así quedan fijadas): imports/variables/parámetros sin
usar, `import type` obligatorio, sin `!` (non-null assertion), sin `any`,
bloques `{}` siempre, `forEach` → `for…of`, sin ciclos de imports,
dependencias declaradas en `package.json` y `noFloatingPromises` /
`noMisusedPromises` (promesas sin `await`). `console.log` está prohibido
fuera de `scripts/`: usar `console.info` / `console.warn` / `console.error`
(p. ej. el log de auditoría del reveal usa `console.info`). Las reglas
`nursery` dependen de la versión exacta de Biome (pineada en
`package.json`): revisarlas al actualizarla.

Los tests corren con `testTimeout: 15_000` (`vitest.config.mts`): con todos
los workers en paralelo, las suites que pegan contra SQLite real + scrypt
pueden pasar el default de 5s sin estar colgadas.

## Flujo típico

1. Definir o modificar tablas en `src/db/schema.ts`.
2. Ejecutar `pnpm db:push` para iterar rápido en local, o `pnpm db:generate` + `pnpm db:migrate` para un entorno con control de migraciones.
3. Implementar la lógica en el service del dominio (db por parámetro, sin `next/headers`) y la Server Action delgada encima.
4. Implementar la UI en `src/app/`.
5. `pnpm check` (lint + typecheck + tests; o `pnpm test:watch` sobre el módulo tocado mientras iterás) antes de commitear.