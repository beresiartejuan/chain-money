"use server";

import { db } from "@/db";
import { withCurrentUser } from "@/server/actions-helpers";
import {
  type CreateBoxInput,
  createBox as createBoxInDb,
  MAX_BOXES_PER_USER,
  renameBox as renameBoxInDb,
} from "@/server/boxes/service";
import {
  type ErrorCode,
  LimitReachedError,
  NotFoundError,
  PermissionError,
  ValidationError,
} from "@/server/errors";

/**
 * Server action de creación de alcancías (capa delgada): resuelve la sesión
 * con `withCurrentUser` y delega toda la lógica (validación, límite
 * atómico e insert) a `service.ts`. Devuelve resultados tipados y
 * serializables: los errores de dominio se convierten en
 * `{ ok: false, error: { code, ... } }`; los inesperados se propagan y Next
 * los redacta antes de llegar al cliente.
 */

/** Éxito de createBox: la alcancía tal como quedó en la DB. */
export type CreateBoxActionSuccess = {
  ok: true;
  box: {
    id: string;
    ownerId: string;
    name: string;
    currency: string;
    createdAt: number;
    updatedAt: number;
  };
};

/** Fallo tipado devuelto por la action: `code` estable para la UI. */
export type CreateBoxActionError =
  | { code: "unauthorized" }
  | { code: "validation"; fieldErrors: Record<string, string[]> }
  | {
      code: "limit_reached";
      maxBoxes: typeof MAX_BOXES_PER_USER;
    };

/** Unión de resultados de `createBoxAction`. */
export type CreateBoxActionResult =
  | CreateBoxActionSuccess
  | { ok: false; error: CreateBoxActionError };

/** Shape serializable de una box en las actions (igual en todos lados). */
type ActionBox = CreateBoxActionSuccess["box"];

/** Mapea la fila de DB al shape serializable de la action. */
function toActionBox(box: {
  id: string;
  ownerId: string;
  name: string;
  currency: string;
  createdAt: number;
  updatedAt: number;
}): ActionBox {
  return {
    id: box.id,
    ownerId: box.ownerId,
    name: box.name,
    currency: box.currency,
    createdAt: box.createdAt,
    updatedAt: box.updatedAt,
  };
}

/**
 * Crea una alcancía para el usuario con sesión activa. Devuelve
 * `{ ok: true, box }` o un error tipado: `unauthorized` (sin sesión, igual
 * que el resto de las actions: no lanza), `validation` (con `fieldErrors`
 * por campo) o `limit_reached` (cupo de 5 agotado; la UI puede mostrar el
 * tope con `maxBoxes`).
 */
export async function createBoxAction(
  input: CreateBoxInput,
): Promise<CreateBoxActionResult> {
  return withCurrentUser(async (userId): Promise<CreateBoxActionResult> => {
    try {
      const box = await createBoxInDb(db, userId, input);
      return { ok: true, box: toActionBox(box) };
    } catch (error) {
      if (error instanceof ValidationError) {
        return {
          ok: false,
          error: {
            code: "validation" satisfies ErrorCode,
            fieldErrors: error.fieldErrors,
          },
        };
      }
      if (error instanceof LimitReachedError) {
        return {
          ok: false,
          error: {
            code: "limit_reached" satisfies ErrorCode,
            maxBoxes: MAX_BOXES_PER_USER,
          },
        };
      }
      throw error; // errores inesperados: los redacta Next
    }
  });
}

/** Éxito de renameBox: la alcancía ya renombrada. */
export type RenameBoxActionSuccess = {
  ok: true;
  box: CreateBoxActionSuccess["box"];
};

/** Resultado de `renameBoxAction`. */
export type RenameBoxActionResult =
  | RenameBoxActionSuccess
  | {
      ok: false;
      error:
        | { code: "unauthorized" }
        | { code: "validation"; fieldErrors: Record<string, string[]> }
        | { code: "not_found" }
        | { code: "forbidden" };
    };

/**
 * Renombra una alcancía (T045): solo el owner puede hacerlo (un guest con
 * cualquier permiso recibe `forbidden`), y la box inexistente o ajena sin
 * relación responde `not_found` (no se filtra la existencia a extraños).
 */
export async function renameBoxAction(
  boxId: string,
  newName: string,
): Promise<RenameBoxActionResult> {
  return withCurrentUser(async (userId): Promise<RenameBoxActionResult> => {
    try {
      const box = await renameBoxInDb(db, userId, boxId, newName);
      return { ok: true, box: toActionBox(box) };
    } catch (error) {
      if (error instanceof ValidationError) {
        return {
          ok: false,
          error: {
            code: "validation" satisfies ErrorCode,
            fieldErrors: error.fieldErrors,
          },
        };
      }
      if (error instanceof NotFoundError) {
        return { ok: false, error: { code: "not_found" satisfies ErrorCode } };
      }
      if (error instanceof PermissionError) {
        return { ok: false, error: { code: "forbidden" satisfies ErrorCode } };
      }
      throw error;
    }
  });
}
