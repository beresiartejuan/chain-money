import type { LibSQLDatabase } from "drizzle-orm/libsql";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/db/__tests__/helpers";
import {
  boxAccess,
  boxTokens,
  type SavingsBox,
  savingsBoxes,
  users,
} from "@/db/schema";
import { newId } from "@/lib/ids";
import { NotFoundError, PermissionError } from "@/server/errors";
import { ALL_PERMISSIONS } from "@/server/permissions/access";
import { requireBoxOwner } from "@/server/permissions/assert";

/**
 * `requireBoxOwner`: gate único de "solo el owner" (renombrar, crear/listar/
 * revocar/expirar tokens). Owner → la fila de la alcancía; guest conocido
 * (con fila en `box_access`) → `PermissionError`; extraño y alcancía
 * inexistente → `NotFoundError` indistinguibles (404 oculto).
 */

vi.mock("server-only", () => ({}));

async function insertUser(db: LibSQLDatabase): Promise<{ id: string }> {
  const id = newId();
  await db.insert(users).values({
    id,
    email: `owner-gate-${id}@example.com`,
    passwordHash: "scrypt$16384$8$1$seedSalt$seedHash",
    name: "Seed",
  });
  return { id };
}

async function insertBox(
  db: LibSQLDatabase,
  ownerId: string,
): Promise<SavingsBox> {
  const inserted = await db
    .insert(savingsBoxes)
    .values({ id: newId(), ownerId, name: "Box gate", currency: "USD" })
    .returning();
  const box = inserted[0];
  if (!box) {
    throw new Error("Failed to insert seed box");
  }
  return box;
}

/** Otorga `permissions` (JSON) a `userId` vía `box_access` (+ token por FK). */
async function grantAccess(
  db: LibSQLDatabase,
  boxId: string,
  userId: string,
  createdBy: string,
  permissions: string,
): Promise<void> {
  const tokenId = newId();
  await db.insert(boxTokens).values({
    id: tokenId,
    boxId,
    tokenHash: `hash-${tokenId}`,
    tokenPrefix: "abcd1234",
    permissions,
    status: "redeemed",
    createdBy,
  });
  await db.insert(boxAccess).values({
    id: newId(),
    boxId,
    userId,
    tokenId,
    permissions,
  });
}

describe("requireBoxOwner", () => {
  const { db, migrateOnce } = createTestDb();
  let owner: { id: string };
  let box: SavingsBox;

  beforeAll(async () => {
    await migrateOnce();
    owner = await insertUser(db);
    box = await insertBox(db, owner.id);
  });

  it("owner → devuelve la fila de la alcancía", async () => {
    const result = await requireBoxOwner(db, owner.id, box.id);
    expect(result).toEqual(box);
  });

  it("alcancía inexistente → NotFoundError", async () => {
    await expect(requireBoxOwner(db, owner.id, newId())).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("extraño sin relación → NotFoundError (404 oculto)", async () => {
    const stranger = await insertUser(db);
    await expect(
      requireBoxOwner(db, stranger.id, box.id),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("extraño e inexistente son indistinguibles (mismo error y mensaje)", async () => {
    const stranger = await insertUser(db);
    const strangerError = await requireBoxOwner(db, stranger.id, box.id).catch(
      (error: unknown) => error,
    );
    const missingError = await requireBoxOwner(db, stranger.id, newId()).catch(
      (error: unknown) => error,
    );
    expect(strangerError).toBeInstanceOf(NotFoundError);
    expect(missingError).toBeInstanceOf(NotFoundError);
    expect((strangerError as NotFoundError).code).toBe(
      (missingError as NotFoundError).code,
    );
    expect((strangerError as NotFoundError).message).toBe(
      (missingError as NotFoundError).message,
    );
  });

  it("guest con todos los permisos delegables → PermissionError (no es owner)", async () => {
    const guest = await insertUser(db);
    await grantAccess(
      db,
      box.id,
      guest.id,
      owner.id,
      JSON.stringify([...ALL_PERMISSIONS]),
    );
    await expect(requireBoxOwner(db, guest.id, box.id)).rejects.toBeInstanceOf(
      PermissionError,
    );
  });

  it("guest con access de permisos vacío/corrupto sigue siendo guest conocido → PermissionError", async () => {
    const emptyGuest = await insertUser(db);
    await grantAccess(db, box.id, emptyGuest.id, owner.id, "[]");
    await expect(
      requireBoxOwner(db, emptyGuest.id, box.id),
    ).rejects.toBeInstanceOf(PermissionError);

    const corruptGuest = await insertUser(db);
    await grantAccess(db, box.id, corruptGuest.id, owner.id, "no-es-json");
    await expect(
      requireBoxOwner(db, corruptGuest.id, box.id),
    ).rejects.toBeInstanceOf(PermissionError);
  });

  it("el access de una alcancía ajena no convierte en guest de ESTA", async () => {
    const otherOwner = await insertUser(db);
    const otherBox = await insertBox(db, otherOwner.id);
    const guestOfOther = await insertUser(db);
    await grantAccess(
      db,
      otherBox.id,
      guestOfOther.id,
      otherOwner.id,
      JSON.stringify(["view:transactions"]),
    );

    await expect(
      requireBoxOwner(db, guestOfOther.id, box.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      requireBoxOwner(db, guestOfOther.id, otherBox.id),
    ).rejects.toBeInstanceOf(PermissionError);
  });

  it("owner de otra alcancía no es owner de esta", async () => {
    const otherOwner = await insertUser(db);
    await insertBox(db, otherOwner.id);
    await expect(
      requireBoxOwner(db, otherOwner.id, box.id),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
