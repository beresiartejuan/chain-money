# Arquitectura

## Visión general

```text
chain-money
├── src/
│   ├── app/                        # Frontend + Route Handlers (Next.js App Router)
│   │   ├── _components/            # Compartidos entre segmentos: piggy-mark (isotipo),
│   │   │                           # logout-button, session-expired
│   │   ├── (auth)/                 # Rutas de autenticación (route group)
│   │   │   ├── _components/        # form-fields (campos de formulario)
│   │   │   ├── _lib/               # helpers puros de formularios (zod → errores)
│   │   │   ├── login/              # /login (page + login-form)
│   │   │   ├── recover/            # /recover (page + recover-form)
│   │   │   ├── register/           # /register (page + register-form)
│   │   │   └── layout.tsx
│   │   ├── api/
│   │   │   └── boxes/
│   │   │       └── [boxId]/
│   │   │           └── transactions/
│   │   │               └── route.ts  # GET sync incremental
│   │   ├── dashboard/              # Rutas privadas (proxy protege /dashboard)
│   │   │   ├── layout.tsx          # Header: marca + usuario (avatar + nombre → cuenta) + "Cerrar sesión"
│   │   │   ├── account/            # /dashboard/account: perfil, resumen, frase de recuperación y sesión
│   │   │   ├── _components/        # box-card, create-box-dialog, modal, ui, reveal-recovery-phrase…
│   │   │   ├── _lib/               # currency-ui (formato de moneda para UI)
│   │   │   ├── boxes/
│   │   │   │   └── [id]/           # Detalle de alcancía
│   │   │   │       ├── _components/  # confirm-dialog, reset-box, token-panel,
│   │   │   │       │                 # token-reveal-modal, transaction-form,
│   │   │   │       │                 # transaction-history
│   │   │   │       ├── _lib/         # history (tipo HistoryTransaction)
│   │   │   │       └── page.tsx
│   │   │   └── page.tsx            # Lista de alcancías
│   │   ├── redeem/                 # /redeem (page + redeem-form, canje de token)
│   │   ├── layout.tsx
│   │   ├── error.tsx               # Error boundary (muestra solo el digest)
│   │   ├── not-found.tsx           # 404 (inexistente y alcancía ajena, mismo texto)
│   │   ├── page.tsx                # Landing pública (server component)
│   │   └── globals.css             # + animación scroll-driven del libro contable
│   ├── db/                         # Capa de datos (solo servidor)
│   │   ├── schema.ts               # 6 tablas Drizzle + tipos inferidos
│   │   ├── index.ts                # Cliente Drizzle (libSQL) + server-only
│   │   └── __tests__/              # Tests contra DB real (createTestDb)
│   ├── lib/                        # Lógica pura compartida, sin I/O de Next
│   │   ├── money.ts                # Montos en unidades menores (int)
│   │   ├── currency.ts             # Monedas ISO 4217 + exponentes
│   │   ├── avatar.ts               # Avatares DiceBear (estilo + texto → SVG data URI), solo estilos CC0
│   │   ├── cursor.ts               # Cursores opacos (base64url con btoa/atob: NO usar Buffer, el polyfill del browser no soporta base64url)
│   │   ├── ids.ts                  # UUIDv7
│   │   ├── security-headers.ts      # Headers de seguridad + CSP con nonce (next.config y proxy)
│   │   ├── env.ts                  # Validación de env con zod (export `env`)
│   │   ├── recovery.ts             # Generación/parseo de recovery phrase
│   │   ├── recovery-words.ts       # Wordlist de 12 palabras
│   │   ├── crypto/                 # aead (AES-256-GCM), password (scrypt), token
│   │   ├── validation/             # Schemas zod: auth, box-name, transaction
│   │   ├── ui/                     # auth-messages (código de error → mensaje ES)
│   │   └── client/                 # Corre en el navegador
│   │       ├── balance-cache.ts    # Cálculo puro de balance + applyTransactions
│   │       └── sync.ts             # syncBox: delta incremental + storage
│   ├── server/                     # Backend de dominio (solo servidor)
│   │   ├── errors.ts               # AppError + códigos estables + toFieldErrors
│   │   ├── actions-helpers.ts      # withCurrentUser (sesión → userId, o unauthorized)
│   │   ├── busy-retry.ts           # withBusyRetry (reintentos ante SQLITE_BUSY)
│   │   ├── rate-limit.ts           # checkRateLimit (contador en tabla rate_limits)
│   │   ├── rate-limits.ts          # Tabla RATE_LIMITS (única fuente)
│   │   ├── auth/                   # service, session, cookies, recovery,
│   │   │                           # encryption-key + actions (Server Actions)
│   │   ├── boxes/                  # service + actions (createBox, listBoxes…)
│   │   ├── tokens/                 # service + actions (create/redeem/revoke…)
│   │   ├── transactions/           # service, sync (ASC), history (DESC),
│   │   │                           # balance (fórmula SQL única), config + actions
│   │   └── permissions/            # access (resolución efectiva) + assert (gate)
│   └── proxy.ts                    # Proxy de rutas (ex middleware, Next.js 16)
├── public/                         # Assets estáticos
│   └── landing/                    # Capturas del producto para la landing
├── docs/                           # Documentación del proyecto
├── drizzle/                        # Migraciones generadas por Drizzle Kit
├── .env                            # Variables de entorno locales (no commitear)
├── drizzle.config.ts               # Configuración de Drizzle Kit
├── vitest.config.mts               # Vitest: alias @, cobertura, umbrales
├── biome.json                      # Linter/formatter
├── next.config.ts
├── package.json
└── tsconfig.json
```

## Capas y reglas de dependencia

- **`src/lib/`**: funciones puras, sin `next/headers` ni I/O de servidor. El
  submódulo `client/` es lo único pensado para correr en el navegador
  (caché de balance y sync incremental); el resto lo consumen server y UI.
  **Nunca importa de `src/server/`** (ni siquiera tipos ni errores): si una
  validación en `lib` necesita reportar errores, devuelve un resultado puro
  (p. ej. `{ ok, fieldErrors }`) y el caller de
  server lo convierte a `ValidationError`. Lo fuerza el override de
  `noRestrictedImports` para `src/lib/**` en `biome.json` (corre en `pnpm lint`).
- **`src/server/`**: lógica de dominio. Los **services** reciben la db como
  primer parámetro (tipo `LibSQLDatabase`) y **no tocan `next/headers`**:
  son testeables con una DB real y reutilizables desde actions, Route
  Handlers o jobs. Los **actions** (`"use server"`) son la capa delgada:
  resuelven la sesión actual con `withCurrentUser` (`src/server/actions-helpers.ts`:
  sin sesión devuelve `unauthorized` sin lanzar), llaman al service y mapean los errores de
  dominio (`AppError.code`) a resultados con códigos estables para la UI.
- **`src/db/`**: schema Drizzle + cliente (import `server-only`; nunca en
  componentes `"use client"`).
- **`src/app/`**: páginas/componentes (React 19, Tailwind v4), Server
  Actions exportadas desde los módulos `actions.ts` de `src/server/*/`, y
  un único Route Handler (`src/app/api/boxes/[boxId]/transactions/route.ts`).
- **`src/proxy.ts`**: gate de rutas (Next.js 16 renombró `middleware.ts` a
  `proxy.ts`). Solo chequea la presencia de la cookie `cm_session`; la
  validación real de sesión la hace el server en cada action/página.
  `/` no redirige: sin sesión muestra la landing pública; con sesión lleva
  a `/dashboard`. Sin sesión, una ruta privada redirige a
  `/login?next=<pathname + query>` (armado con `searchParams`, así
  `/redeem?token=abc` vuelve a `/redeem?token=abc` tras loguear). El
  LoginForm lee `next` y lo valida con `safeInternalPath`. El `#hash` no
  llega al server, así que no se preserva.
- **Cookie de sesión huérfana**: si la cookie existe pero su sesión ya no
  está en la DB (expiró, o un recovery borró todas las sesiones), el proxy
  la deja pasar y la page no resuelve usuario. Redirigir a `/login` haría
  loop (el proxy manda las rutas de auth al dashboard si ve la cookie) y un
  Server Component no puede borrar cookies, así que las pages privadas
  (`/dashboard`, detalle de alcancía, `/redeem`) renderizan
  `<SessionExpired returnTo=…>`: su botón llama a la action `logout`
  (idempotente, expira la cookie) y recién después navega a
  `/login?next=…`.
- **Sesiones vencidas**: se borran de forma lazy (al presentarse la cookie)
  y oportunista (~5% de las creaciones de sesión, fire-and-forget, sin
  afectar el login si falla). Política completa en
  [`DATABASE.md`](./DATABASE.md#política-de-sesiones-vencidas).

## Permisos: módulo central

La autorización vive en `src/server/permissions/` y es **un solo lugar**:

- `access.ts` — resolución de acceso efectivo (`resolveEffectiveAccess`):
  owner ⇒ permisos completos; guest ⇒ permisos de la fila `box_access`.
  Incluye las partes puras (catálogo de permisos, unión de conjuntos,
  parseo/serialización tolerante del JSON de `permissions`).
- `assert.ts` — los gates únicos `assertPermission` / `requireBoxAccess` /
  `requireBoxOwner`: lanzan `NotFoundError` (404 oculto) o
  `PermissionError` según corresponda. `requireBoxOwner` es el gate de las
  operaciones solo-owner (renombrar, crear/listar/expirar/borrar tokens):
  box inexistente o extraño → 404; guest con `box_access` → 403. Todas las
  acciones de dominio (boxes, tokens, transactions) pasan por acá.

## Flujos de datos

### 1. Escritura: Server Action → service → Drizzle

```text
Componente cliente (form)
  → Server Action (src/server/<dominio>/actions.ts, "use server")
      · requireCurrentUser()  → sesión desde cookie (src/server/auth/session.ts)
      · checkRateLimit()       → si el endpoint es sensible (login, recover, reveal, redeem)
      · validate con zod       → schemas de src/lib/validation/
  → service (src/server/<dominio>/service.ts; db pasada por parámetro)
      · assertPermission()     → gate de permisos (src/server/permissions/)
      · escritura en Drizzle; operaciones multi-paso en transacción
        (BEGIN IMMEDIATE default del driver libSQL)
  → resultado o AppError; la action mapea el `code` del error y la UI
    muestra el mensaje correspondiente (mapeo estable código → texto)
```

Detalles clave:

- **Atribución forzada en el server**: autor y `createdAt` de cada
  transacción los asigna el server; el cliente no puede falsificarlos.
- **Límite de 5 alcancías**: guard atómico en `createBox` (count dentro de
  la misma transacción que inserta).
- **Regla `insufficient_funds`**: un `withdraw` mayor al balance se
  rechaza; la bandera vive en `src/server/transactions/config.ts` y el
  chequeo corre dentro de la transacción de DB (sin carreras).
- **Tope de saldo `balance_limit`**: un `deposit` que dejaría el saldo por
  encima de `MAX_BOX_BALANCE` (`Number.MAX_SAFE_INTEGER`, en
  `src/lib/money.ts`) se rechaza con `BalanceLimitExceededError` dentro de la
  transacción de DB (mismo lock que el withdraw). Llega a la UI como
  `balance_limit` (HTTP 422 en el Route Handler de sync).
- **Reset**: es una transacción de tipo `reset` con
  `amountMinor = -(balance previo)` (así el `SUM` del balance da 0); el
  balance queda en 0 pero el historial permanece intacto.
- **Reintentos ante `SQLITE_BUSY`**: el driver libSQL abre cada
  transacción con busy timeout 0, así que las escrituras con
  `db.transaction` (crear alcancía, deposit, withdraw, reset, canje de token,
  recovery) pasan por `withBusyRetry` (`src/server/busy-retry.ts`: 3
  intentos con backoff corto, solo ante `SQLITE_BUSY`; los errores de
  dominio nunca se reintentan).
- **Registro concurrente**: si dos registros con el mismo email pasan el
  chequeo previo, la violación de UNIQUE del insert se mapea a
  `email_taken` (nunca un 500).

### 2. Lectura incremental: Route Handler con cursor

```text
GET /api/boxes/[boxId]/transactions?cursor=<opaco>&limit=…
  → Route Handler (capa delgada): resuelve sesión, parsea query params,
    mapea AppError.code → status HTTP
  → src/server/transactions/sync.ts (service puro respecto al request)
      · authz vía módulo de permisos
      · delta ASC por la tupla (createdAt, id) — índice
        transactions_box_created_at_id_idx
      · cursor opaco (src/lib/cursor.ts) que codifica el punto de partida
        (precedencia: sinceTransactionId > since > sinceMs)
  → { transactions, nextCursor } | 400 cursor inválido | 403/404 sin acceso
```

Orden estable `(createdAt, id)`: determinista incluso cuando dos
transacciones comparten `createdAt`.

### 3. Caché incremental del cliente

```text
syncBox (src/lib/client/sync.ts, corre en el navegador)
  · lee el BalanceState guardado vía storage inyectable (SyncStorage;
    en producción envuelve localStorage; en tests, memoria)
  · pide el delta al endpoint con el cursor guardado
      → delta vacío: nada que aplicar
      → cursor inválido (resync completo): arranca desde cero
  · applyTransactions (src/lib/client/balance-cache.ts):
      deposit suma, withdraw resta, **reset normaliza balance a 0**
      (el historial previo de la caché no es confiable tras un reset)
  · persiste el nuevo estado y devuelve balance + transacciones para la UI
```

Ambos módulos son puros y testeados sin navegador: el storage y el
`fetchPage` son inyectados por quien integra. La sincronización los conecta en
`src/lib/client/box-sync.ts` (storage sobre `localStorage`, clave
`chain-money:balance:<boxId>`; `fetchPage` sobre
`GET /api/boxes/[boxId]/transactions`, con 400 de cursor / 404 de ancla →
`InvalidCursorError`). El hero de la vista de alcancía
(`boxes/[id]/_components/live-balance.tsx`) corre `syncBox` al montar y
cada vez que cambia el balance del server (tras `router.refresh()`), solo
con `view:transactions`: la primera vez descarga todo, después únicamente
el delta desde el cursor. El número mostrado sigue siendo el del server
(autoritativo); si la caché difiere se descarta, y un fallo de sync muestra
un banner genérico. La caché guarda balance/cursor, no las filas: el
historial visible sigue su propio service DESC.

### 4. Historial de la UI (más nueva primero)

El historial de la vista detalle **no** usa el endpoint de sync (ASC,
pensado para el delta incremental): tiene su propio service DESC, así el
movimiento recién registrado aparece arriba tras el `router.refresh()`.

```text
page.tsx (RSC, /dashboard/boxes/[id])
  → getTransactionHistoryPage(db, userId, boxId)   [src/server/transactions/history.ts]
      · gate: requireBoxAccess + view:transactions (404 oculto / 403)
      · DESC por (createdAt, id), cursor `before` exclusivo, limit + 1
        (mismo índice transactions_box_created_at_id_idx, en reversa)
      · página de TRANSACTION_HISTORY_PAGE_SIZE (20), decidida en el server
  → resolveAuthorNames(db, ids, currentUserId)  (una query; el usuario actual = "Vos")
  → <TransactionHistory initialTransactions initialNextCursor authorNames>
"Cargar anteriores" (cliente)
  → loadTransactionHistoryAction(boxId, nextCursor)   [Server Action, capa delgada]
      · requireCurrentUser, parseCursor (inválido → validation), service,
        resolveAuthorNames → { ok, transactions, nextCursor, hasMore, authorNames }
  → el componente agrega al final, dedupea por id y mezcla authorNames
```

- Tras un `router.refresh()` el componente se re-alinea con la primera
  página; un "Cargar anteriores" en vuelo con el cursor viejo se descarta
  (contador `epoch`), para no dejar huecos.
- La page memoiza `getBox` por request con `cache()` de React (lo comparten
  `generateMetadata` y la page), igual que `getCurrentUser`.
- Los **montos en pantalla** (balances, monto del modal de reset y montos del
  historial) usan `formatMinorUnitsDisplay`
  (`src/app/dashboard/_lib/currency-ui.ts`): `formatSignedMinorUnits`
  (`src/lib/money.ts`, los balances pueden ser negativos si se habilita
  `ALLOW_NEGATIVE_BALANCE`) más miles agrupados con un espacio fino sin
  quiebre (U+202F) y `.` como decimal (el input de monto espera `.`). Es
  puro, sin `Intl`, así que server e hidratación coinciden.
  `formatFromMinorUnits`/`formatSignedMinorUnits` quedan para valores
  crudos.
- **Historial agrupado por día** (títulos "Hoy", "Ayer", "5 oct 2026"). Las
  fechas se arman a mano en `_lib/history-dates.ts`. El server no conoce la
  zona del usuario: server y primer render del cliente muestran UTC (con
  sufijo " UTC" y sin "Hoy"/"Ayer"); al hidratar,
  `useSyncExternalStore(subscribeNoop, () => true, () => false)` pasa a
  hora local y a títulos relativos, sin Effect ni mismatch.

## Backend

- Next.js provee el backend a través de:
  - **Server Actions** (acciones asíncronas exportadas desde archivos `"use server"` en `src/server/*/actions.ts`).
  - **Route Handlers**: hoy solo el de sync incremental
    (`src/app/api/boxes/[boxId]/transactions/route.ts`).
- La capa de datos se encuentra en `src/db/` y se consume exclusivamente
  desde el servidor.

## Base de datos

- **Drizzle ORM** sobre **Turso (libSQL)**.
- Drizzle Kit gestiona migraciones, incluida una custom con los triggers de
  inmutabilidad de `transactions`.
- Ver [`DATABASE.md`](./DATABASE.md) para detalles.

## Tema de marca

La identidad visual de toda la app es la de la landing (derivada de
`docs/images/hero.png`): **dark-first, una sola paleta, sin variantes
`dark:`**. Los tokens viven en `src/app/globals.css` (`@theme` de Tailwind
v4) y se consumen con clases semánticas:

| Token | Uso |
|---|---|
| `bg-canvas` | Fondo de la app (`#040b09`, verdoso casi negro). |
| `bg-surface` | Cards, paneles, modales (`#0c1512`). |
| `bg-elevated` | Inputs y filas dentro de una card (`#14211c`). |
| `text-fg` | Texto principal (`#f2f7f4`). |
| `text-muted` | Texto secundario (`#9db3a9`). |
| `text-faint` | Texto terciario / hairlines de texto (`#647870`). |
| `border-line` | Hairline de cards/paneles (blanco al 8%). |
| `border-rowline` | Hairline interna (blanco al 5%). |
| `bg-accent` / `text-accent` | Acento verde-agua único (`#2ee19b`). |
| `bg-accent-dim` | Relleno tenue del acento (badges, banners de éxito). |

Reglas:

- El **acento es único**: primarios yCTAs en `bg-accent` con texto negro;
  hover con glow `shadow-[0_0_16px_rgba(46,225,155,0.35)]`.
- **Deposit/plus = acento** (`text-accent`); rojo (`text-red-400`) solo para
  extracciones y destructivo; ámbar (`text-amber-400`) solo para reset y su
  badge; el toggle Depósito/Extracción usa `peer-checked:bg-accent/15`.
- Balances y montos en **Geist Mono** (`font-mono tabular-nums`), la "voz
  de libro contable".
- Estados interactivos de inputs: `focus:border-accent/60` +
  `focus:ring-accent/15`; links: `text-accent underline`.
- No usar `zinc-*` ni `dark:` en componentes: si hace falta un color
  nuevo, agregar un token semántico en `@theme` y usarlo.
- Primitivas compartidas en `src/app/dashboard/_components/ui.tsx`: `Card`,
  `SmallButton` (secundario), `GhostButton` (acción silenciosa, ej.
  "Renombrar"), `PrimaryButton`, `Badge`, `CurrencyChip` (código de moneda
  en mono) y `Kicker` (rótulo mono en mayúsculas, como en la landing).
- `/dashboard/account` (link "Mi cuenta" en el header) usa
  `RevealRecoveryPhrase`: confirmación explícita en modal, luego la action
  `revealRecoveryPhrase` (sesión requerida, rate limit 3/hora, auditoría
  server-side). La frase vive solo en `useState` y se descarta al ocultar;
  los errores se mapean con `revealErrorMessage` (`src/lib/ui/recovery-messages.ts`).
- El isotipo (`PiggyMark`) vive en `src/app/_components/piggy-mark.tsx` y lo
  usan la landing, el layout `(auth)` y el header del dashboard.
- Las cards del dashboard son clickeables enteras con el patrón *stretched
  link*: un único `<Link>` en el nombre cuyo `::after` cubre la card
  (`relative` + `after:absolute after:inset-0`); las acciones internas van
  con `relative z-10` para quedar por encima.

## Headers de seguridad

Todas las respuestas (páginas, estáticos, redirects del proxy y Route
Handlers) llevan headers de seguridad. Se definen en un solo lugar:

- `src/lib/security-headers.ts` — funciones puras y testeadas
  (`src/lib/__tests__/security-headers.test.ts`): `buildSecurityHeaders`
  (todo menos la CSP de páginas), `buildContentSecurityPolicy({ nonce, isDevelopment })`
  y `generateNonce`.
- `next.config.ts` — `headers()` aplica `buildSecurityHeaders` a `source: "/(.*)"`
  y una CSP estática (`default-src 'none'`) a `/api/(.*)`.
- `src/proxy.ts` — genera un **nonce por request** y pone la CSP de páginas en
  los headers del request (Next lo lee de ahí para nonce-ar sus scripts) y de
  la respuesta (incluidos los redirects).

| Header | Valor |
|---|---|
| `Content-Security-Policy` | Ver directivas abajo. |
| `X-Frame-Options` | `DENY` (compatibilidad; la CSP ya trae `frame-ancestors 'none'`). |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `X-Content-Type-Options` | `nosniff` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains`, **solo con `NODE_ENV=production`**. |

CSP de páginas (con nonce, desde `src/proxy.ts`):

- `default-src 'self'`, `connect-src 'self'`, `form-action 'self'`,
  `base-uri 'self'`, `object-src 'none'`, `frame-ancestors 'none'`.
- `script-src 'self' 'nonce-<nonce>' 'strict-dynamic'`: **sin
  `'unsafe-inline'`**. Next pone el nonce en sus scripts inline (hidratación,
  payload RSC) y en los bundles; `'self'` es solo fallback de navegadores sin
  `strict-dynamic`. En desarrollo se agrega `'unsafe-eval'` (React reconstruye
  stacks de error con `eval`); en producción no aparece.
- `style-src 'self' 'unsafe-inline'`: se mantiene a propósito. React/Next
  emiten atributos `style` inline (no admiten nonce), además de Tailwind v4 y
  `next/font`; el riesgo de CSS inyectado es bajo frente al de scripts.
- `img-src 'self' data: blob:`, `font-src 'self' data:`. Las fuentes son
  `next/font/google`, que Next descarga y sirve desde el propio origen en build.

Costo del nonce: tiene que existir por request, así que **todas las páginas se
renderizan dinámicamente** (`await connection()` en `src/app/layout.tsx`;
`/`, `/login`, `/register`, `/recover` y `/_not-found` dejaron de ser
prerender estático y responden `Cache-Control: private, no-store`). Es
aceptable: son páginas livianas, casi todo el resto de la app ya era dinámico
(sesión/DB) y la guía de Next lo prevé. Si se quisiera volver a prerender, las
opciones son `experimental.sri` (hashes en vez de nonce; no se probó: en principio solo cubre
scripts con `src`, no los inline de hidratación) o volver a `'unsafe-inline'`.
**No activar `cacheComponents`/PPR** sin revisar esto: es incompatible con CSP
por nonce. Si se agrega una página que quede fuera del layout raíz, debe
llamar a `connection()` también.

La CSP es defensa en profundidad: la primera barrera contra XSS es el
escapado de React; **no usar `dangerouslySetInnerHTML`** sin revisión.

Al agregar un proveedor externo (analytics, un CDN de scripts, un iframe de
pago) hay que sumar su origen a la directiva correspondiente en
`buildContentSecurityPolicy` (con `strict-dynamic`, un `<script src>` externo
debe llevar el nonce vía `headers().get("x-nonce")`), y actualizar el test.

Verificación rápida contra un build de producción:

```bash
pnpm build && pnpm start -p 3200
curl -sI http://localhost:3200/login | grep -iE "content-security|x-frame|strict-transport"
curl -s http://localhost:3200/login | grep -o '<script[^>]*>' | head   # todos con nonce=
```

## Convenciones de rutas

- Usar import aliases `@/*` → `./src/*`.
- Agrupar funcionalidad por dominio en subcarpetas de `src/server/`; los
  assets privados de un segmento de UI van en `_components/` y `_lib/`.
- Mantener lógica de presentación separada de la lógica de datos.