import "server-only";
import { and, eq } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import {
  boxAccess,
  type Permission,
  type SavingsBox,
  savingsBoxes,
} from "@/db/schema";
import { NotFoundError, PermissionError } from "@/server/errors";
import {
  combinePermissions,
  hasPermission,
  OWNER_PERMISSIONS,
  parsePermissionsJson,
  resolveEffectiveAccess,
} from "@/server/permissions/access";

/**
 * T047 — gate único de autorización para todas las acciones de dominio.
 * Puro respecto al request: recibe la db y el `userId` por parámetro (la
 * resolución de sesión vive en `src/server/auth/session.ts`, cuya
 * `requireCurrentUser` depende de cookies y no se re-exporta acá). Las
 * actions de cada dominio hacen `requireCurrentUser()` + `assertPermission`.
 */

/** Tipo de db esperado por el service: lo que produce `drizzle()` libsql. */
type Db = LibSQLDatabase;

/**
 * Verifica que `userId` tenga `permission` sobre `boxId`, lanzando el error
 * de dominio que corresponda:
 *
 * - Alcancía inexistente → `NotFoundError` (code `not_found`): el caller
 *   (action o Route Handler) decide si mapear extraños a 404 aparte.
 * - Alcancía existente sin el permiso (owner excluido, guest con otro set,
 *   extraño) → `PermissionError` (code `forbidden`).
 * - OK → `void`.
 *
 * Para distinguar extraño (404) de guest sin permiso (403), consultar
 * `resolveEffectiveAccess` y mapear `boxExists: false` a `NotFoundError`.
 */
export async function assertPermission(
  db: Db,
  userId: string,
  boxId: string,
  permission: Permission,
): Promise<void> {
  const access = await resolveEffectiveAccess(db, userId, boxId);
  if (!access.boxExists) {
    throw new NotFoundError("La alcancía no existe.");
  }
  if (!hasPermission(access, permission)) {
    throw new PermissionError();
  }
}

/**
 * Resuelve la alcancía exigiendo acceso a `userId` (owner o guest con al
 * menos UN permiso). Devuelve la fila completa + el acceso efectivo, para
 * páginas tipo `getBox`. Lanza `NotFoundError` (mismo mensaje) si la
 * alcancía no existe o si `userId` no tiene ningún permiso efectivo: un
 * extraño y un guest con set vacío/corrupto son indistinguibles (404 oculto,
 * menor privilegio: 0 permisos no concede ni visibilidad). Contraste con
 * `requireBoxOwner`, que sí trata al guest con fila como conocido (403).
 */
export async function requireBoxAccess(
  db: Db,
  userId: string,
  boxId: string,
): Promise<{ box: SavingsBox; isOwner: boolean; permissions: Permission[] }> {
  const boxes = await db
    .select()
    .from(savingsBoxes)
    .where(eq(savingsBoxes.id, boxId))
    .limit(1);
  const box = boxes[0];

  if (!box) {
    throw new NotFoundError("La alcancía no existe.");
  }

  const isOwner = box.ownerId === userId;
  let permissions: Permission[];

  if (isOwner) {
    permissions = [...OWNER_PERMISSIONS];
  } else {
    // Una sola consulta extra (la fila de la box ya está leída arriba).
    const rows = await db
      .select({ permissions: boxAccess.permissions })
      .from(boxAccess)
      .where(and(eq(boxAccess.boxId, boxId), eq(boxAccess.userId, userId)));
    permissions = combinePermissions(
      rows.map((row) => parsePermissionsJson(row.permissions)),
    );
    if (permissions.length === 0) {
      // Extraño o guest sin permisos: se trata como inexistente (404).
      throw new NotFoundError("La alcancía no existe.");
    }
  }

  return { box, isOwner, permissions };
}

/**
 * Gate de owner para las operaciones que solo el dueño de la alcancía puede
 * hacer (renombrar, crear/listar/revocar/expirar tokens). Devuelve la fila
 * de la alcancía para que el caller no tenga que releerla.
 *
 * - Alcancía inexistente → `NotFoundError`.
 * - Extraño sin relación (ni owner ni fila en `box_access`) →
 *   `NotFoundError` con el MISMO mensaje que la inexistente: 404 oculto, no
 *   se filtra que la alcancía existe.
 * - Guest conocido (tiene fila en `box_access`, aunque su set de permisos
 *   esté vacío o corrupto) → `PermissionError` explícito: ya sabe que la
 *   alcancía existe y no puede hacer esto aunque tenga todos los permisos
 *   delegables.
 * - Owner → la fila de la alcancía.
 */
export async function requireBoxOwner(
  db: Db,
  userId: string,
  boxId: string,
): Promise<SavingsBox> {
  const boxes = await db
    .select()
    .from(savingsBoxes)
    .where(eq(savingsBoxes.id, boxId))
    .limit(1);
  const box = boxes[0];

  if (!box) {
    throw new NotFoundError("La alcancía no existe.");
  }
  if (box.ownerId === userId) {
    return box;
  }

  const accessRows = await db
    .select({ id: boxAccess.id })
    .from(boxAccess)
    .where(and(eq(boxAccess.boxId, boxId), eq(boxAccess.userId, userId)))
    .limit(1);
  if (accessRows.length === 0) {
    // Extraño: sin filas de access, se trata como inexistente (404).
    throw new NotFoundError("La alcancía no existe.");
  }
  throw new PermissionError();
}
