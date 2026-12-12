"use server";

import { db } from "@/db";
import { withCurrentUser } from "@/server/actions-helpers";
import {
  type ErrorCode,
  NotFoundError,
  OwnBoxRedeemError,
  PermissionError,
  RateLimitError,
  TokenAlreadyRedeemedError,
  TokenExpiredError,
  TokenInvalidError,
  ValidationError,
} from "@/server/errors";
import {
  createToken as createTokenInDb,
  expireToken as expireTokenInDb,
  redeemToken as redeemTokenInDb,
  revokeToken as revokeTokenInDb,
} from "@/server/tokens/service";

/**
 * Server actions de tokens (capa delgada, T049/T050): resuelven la sesión
 * con `withCurrentUser` y delegan toda la lógica a `service.ts`.
 * Devuelven resultados tipados y serializables: los errores de dominio se
 * convierten en `{ ok: false, error: { code, ... } }`; los inesperados se
 * propagan y Next los redacta antes de llegar al cliente.
 */

/** Éxito de createToken: el token crudo se muestra UNA vez y ya no vuelve. */
export type CreateTokenActionSuccess = {
  ok: true;
  token: string;
  id: string;
  prefix: string;
  permissions: string[];
};

/** Fallo tipado devuelto por `createTokenAction`. */
export type CreateTokenActionError =
  | { code: "validation"; fieldErrors: Record<string, string[]> }
  | { code: "not_found" }
  | { code: "forbidden" }
  | { code: "unauthorized" };

/** Unión de resultados de `createTokenAction`. */
export type CreateTokenActionResult =
  | CreateTokenActionSuccess
  | { ok: false; error: CreateTokenActionError };

/**
 * Crea un token de un solo uso para compartir la alcancía `boxId` (T049).
 * Solo el owner puede crearlo; el token crudo vuelve en el resultado una
 * única vez (en DB queda solo el hash).
 */
export async function createTokenAction(
  boxId: string,
  permissions: string[],
): Promise<CreateTokenActionResult> {
  return withCurrentUser(async (userId): Promise<CreateTokenActionResult> => {
    try {
      const result = await createTokenInDb(db, userId, boxId, permissions);
      return {
        ok: true,
        token: result.token,
        id: result.id,
        prefix: result.prefix,
        permissions: result.permissions,
      };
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
      throw error; // errores inesperados: los redacta Next
    }
  });
}

/** Éxito de redeemToken: la UI redirige a la alcancía. */
export type RedeemTokenActionSuccess = {
  ok: true;
  boxId: string;
};

/** Fallo tipado devuelto por `redeemTokenAction`. */
export type RedeemTokenActionError =
  | { code: "token_invalid" }
  | { code: "token_expired" }
  | { code: "token_already_redeemed" }
  | { code: "own_box_redeem" }
  | { code: "rate_limited"; retryAfterMs: number }
  | { code: "unauthorized" };

/** Unión de resultados de `redeemTokenAction`. */
export type RedeemTokenActionResult =
  | RedeemTokenActionSuccess
  | { ok: false; error: RedeemTokenActionError };

/**
 * Canjea un token crudo (T050): otorga a la sesión actual el acceso que
 * describe el token. La UI usa `boxId` del resultado para redirigir.
 */
export async function redeemTokenAction(
  rawToken: string,
): Promise<RedeemTokenActionResult> {
  return withCurrentUser(async (userId): Promise<RedeemTokenActionResult> => {
    try {
      const { boxId } = await redeemTokenInDb(db, userId, rawToken);
      return { ok: true, boxId };
    } catch (error) {
      if (error instanceof TokenInvalidError) {
        return {
          ok: false,
          error: { code: "token_invalid" satisfies ErrorCode },
        };
      }
      if (error instanceof TokenExpiredError) {
        return {
          ok: false,
          error: { code: "token_expired" satisfies ErrorCode },
        };
      }
      if (error instanceof TokenAlreadyRedeemedError) {
        return {
          ok: false,
          error: { code: "token_already_redeemed" satisfies ErrorCode },
        };
      }
      if (error instanceof OwnBoxRedeemError) {
        return {
          ok: false,
          error: { code: "own_box_redeem" satisfies ErrorCode },
        };
      }
      if (error instanceof RateLimitError) {
        return {
          ok: false,
          error: {
            code: "rate_limited" satisfies ErrorCode,
            retryAfterMs: error.retryAfterMs,
          },
        };
      }
      throw error;
    }
  });
}

/** Éxito de revokeToken: la fila del token fue eliminada. */
export type RevokeTokenActionSuccess = {
  ok: true;
  id: string;
};

/** Fallo tipado devuelto por `revokeTokenAction`. */
export type RevokeTokenActionError =
  | { code: "token_already_redeemed" }
  | { code: "not_found" }
  | { code: "forbidden" }
  | { code: "unauthorized" };

/** Unión de resultados de `revokeTokenAction`. */
export type RevokeTokenActionResult =
  | RevokeTokenActionSuccess
  | { ok: false; error: RevokeTokenActionError };

/**
 * Revoca (borra físicamente) el token `tokenId` (T052): solo el owner de la
 * alcancía, y solo mientras NO esté canjeado — el acceso ya otorgado
 * persiste (decisión de producto, T092), y la FK `tokenId` de `box_access`
 * es NOT NULL sin `ON DELETE`, así que borrar un token canjeado rompería la
 * trazabilidad (de eso responde `token_already_redeemed`).
 */
export async function revokeTokenAction(
  tokenId: string,
): Promise<RevokeTokenActionResult> {
  return withCurrentUser(async (userId): Promise<RevokeTokenActionResult> => {
    try {
      const { id } = await revokeTokenInDb(db, userId, tokenId);
      return { ok: true, id };
    } catch (error) {
      if (error instanceof TokenAlreadyRedeemedError) {
        return {
          ok: false,
          error: {
            code: "token_already_redeemed" satisfies ErrorCode,
          },
        };
      }
      if (error instanceof NotFoundError) {
        return { ok: false, error: { code: "not_found" satisfies ErrorCode } };
      }
      if (error instanceof PermissionError) {
        return { ok: false, error: { code: "forbidden" satisfies ErrorCode } };
      }
      throw error; // errores inesperados: los redacta Next
    }
  });
}

/** Éxito de expireToken: el token (posiblemente ya expirado) en su estado. */
export type ExpireTokenActionSuccess = {
  ok: true;
  id: string;
  status: string;
};

/** Fallo tipado devuelto por `expireTokenAction`. */
export type ExpireTokenActionError =
  | { code: "token_already_redeemed" }
  | { code: "not_found" }
  | { code: "forbidden" }
  | { code: "unauthorized" };

/** Unión de resultados de `expireTokenAction`. */
export type ExpireTokenActionResult =
  | ExpireTokenActionSuccess
  | { ok: false; error: ExpireTokenActionError };

/**
 * Expira el token `tokenId` (T052): solo el owner; invalida canjes futuros
 * sin borrar la fila. Idempotente sobre tokens ya expirados.
 */
export async function expireTokenAction(
  tokenId: string,
): Promise<ExpireTokenActionResult> {
  return withCurrentUser(async (userId): Promise<ExpireTokenActionResult> => {
    try {
      const token = await expireTokenInDb(db, userId, tokenId);
      return { ok: true, id: token.id, status: token.status };
    } catch (error) {
      if (error instanceof TokenAlreadyRedeemedError) {
        return {
          ok: false,
          error: {
            code: "token_already_redeemed" satisfies ErrorCode,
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
