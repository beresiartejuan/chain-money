import "server-only";
import { count, desc, eq, inArray } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import {
  boxAccess,
  type Permission,
  type SavingsBox,
  savingsBoxes,
  transactions,
  users,
} from "@/db/schema";
import { isSupportedCurrency } from "@/lib/currency";
import { newId } from "@/lib/ids";
import {
  BOX_NAME_MAX_LENGTH,
  BOX_NAME_MIN_LENGTH,
} from "@/lib/validation/box-name";
import { withBusyRetry } from "@/server/busy-retry";
import { LimitReachedError, ValidationError } from "@/server/errors";
import { parsePermissionsJson } from "@/server/permissions/access";
import { requireBoxAccess, requireBoxOwner } from "@/server/permissions/assert";
import { balanceSql } from "@/server/transactions/balance";

/**
 * Lógica de negocio de alcancías, pura respecto al request: cada función
 * recibe la db por parámetro y no toca cookies (`next/headers`) ni nada del
 * runtime de Next, igual que el resto de los services. Así es testeable con
 * una DB real y reutilizable desde actions, Route Handlers o jobs.
 * `actions.ts` es la capa delgada que resuelve la sesión.
 */

/** Tipo de db esperado por el service: lo que produce `drizzle()` libsql. */
type Db = LibSQLDatabase;

/**
 * Tope de alcancías por usuario. Es lógica de acción, no de base de datos
 * (la tabla no tiene constraint): se enforcea atómicamente en `createBox`
 * con count + insert dentro de la misma transacción.
 */
export const MAX_BOXES_PER_USER = 5;

/** Límites del nombre de una alcancía (se valida sobre el valor con trim). */
export { BOX_NAME_MAX_LENGTH, BOX_NAME_MIN_LENGTH };

/** Entrada de creación: name sin normalizar y código de moneda. */
export type CreateBoxInput = {
  name: string;
  currency: string;
};

/**
 * Balance calculado de una alcancía, en unidades menores de su moneda. Es
 * una proyección del historial, nunca un campo almacenado (PRODUCT.md,
 * invariante 9): deposit suma +amountMinor, withdraw suma -amountMinor y
 * reset suma su amountMinor (por construcción -(balance previo), lleva a 0).
 */
export type WithBalance = {
  box: SavingsBox;
  /** Balance agregado del historial; 0 si la box no tiene transacciones. */
  balanceMinor: number;
};

/** Mensaje único de nombre inválido (crear y renombrar). */
const BOX_NAME_LENGTH_MESSAGE = `El nombre debe tener entre ${BOX_NAME_MIN_LENGTH} y ${BOX_NAME_MAX_LENGTH} caracteres.`;

/**
 * Nombre normalizado (trim) si es un string de 1–80 chars; `null` si no.
 * Las Server Actions reciben input no confiable: un valor que no es string
 * (p. ej. `null` o un objeto armado a mano) es un error de validación, no
 * un `TypeError` que termine en 500.
 */
function normalizeBoxName(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const name = raw.trim();
  if (name.length < BOX_NAME_MIN_LENGTH || name.length > BOX_NAME_MAX_LENGTH) {
    return null;
  }
  return name;
}

/**
 * Valida `name` (1–80 chars luego de trim) y `currency` (catálogo cerrado,
 * case-sensitive; ver `isSupportedCurrency`). Devuelve el input normalizado
 * o lanza `ValidationError` con `fieldErrors` por campo para que la UI
 * marque los inputs.
 */
function validateBoxInput(input: unknown): CreateBoxInput {
  const candidate =
    typeof input === "object" && input !== null
      ? (input as Record<string, unknown>)
      : {};
  const name = normalizeBoxName(candidate.name);
  const currency =
    typeof candidate.currency === "string" &&
    isSupportedCurrency(candidate.currency)
      ? candidate.currency
      : null;

  if (name === null || currency === null) {
    const fieldErrors: Record<string, string[]> = {};
    if (name === null) {
      fieldErrors.name = [BOX_NAME_LENGTH_MESSAGE];
    }
    if (currency === null) {
      fieldErrors.currency = ["Moneda no soportada."];
    }
    throw new ValidationError(fieldErrors);
  }
  return { name, currency };
}

/**
 * Transacción atómica del límite (T042): cuenta las alcancías del dueño y,
 * si hay cupo, inserta. Count + insert en la misma transacción es
 * suficiente en SQLite: el `BEGIN IMMEDIATE` toma el lock de escritura
 * antes del count y lo retiene hasta el commit, y los writes están
 * serializados, así que no hay ventana en la que dos transacciones pasen
 * el count con el mismo valor y las dos inserten.
 */
async function insertBoxWithinLimit(
  db: Db,
  userId: string,
  name: string,
  currency: string,
): Promise<SavingsBox> {
  return db.transaction(async (tx): Promise<SavingsBox> => {
    const [{ n }] = await tx
      .select({ n: count() })
      .from(savingsBoxes)
      .where(eq(savingsBoxes.ownerId, userId));
    if (n >= MAX_BOXES_PER_USER) {
      // Lanzar acá hace rollback: la DB queda exactamente como estaba.
      throw new LimitReachedError();
    }

    const inserted = await tx
      .insert(savingsBoxes)
      .values({
        id: newId(),
        ownerId: userId,
        name,
        currency,
      })
      .returning();

    const box = inserted[0];
    if (!box) {
      throw new Error("Failed to insert savings box");
    }
    return box;
  });
}

/**
 * Crea una alcancía para `userId` con validación de entrada, verificación
 * de owner y límite atómico de `MAX_BOXES_PER_USER`.
 *
 * Flujo:
 * 1. Valida name (1–80, trim) y currency (`isSupportedCurrency`,
 *    case-sensitive) **antes** de abrir la transacción: no hay razón para
 *    tomar un lock de escritura con entrada inválida.
 * 2. Verifica que el user exista: la FK fallaría igual en el insert, pero
 *    el chequeo explícito da un error claro en vez de una FK violation.
 * 3. Corre la transacción count + insert; ante `SQLITE_BUSY` (lock tomado
 *    por otra transacción, ver `withBusyRetry`) reintenta con backoff corto.
 *
 * @throws ValidationError si name/currency no pasan la validación.
 * @throws LimitReachedError si el usuario ya tiene el máximo de alcancías.
 * @throws Error si `userId` no existe (chequeo explícito con mensaje claro).
 */
export async function createBox(
  db: Db,
  userId: string,
  input: CreateBoxInput,
): Promise<SavingsBox> {
  const { name, currency } = validateBoxInput(input);

  const ownerExists = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (ownerExists.length === 0) {
    throw new Error(`No existe el usuario dueño de la alcancía: ${userId}`);
  }

  // `LimitReachedError` es una respuesta de dominio: `withBusyRetry` solo
  // reintenta SQLITE_BUSY y la deja propagar intacta.
  return withBusyRetry(() => insertBoxWithinLimit(db, userId, name, currency));
}

/**
 * Alcancía compartida con el usuario: la box con los permisos efectivos que
 * le otorga su `box_access` (ya parseados).
 */
export type SharedBox = {
  box: SavingsBox;
  permissions: Permission[];
};

/** Acceso efectivo a una alcancía: la box + si es owner + permisos efectivos. */
export type BoxAccessInfo = {
  box: SavingsBox;
  isOwner: boolean;
  permissions: Permission[];
};

/** Acceso efectivo + balance calculado (lo que consume la UI). */
export type BoxAccessWithBalance = BoxAccessInfo & WithBalance;

/** Resultado de `listBoxes`: propias y compartidas, ya diferenciadas. */
export type ListBoxesResult = {
  own: WithBalance[];
  shared: Array<SharedBox & WithBalance>;
};

/**
 * Balances de las alcancías `boxIds` en UNA sola query: `SUM ... GROUP BY
 * boxId` con la fórmula única de `balanceSql`. Devuelve un Map para lookup
 * O(1): una box sin transacciones no produce fila en el GROUP BY (la query
 * va contra `transactions`), así que las ausentes se tratan como 0 en el
 * caller (`?? 0`).
 */
async function balancesByBoxId(
  db: Db,
  boxIds: string[],
): Promise<Map<string, number>> {
  const balances = new Map<string, number>();
  if (boxIds.length === 0) {
    return balances;
  }
  const rows = await db
    .select({
      boxId: transactions.boxId,
      balance: balanceSql(),
    })
    .from(transactions)
    .where(inArray(transactions.boxId, boxIds))
    .groupBy(transactions.boxId);
  for (const row of rows) {
    balances.set(row.boxId, row.balance);
  }
  return balances;
}

/**
 * Lista las alcancías visibles para `userId` (T043):
 * - `own`: las que le pertenecen (`ownerId = userId`), más nuevas primero.
 * - `shared`: las compartidas con él via `box_access` (JOIN), más nuevas
 *   primero según el `createdAt` del access (cuándo le otorgaron acceso), con
 *   los permisos de ese access ya parseados.
 *
 * Cada box sale con su `balanceMinor` calculado en una sola query agregada
 * (SUM agrupado por boxId; sin transacciones → 0).
 *
 * Un usuario dueño de una box que además tenga un access sobre ella (estado
 * raro, el redeem no debería generar ese access) la vería en ambas listas:
 * es un caso no contemplado por el modelo actual y no se filtra a propósito.
 */
export async function listBoxes(
  db: Db,
  userId: string,
): Promise<ListBoxesResult> {
  const own = await db
    .select()
    .from(savingsBoxes)
    .where(eq(savingsBoxes.ownerId, userId))
    .orderBy(desc(savingsBoxes.createdAt));

  // Nested select (`box: {...}`): el objeto completo sale nullable y con
  // innerJoin el JOIN garantiza que exista, así que se descarta el null.
  const sharedRows = await db
    .select({
      access: {
        createdAt: boxAccess.createdAt,
        permissions: boxAccess.permissions,
      },
      box: {
        id: savingsBoxes.id,
        ownerId: savingsBoxes.ownerId,
        name: savingsBoxes.name,
        currency: savingsBoxes.currency,
        createdAt: savingsBoxes.createdAt,
        updatedAt: savingsBoxes.updatedAt,
      },
    })
    .from(boxAccess)
    .innerJoin(savingsBoxes, eq(boxAccess.boxId, savingsBoxes.id))
    .where(eq(boxAccess.userId, userId))
    .orderBy(desc(boxAccess.createdAt));

  const balances = await balancesByBoxId(
    db,
    own.map((box) => box.id).concat(sharedRows.map((row) => row.box.id)),
  );

  return {
    own: own.map((box) => ({
      box,
      balanceMinor: balances.get(box.id) ?? 0,
    })),
    shared: sharedRows.map((row) => ({
      box: row.box,
      permissions: parsePermissionsJson(row.access.permissions),
      balanceMinor: balances.get(row.box.id) ?? 0,
    })),
  };
}

/**
 * Resuelve el acceso efectivo de `userId` a la alcancía `boxId` (T044),
 * delegando el gate en el módulo central (T048):
 * - owner → permisos totales (`OWNER_PERMISSIONS`).
 * - guest con `box_access` → permisos de ese access, parseados.
 * - box inexistente o sin relación → `NotFoundError`: la existencia de la
 *   box no se filtra a extraños (nunca `PermissionError` acá).
 *
 * La semántica de 404-oculto vive en `requireBoxAccess`
 * (`@/server/permissions/assert`): ninguna acción de dominio decide permisos
 * por su cuenta.
 */
export async function getBox(
  db: Db,
  userId: string,
  boxId: string,
): Promise<BoxAccessWithBalance> {
  const access = await requireBoxAccess(db, userId, boxId);
  const balances = await balancesByBoxId(db, [boxId]);
  return {
    ...access,
    balanceMinor: balances.get(boxId) ?? 0,
  };
}

/**
 * Renombra la alcancía `boxId` (T045). Única mutación permitida sobre la
 * box, y solo el owner puede hacerla: un guest con cualquier `box_access`
 * (aunque tenga todos los permisos) NO puede renombrar → `PermissionError`
 * explícito (es un guest conocido; la negativa le dice que la box existe y
 * que no puede, lo cual ya sabía). Un extraño sin relación y una box
 * inexistente ven `NotFoundError` (no se filtra la existencia a extraños,
 * igual que en `getBox`).
 *
 * T048: la decisión de ownership sale de `requireBoxOwner`
 * (`@/server/permissions/assert`), no de queries propias de este service.
 */
export async function renameBox(
  db: Db,
  userId: string,
  boxId: string,
  newName: string,
): Promise<SavingsBox> {
  const name = normalizeBoxName(newName);
  if (name === null) {
    throw new ValidationError({ name: [BOX_NAME_LENGTH_MESSAGE] });
  }

  await requireBoxOwner(db, userId, boxId);

  const updated = await db
    .update(savingsBoxes)
    .set({ name, updatedAt: Date.now() })
    .where(eq(savingsBoxes.id, boxId))
    .returning();
  const updatedBox = updated[0];
  if (!updatedBox) {
    throw new Error("Failed to update savings box");
  }
  return updatedBox;
}
