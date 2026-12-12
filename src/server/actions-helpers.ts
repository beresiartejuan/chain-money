import { requireCurrentUser } from "@/server/auth/session";
import { UnauthorizedError } from "@/server/errors";

/**
 * Helpers compartidos por las Server Actions (`src/server/<dominio>/actions.ts`).
 * Este módulo NO es "use server": exporta utilidades, no actions.
 */

/**
 * Fallo que devuelve cualquier action cuando no hay sesión activa. Encaja en
 * todas las uniones de resultado de las actions, porque cada una incluye
 * `{ code: "unauthorized" }` en su `error`.
 */
export type UnauthorizedActionFailure = {
  ok: false;
  error: { code: "unauthorized" };
};

/**
 * Ejecuta `run` con el id del usuario de la sesión actual.
 *
 * - Sin sesión (o expirada): devuelve `{ ok: false, error: { code: "unauthorized" } }`
 *   sin lanzar y sin ejecutar `run`. Así la UI renderiza el estado de "logueate".
 * - Cualquier otro error de `requireCurrentUser` (p. ej. la DB caída al
 *   resolver la sesión) se re-lanza: es un fallo inesperado, no de sesión.
 * - Los errores que lance `run` NO se capturan acá: cada action mapea sus
 *   `AppError` a su propio código de resultado.
 */
export async function withCurrentUser<T>(
  run: (userId: string) => Promise<T>,
): Promise<T | UnauthorizedActionFailure> {
  let userId: string;
  try {
    const user = await requireCurrentUser();
    userId = user.id;
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return { ok: false, error: { code: "unauthorized" } };
    }
    throw error;
  }

  return run(userId);
}
