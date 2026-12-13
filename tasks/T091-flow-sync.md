# T091 — Tests de flujo: sync delta exacto

- **Fase:** 9 · Cierre
- **Estado:** ✅
- **Depende de:** T080

## Objetivo

E2E de la sincronización incremental.

## Alcance

- `flows/sync.test.ts`:
  - A sincroniza (estado inicial),
  - B agrega 3 transacciones,
  - A resincroniza → descarga exactamente 3, balance coherente,
  - reset de B → A resincroniza → balance 0 en cliente.

## Criterios de aceptación

- [x] Delta exacto y balance coherente end-to-end.

## Tests

- `flows/sync.test.ts`.

## Implementación

`src/server/__tests__/flows/sync.test.ts` (helpers en `flows/helpers/sync-helpers.ts`): cliente real (`createBoxSync` + `createFetchPage`) conectado por un `fetchImpl` al Route Handler `GET` real y DB real. Cubre delta exacto (3), paginación, reset (delta 1, balance 0), cursor corrupto/ajeno (T068), 404 sin permiso y empates de `createdAt`. Encontró un bug real, ya corregido: un 404 con ancla (usuario sin acceso) se leía como cursor inválido y el resync pisaba la caché guardada con un estado vacío. Ahora `fullResync` restaura el estado previo si falla antes de bajar la primera página por algo que no es un cursor rechazado (acceso, red); un cursor rechazado de nuevo sí deja el estado vacío (T068).
