import "server-only";
import { and, desc, eq, inArray, lt, or } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import { transactions, users } from "@/db/schema";
import { type Cursor, makeCursor } from "@/lib/cursor";
import { PermissionError } from "@/server/errors";
import { hasPermission } from "@/server/permissions/access";
import { requireBoxAccess } from "@/server/permissions/assert";
import {
  assertValidLimit,
  type SyncTransaction,
  toSyncTransaction,
} from "@/server/transactions/sync";

/**
 * Historial de la alcancía para la UI: de la más NUEVA a la más vieja.
 *
 * Es el espejo en reversa del sync incremental (`sync.ts`, ASC): ese
 * contrato sirve para que el cliente avance hacia el futuro con su caché
 * y no se toca; el historial que ve una persona necesita lo contrario —
 * arrancar por lo último que pasó y "cargar anteriores" hacia atrás—.
 * Pura respecto al request, igual que el resto de los services: recibe la
 * db y el `userId` por parámetro, sin `next/headers`.
 *
 * ## Contrato (DESC por la tupla `(createdAt, id)`)
 *
 * - Sin `before` → arranca en lo más reciente de la box.
 * - `before`: cursor tupla `(createdAtMs, id)` (T009) EXCLUSIVO — la
 *   página siguiente trae solo lo estrictamente anterior en el orden
 *   `(createdAt, id)`: `createdAt < t OR (createdAt = t AND id < i)`. Así
 *   el walk no pierde ni duplica transacciones con el mismo `createdAt`.
 * - `nextCursor` sale de la última (la más vieja) tx de la página, solo si
 *   `hasMore`; con el truco del `limit + 1` (una fila extra decide
 *   `hasMore` sin segunda query).
 * - El índice `transactions_box_created_at_id_idx` sostiene el mismo
 *   orden recorrido en reversa.
 */

/** Tipo de db esperado por el service: lo que produce `drizzle()` libsql. */
type Db = LibSQLDatabase;

/**
 * Tamaño de página del historial en la UI: lo usan la page (primera
 * página, server-side) y la action "Cargar anteriores". Es también el
 * default del service si el caller no pide un límite.
 */
export const TRANSACTION_HISTORY_PAGE_SIZE = 20;

/** Nombre con el que el usuario de la sesión se ve a sí mismo como autor. */
export const SELF_AUTHOR_LABEL = "Vos";

/** Opciones de una página del historial. */
export type TransactionHistoryOptions = {
  /**
   * Cursor tupla de la tx más vieja ya vista: la página trae solo lo
   * estrictamente anterior. Sin él, arranca en lo más reciente.
   */
  before?: Cursor;
  /** Tamaño de página: entero en 1..TRANSACTIONS_SYNC_MAX_LIMIT. */
  limit?: number;
};

/** Una página del historial, de la más nueva a la más vieja. */
export type TransactionHistoryPage = {
  /** Página de transacciones, DESC por la tupla `(createdAt, id)`. */
  transactions: SyncTransaction[];
  /**
   * Cursor opaco (T009) de la tx más vieja de la página para pedir la
   * anterior; `null` cuando esta página era la última (`hasMore: false`).
   */
  nextCursor: string | null;
  /** `true` si quedó al menos una tx más vieja que esta página. */
  hasMore: boolean;
};

/**
 * Página del historial de `boxId` para `userId`, la más nueva primero:
 *
 * ```sql
 * WHERE boxId = ?
 *   AND (createdAt < before.createdAtMs
 *        OR (createdAt = before.createdAtMs AND id < before.id))
 * ORDER BY createdAt DESC, id DESC
 * LIMIT limit + 1
 * ```
 *
 * Mismo gate que el sync incremental (`getTransactionsWithAccess`):
 * extraño o box inexistente → `NotFoundError` (404 oculto); guest sin
 * `view:transactions` → `PermissionError`; owner o guest con view →
 * consulta normal.
 *
 * @throws NotFoundError si la box no existe o `userId` no tiene relación.
 * @throws PermissionError si no tiene `view:transactions`.
 * @throws ValidationError si `limit` está fuera de 1..100.
 */
export async function getTransactionHistoryPage(
  db: Db,
  userId: string,
  boxId: string,
  options: TransactionHistoryOptions = {},
): Promise<TransactionHistoryPage> {
  const access = await requireBoxAccess(db, userId, boxId);
  if (!hasPermission(access, "view:transactions")) {
    throw new PermissionError();
  }

  assertValidLimit(options.limit);
  const limit = options.limit ?? TRANSACTION_HISTORY_PAGE_SIZE;

  const conditions = [eq(transactions.boxId, boxId)];
  if (options.before) {
    // Tupla exclusiva en reversa: una tx con el MISMO `createdAt` entra
    // solo si su `id` desempata antes del cursor.
    const tuplePredicate = or(
      lt(transactions.createdAt, options.before.createdAtMs),
      and(
        eq(transactions.createdAt, options.before.createdAtMs),
        lt(transactions.id, options.before.id),
      ),
    );
    if (tuplePredicate) {
      conditions.push(tuplePredicate);
    }
  }

  const rows = await db
    .select({
      id: transactions.id,
      type: transactions.type,
      amountMinor: transactions.amountMinor,
      counterparty: transactions.counterparty,
      note: transactions.note,
      createdBy: transactions.createdBy,
      createdAt: transactions.createdAt,
    })
    .from(transactions)
    .where(and(...conditions))
    .orderBy(desc(transactions.createdAt), desc(transactions.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const oldest = page[page.length - 1];

  return {
    transactions: page.map(toSyncTransaction),
    hasMore,
    nextCursor:
      hasMore && oldest ? makeCursor(oldest.createdAt, oldest.id) : null,
  };
}

/**
 * Nombres de autor para un conjunto de ids de usuario, en UNA query: los
 * ids únicos van contra `users` y salen como map `{ userId → name }`.
 *
 * Si se pasa `currentUserId` y está entre los ids, su entrada es
 * `SELF_AUTHOR_LABEL` ("Vos") y ni se consulta. Los ids sin fila en
 * `users` quedan fuera del map (la UI muestra un fallback).
 *
 * No aplica gate de permisos: el caller ya verificó el acceso a la box
 * cuyos autores resuelve (los ids salen de transacciones que pudo ver).
 */
export async function resolveAuthorNames(
  db: Db,
  userIds: Iterable<string>,
  currentUserId?: string,
): Promise<Record<string, string>> {
  const uniqueIds = new Set(userIds);
  const names: Record<string, string> = {};
  if (currentUserId !== undefined && uniqueIds.delete(currentUserId)) {
    names[currentUserId] = SELF_AUTHOR_LABEL;
  }
  if (uniqueIds.size === 0) {
    return names;
  }

  const rows = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, [...uniqueIds]));
  for (const row of rows) {
    names[row.id] = row.name;
  }
  return names;
}
