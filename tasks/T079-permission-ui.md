# T079 — UI refleja permisos (ocultar/deshabilitar)

- **Fase:** 8 · UI producto
- **Estado:** ✅
- **Depende de:** T072, T046

## Objetivo

La UI respeta los permisos efectivos en toda la vista de alcancía.

## Alcance

- Mapeo permisos → UI:
  - sin `view:transactions`: no debería ocurrir (canje mínimo exige view), pero la vista degrada,
  - sin `create:transactions`: form oculto + banner "solo lectura",
  - sin `reset:box`: botón reset oculto,
  - no-owner: sin rename, sin panel de tokens.

## Criterios de aceptación

- [x] Matriz de permisos verificada (owner / guest view / guest view+create / guest all) con tests, sin navegador.

## Verificación

- Tests: `src/app/dashboard/boxes/[id]/_lib/__tests__/permissions-ui.test.ts` (matriz de los 4 perfiles + extraño + degradación sin `view`, y render del banner a HTML de servidor).

## Implementación

- `_lib/permissions-ui.ts`: `boxViewState({ isOwner, permissions })` es la única fuente de qué muestra la vista (formulario, banner de solo lectura, reset, historial, panel de tokens, badge "Compartida").
- `_components/read-only-banner.tsx`: el banner "Solo lectura" que reemplaza al formulario cuando falta `create:transactions` (antes el formulario simplemente desaparecía).
- La UI solo oculta: la autorización real sigue en el server (`requireBoxAccess` / `requireBoxOwner` en cada action).