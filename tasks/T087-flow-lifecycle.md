# T087 — Tests de flujo: lifecycle (register→recovery→login)

- **Fase:** 9 · Cierre
- **Estado:** ✅
- **Depende de:** T039

## Objetivo

E2E de la vida de una cuenta contra DB real.

## Alcance

- `src/server/__tests__/flows/lifecycle.test.ts` (DB file temporal):
  - register → sesión activa → logout,
  - recovery con frase → password nuevo → login ok,
  - sesiones viejas muertas,
  - login con password viejo falla.

## Criterios de aceptación

- [x] Flujo completo en verde con DB real.

## Tests

- `flows/lifecycle.test.ts`.