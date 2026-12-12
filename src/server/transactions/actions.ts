"use server";

import { db } from "@/db";
import { type Cursor, parseCursor } from "@/lib/cursor";
import { withCurrentUser } from "@/server/actions-helpers";
import {
  BalanceLimitExceededError,
  type ErrorCode,
  InsufficientFundsError,
  NotFoundError,
  PermissionError,
  ValidationError,
} from "@/server/errors";
import {
  getTransactionHistoryPage,
  resolveAuthorNames,
  TRANSACTION_HISTORY_PAGE_SIZE,
} from "@/server/transactions/history";
import {
  type CreateTransactionInput,
  createTransaction as createTransactionInDb,
  type ResetBoxResult,
  resetBox as resetBoxInDb,
} from "@/server/transactions/service";
import type { SyncTransaction } from "@/server/transactions/sync";

/**
 * Server actions de transacciones (T055/T058/T059, capa delgada): resuelven
 * la sesión con `withCurrentUser` y delegan toda la lógica (gate de
 * permisos, validación, regla de balance e insert con atribución) a
 * `service.ts` (la lectura paginada del historial, a `history.ts`).
 * Devuelven resultados tipados y serializables: los errores
 * de dominio se convierten en `{ ok: false, error: { code, ... } }`; los
 * inesperados se propagan y Next los redacta antes de llegar al cliente.
 */

/** Shape serializable de una transacción en las actions. */
export type ActionTransaction = {
  id: string;
  boxId: string;
  type: string;
  amountMinor: number;
  counterparty: string | null;
  note: string;
  createdBy: string;
  createdAt: number;
};

/** Éxito de createTransaction: la transacción tal como quedó en la DB. */
export type CreateTransactionActionSuccess = {
  ok: true;
  transaction: ActionTransaction;
};

/** Fallo tipado devuelto por la action: `code` estable para la UI. */
export type CreateTransactionActionError =
  | { code: "validation"; fieldErrors: Record<string, string[]> }
  | { code: "not_found" }
  | { code: "forbidden" }
  | { code: "unauthorized" }
  | { code: "insufficient_funds" }
  | { code: "balance_limit" };

/** Unión de resultados de `createTransactionAction`. */
export type CreateTransactionActionResult =
  | CreateTransactionActionSuccess
  | { ok: false; error: CreateTransactionActionError };

/** Mapea la fila de DB al shape serializable de la action. */
function toActionTransaction(transaction: {
  id: string;
  boxId: string;
  type: string;
  amountMinor: number;
  counterparty: string | null;
  note: string;
  createdBy: string;
  createdAt: number;
}): ActionTransaction {
  return {
    id: transaction.id,
    boxId: transaction.boxId,
    type: transaction.type,
    amountMinor: transaction.amountMinor,
    counterparty: transaction.counterparty,
    note: transaction.note,
    createdBy: transaction.createdBy,
    createdAt: transaction.createdAt,
  };
}

/**
 * Crea un movimiento (deposit/withdraw) en la alcancía `boxId` para el
 * usuario con sesión activa. Devuelve `{ ok: true, transaction }` o un
 * error tipado: `validation` (con `fieldErrors` por campo), `not_found`
 * (box inexistente o extraño sin relación), `forbidden` (sin
 * `create:transactions`), `insufficient_funds` (withdraw que excede el
 * balance, T058) o `balance_limit` (deposit que superaría `MAX_BOX_BALANCE`).
 */
export async function createTransactionAction(
  boxId: string,
  input: CreateTransactionInput,
): Promise<CreateTransactionActionResult> {
  return withCurrentUser(
    async (userId): Promise<CreateTransactionActionResult> => {
      try {
        const transaction = await createTransactionInDb(
          db,
          userId,
          boxId,
          input,
        );
        return { ok: true, transaction: toActionTransaction(transaction) };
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
          return {
            ok: false,
            error: { code: "not_found" satisfies ErrorCode },
          };
        }
        if (error instanceof PermissionError) {
          return {
            ok: false,
            error: { code: "forbidden" satisfies ErrorCode },
          };
        }
        if (error instanceof InsufficientFundsError) {
          return {
            ok: false,
            error: { code: "insufficient_funds" satisfies ErrorCode },
          };
        }
        if (error instanceof BalanceLimitExceededError) {
          return {
            ok: false,
            error: { code: "balance_limit" satisfies ErrorCode },
          };
        }
        throw error; // errores inesperados: los redacta Next
      }
    },
  );
}

/** Éxito de resetBox: `reset: false` si el balance ya era 0 (no-op). */
export type ResetBoxActionSuccess = {
  ok: true;
  reset: boolean;
  balanceMinor: number;
};

/** Fallo tipado devuelto por `resetBoxAction`. */
export type ResetBoxActionError =
  | { code: "not_found" }
  | { code: "forbidden" }
  | { code: "unauthorized" };

/** Unión de resultados de `resetBoxAction`. */
export type ResetBoxActionResult =
  | ResetBoxActionSuccess
  | { ok: false; error: ResetBoxActionError };

/**
 * Resetea el balance de la alcancía `boxId` a 0 (T059). Capa delgada sobre
 * `resetBox` del service: toda la lógica (gate `reset:box`, transacción de
 * DB, insert de la transacción `reset` con atribución) vive en
 * `service.ts`. Devuelve `{ ok: true, reset, balanceMinor: 0 }` o un error
 * tipado: `not_found`, `forbidden` (sin `reset:box`) o `unauthorized`.
 */
export async function resetBoxAction(
  boxId: string,
): Promise<ResetBoxActionResult> {
  return withCurrentUser(async (userId): Promise<ResetBoxActionResult> => {
    try {
      const result: ResetBoxResult = await resetBoxInDb(db, userId, boxId);
      return {
        ok: true,
        reset: result.reset,
        balanceMinor: result.balanceMinor,
      };
    } catch (error) {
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

/** Éxito de una página del historial (más nueva primero). */
export type LoadTransactionHistoryActionSuccess = {
  ok: true;
  /** Página DESC por `(createdAt, id)`: la más nueva primero. */
  transactions: SyncTransaction[];
  /** Cursor opaco para pedir la página anterior; `null` si no hay más. */
  nextCursor: string | null;
  hasMore: boolean;
  /** Map { userId → nombre } de los autores de ESTA página ("Vos" = yo). */
  authorNames: Record<string, string>;
};

/** Fallo tipado devuelto por `loadTransactionHistoryAction`. */
export type LoadTransactionHistoryActionError =
  | { code: "validation"; fieldErrors: Record<string, string[]> }
  | { code: "not_found" }
  | { code: "forbidden" }
  | { code: "unauthorized" };

/** Unión de resultados de `loadTransactionHistoryAction`. */
export type LoadTransactionHistoryActionResult =
  | LoadTransactionHistoryActionSuccess
  | { ok: false; error: LoadTransactionHistoryActionError };

/**
 * Trae una página del historial de `boxId` más vieja que `cursor` (el
 * `nextCursor` de la página anterior), para el botón "Cargar anteriores".
 * Capa delgada sobre `getTransactionHistoryPage`: el gate de permisos
 * (`view:transactions`), el orden DESC y la paginación viven en
 * `history.ts`. Resuelve además los nombres de los autores de la página
 * (el usuario de la sesión figura como "Vos"), así que los autores de
 * páginas posteriores a la inicial también salen con su nombre.
 *
 * `cursor` es el string opaco que devolvió el server; `null` pide la
 * primera página (lo más reciente). Un cursor corrupto → `validation`.
 * Devuelve `{ ok: true, transactions, nextCursor, hasMore, authorNames }` o
 * un error tipado: `unauthorized`, `not_found`, `forbidden` o `validation`.
 */
export async function loadTransactionHistoryAction(
  boxId: string,
  cursor: string | null,
): Promise<LoadTransactionHistoryActionResult> {
  return withCurrentUser(
    async (userId): Promise<LoadTransactionHistoryActionResult> => {
      // Los argumentos de una action llegan del cliente: el cursor se trata
      // como no confiable (`parseCursor` nunca lanza; `null` = inválido).
      let before: Cursor | undefined;
      if (cursor !== null) {
        const parsed = typeof cursor === "string" ? parseCursor(cursor) : null;
        if (parsed === null) {
          return {
            ok: false,
            error: {
              code: "validation" satisfies ErrorCode,
              fieldErrors: {
                cursor: ["El cursor del historial no es válido."],
              },
            },
          };
        }
        before = parsed;
      }

      try {
        const page = await getTransactionHistoryPage(db, userId, boxId, {
          before,
          limit: TRANSACTION_HISTORY_PAGE_SIZE,
        });
        const authorNames = await resolveAuthorNames(
          db,
          page.transactions.map((tx) => tx.createdBy),
          userId,
        );
        return {
          ok: true,
          transactions: page.transactions,
          nextCursor: page.nextCursor,
          hasMore: page.hasMore,
          authorNames,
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
          return {
            ok: false,
            error: { code: "not_found" satisfies ErrorCode },
          };
        }
        if (error instanceof PermissionError) {
          return {
            ok: false,
            error: { code: "forbidden" satisfies ErrorCode },
          };
        }
        throw error; // errores inesperados: los redacta Next
      }
    },
  );
}
