import type { EffectiveAccess } from "@/server/permissions/access";
import { hasPermission } from "@/server/permissions/access";

/**
 * T079 — Mapeo permisos efectivos → qué muestra la vista de una alcancía.
 *
 * Función pura (sin React ni DB): la page la usa para decidir el render y los
 * tests fijan la matriz completa (owner / guest view / view+create / todos),
 * así no hace falta un navegador para verificar la UI por permisos.
 *
 * Reglas:
 * - Sin `view:transactions` (no debería pasar: el canje exige `view`, pero la
 *   vista degrada): sin historial ni sync, con aviso de falta de permiso.
 * - Sin `create:transactions`: sin formulario y con banner "solo lectura".
 * - Sin `reset:box`: sin botón de reset.
 * - No owner: sin panel de tokens (y, en el dashboard, sin "Renombrar").
 *
 * La UI solo oculta: la autorización real está en el server (cada action y
 * `requireBoxAccess`/`requireBoxOwner` la vuelven a exigir).
 */
export type BoxViewState = {
  /** Formulario "Nuevo movimiento". */
  showTransactionForm: boolean;
  /** Banner "solo lectura" (en lugar del formulario). */
  showReadOnlyBanner: boolean;
  /** Botón "Reset" del hero. */
  showReset: boolean;
  /** Historial (y sync incremental del balance); si no, aviso sin permiso. */
  showHistory: boolean;
  /** Panel "Compartir" (tokens): solo owner. */
  showTokenPanel: boolean;
  /** Badge "Compartida" junto al nombre. */
  showSharedBadge: boolean;
};

export function boxViewState(
  access: Pick<EffectiveAccess, "isOwner" | "permissions">,
): BoxViewState {
  const canCreate = hasPermission(access, "create:transactions");
  return {
    showTransactionForm: canCreate,
    showReadOnlyBanner: !canCreate,
    showReset: hasPermission(access, "reset:box"),
    showHistory: hasPermission(access, "view:transactions"),
    showTokenPanel: access.isOwner,
    showSharedBadge: !access.isOwner,
  };
}
