"use server";

import { db } from "@/db";
import { withCurrentUser } from "@/server/actions-helpers";
import type { ErrorCode } from "@/server/errors";
import { NotFoundError, ValidationError } from "@/server/errors";
import { type UpdateAvatarResult, updateAvatar } from "./service";

/** Resultado de `updateAvatarAction`. */
export type UpdateAvatarActionResult =
  | ({ ok: true } & UpdateAvatarResult)
  | {
      ok: false;
      error:
        | { code: "unauthorized" }
        | { code: "validation"; fieldErrors: Record<string, string[]> }
        | { code: "not_found" };
    };

/**
 * Guarda el avatar (estilo + texto semilla) del usuario de la sesión. Solo
 * puede modificar el propio: el id sale de la sesión, nunca del cliente.
 */
export async function updateAvatarAction(
  input: unknown,
): Promise<UpdateAvatarActionResult> {
  return withCurrentUser(async (userId): Promise<UpdateAvatarActionResult> => {
    try {
      const avatar = await updateAvatar(db, userId, input);
      return { ok: true, ...avatar };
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
      throw error;
    }
  });
}
