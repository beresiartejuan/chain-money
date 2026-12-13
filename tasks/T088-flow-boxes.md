# T088 — Tests de flujo: boxes (5 límite, rename, list)

- **Fase:** 9 · Cierre
- **Estado:** ✅
- **Depende de:** T071

## Objetivo

E2E del ciclo de alcancías.

## Alcance

- `flows/boxes.test.ts`:
  - crear 5 → 6ta rechazada,
  - rename owner ok / guest denegado,
  - list refleja propias + compartidas,
  - moneda inmutable desde creación.

## Criterios de aceptación

- [x] Flujo completo en verde.

## Tests

- `flows/boxes.test.ts`.