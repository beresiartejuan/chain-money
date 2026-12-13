import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/db/__tests__/helpers";
import { boxAccess, boxTokens, users } from "@/db/schema";
import { generateAccessToken } from "@/lib/crypto/token";
import { newId } from "@/lib/ids";
import {
  createBox,
  getBox,
  listBoxes,
  renameBox,
} from "@/server/boxes/service";
import {
  NotFoundError,
  OwnBoxRedeemError,
  PermissionError,
  TokenAlreadyRedeemedError,
  TokenExpiredError,
  TokenInvalidError,
  ValidationError,
} from "@/server/errors";
import {
  createToken,
  expireToken,
  listTokens,
  redeemToken,
  revokeToken,
} from "@/server/tokens/service";
import {
  getTransactionHistoryPage,
  resolveAuthorNames,
} from "@/server/transactions/history";
import {
  createTransaction,
  RESET_NOTE,
  resetBox,
} from "@/server/transactions/service";

// `server-only` solo funciona dentro del bundler de Next.
vi.mock("server-only", () => ({}));

/**
 * T090 — flujo completo de compartir contra DB real: token → canje →
 * visibilidad → atribución → límites de permisos → inmutabilidad del acceso
 * canjeado → carreras. Cada usuario canjea a lo sumo unas pocas veces para
 * no agotar el rate limit del canje (10/min por usuario).
 */
describe("flujo: compartir (token → canje → atribución)", () => {
  const { db, migrateOnce } = createTestDb();

  beforeAll(async () => {
    await migrateOnce();
  });

  async function makeUser(name: string): Promise<string> {
    const id = newId();
    await db.insert(users).values({
      id,
      email: `${name}-${id}@example.com`.toLowerCase(),
      passwordHash: "scrypt$16384$8$1$seedSalt$seedHash",
      name,
    });
    return id;
  }

  async function setup(
    permissions: string[] = ["view:transactions", "create:transactions"],
  ) {
    const owner = await makeUser("Olivia");
    const box = await createBox(db, owner, { name: "Viaje", currency: "USD" });
    const token = await createToken(db, owner, box.id, permissions);
    return { owner, box, token };
  }

  it("owner crea token view+create, B canjea y ve la alcancía (listBoxes y getBox)", async () => {
    const { owner, box, token } = await setup();
    const guest = await makeUser("Bruno");

    expect(token.permissions).toEqual([
      "view:transactions",
      "create:transactions",
    ]);
    const redeemed = await redeemToken(db, guest, token.token);
    expect(redeemed).toEqual({ boxId: box.id });

    const listed = await listBoxes(db, guest);
    expect(listed.own).toEqual([]);
    expect(listed.shared).toHaveLength(1);
    expect(listed.shared[0]?.box.id).toBe(box.id);
    expect(listed.shared[0]?.permissions).toEqual([
      "view:transactions",
      "create:transactions",
    ]);

    const got = await getBox(db, guest, box.id);
    expect(got.isOwner).toBe(false);
    expect(got.box.ownerId).toBe(owner);
    expect(got.permissions).toEqual([
      "view:transactions",
      "create:transactions",
    ]);

    // El owner ve el token como canjeado por B.
    const tokens = await listTokens(db, owner, box.id);
    expect(tokens[0]?.status).toBe("redeemed");
    expect(tokens[0]?.redeemedByName).toBe("Bruno");
  });

  it("B crea una transacción atribuida a B (no al owner), también en el historial", async () => {
    const { owner, box, token } = await setup();
    const guest = await makeUser("Bruno");
    await redeemToken(db, guest, token.token);

    await createTransaction(db, owner, box.id, {
      type: "deposit",
      amount: "100",
    });
    const tx = await createTransaction(db, guest, box.id, {
      type: "deposit",
      amount: "25",
      note: "de Bruno",
    });
    expect(tx.createdBy).toBe(guest);
    expect(tx.createdBy).not.toBe(owner);

    const page = await getTransactionHistoryPage(db, guest, box.id);
    expect(page.transactions).toHaveLength(2);
    const byNote = page.transactions.find((t) => t.note === "de Bruno");
    expect(byNote?.createdBy).toBe(guest);
    expect(
      page.transactions.find((t) => t.note !== "de Bruno")?.createdBy,
    ).toBe(owner);

    // Nombres de autor: B se ve como "Vos"; el owner ve a "Bruno".
    const asGuest = await resolveAuthorNames(db, [guest, owner], guest);
    expect(asGuest[guest]).toBe("Vos");
    expect(asGuest[owner]).toBe("Olivia");
    const asOwner = await resolveAuthorNames(db, [guest, owner], owner);
    expect(asOwner[guest]).toBe("Bruno");
    expect(asOwner[owner]).toBe("Vos");

    expect((await getBox(db, guest, box.id)).balanceMinor).toBe(12500);
  });

  it("B sin reset:box no puede resetear; tampoco renombrar ni gestionar tokens", async () => {
    const { owner, box, token } = await setup();
    const guest = await makeUser("Bruno");
    await redeemToken(db, guest, token.token);
    await createTransaction(db, owner, box.id, {
      type: "deposit",
      amount: "10",
    });

    await expect(resetBox(db, guest, box.id)).rejects.toBeInstanceOf(
      PermissionError,
    );
    expect((await getBox(db, owner, box.id)).balanceMinor).toBe(1000);

    await expect(
      renameBox(db, guest, box.id, "Hackeado"),
    ).rejects.toBeInstanceOf(PermissionError);
    await expect(
      createToken(db, guest, box.id, ["view:transactions"]),
    ).rejects.toBeInstanceOf(PermissionError);
    await expect(listTokens(db, guest, box.id)).rejects.toBeInstanceOf(
      PermissionError,
    );
    await expect(expireToken(db, guest, token.id)).rejects.toBeInstanceOf(
      PermissionError,
    );
    await expect(revokeToken(db, guest, token.id)).rejects.toBeInstanceOf(
      PermissionError,
    );
    expect((await getBox(db, owner, box.id)).box.name).toBe("Viaje");
  });

  it("con reset:box delegado, B sí puede resetear y el reset queda atribuido a B", async () => {
    const { owner, box, token } = await setup([
      "view:transactions",
      "create:transactions",
      "reset:box",
    ]);
    const guest = await makeUser("Bruno");
    await redeemToken(db, guest, token.token);
    await createTransaction(db, owner, box.id, {
      type: "deposit",
      amount: "10",
    });

    const result = await resetBox(db, guest, box.id);
    expect(result).toEqual({ ok: true, reset: true, balanceMinor: 0 });
    const page = await getTransactionHistoryPage(db, owner, box.id);
    const reset = page.transactions.find((t) => t.type === "reset");
    expect(reset?.createdBy).toBe(guest);
    expect(reset?.note).toBe(RESET_NOTE);
  });

  it("expirar/borrar/revocar un token ya canjeado falla y B mantiene el acceso", async () => {
    const { owner, box, token } = await setup();
    const guest = await makeUser("Bruno");
    await redeemToken(db, guest, token.token);

    await expect(expireToken(db, owner, token.id)).rejects.toBeInstanceOf(
      TokenAlreadyRedeemedError,
    );
    await expect(revokeToken(db, owner, token.id)).rejects.toBeInstanceOf(
      TokenAlreadyRedeemedError,
    );

    // La fila del token y el acceso siguen intactos.
    const rows = await db
      .select()
      .from(boxTokens)
      .where(eq(boxTokens.id, token.id));
    expect(rows[0]?.status).toBe("redeemed");
    const access = await db
      .select()
      .from(boxAccess)
      .where(eq(boxAccess.userId, guest));
    expect(access).toHaveLength(1);
    expect(access[0]?.tokenId).toBe(token.id);

    expect((await getBox(db, guest, box.id)).permissions).toContain(
      "create:transactions",
    );
    const tx = await createTransaction(db, guest, box.id, {
      type: "deposit",
      amount: "1",
    });
    expect(tx.createdBy).toBe(guest);
  });

  it("token expirado, revocado e inexistente no se pueden canjear", async () => {
    const { owner, box } = await setup();
    const guest = await makeUser("Bruno");

    const toExpire = await createToken(db, owner, box.id, [
      "view:transactions",
    ]);
    await expireToken(db, owner, toExpire.id);
    await expect(redeemToken(db, guest, toExpire.token)).rejects.toBeInstanceOf(
      TokenExpiredError,
    );

    const toRevoke = await createToken(db, owner, box.id, [
      "view:transactions",
    ]);
    await revokeToken(db, owner, toRevoke.id);
    await expect(redeemToken(db, guest, toRevoke.token)).rejects.toBeInstanceOf(
      TokenInvalidError,
    );

    // Bien formado pero inexistente, y malformado.
    await expect(
      redeemToken(db, guest, generateAccessToken().token),
    ).rejects.toBeInstanceOf(TokenInvalidError);
    await expect(redeemToken(db, guest, "corto")).rejects.toBeInstanceOf(
      TokenInvalidError,
    );

    // Nada de eso otorgó acceso.
    expect((await listBoxes(db, guest)).shared).toEqual([]);
  });

  it("un token no se puede canjear dos veces, y el owner no puede canjear el suyo", async () => {
    const { owner, token } = await setup();
    const b = await makeUser("Bruno");
    const c = await makeUser("Carla");

    await redeemToken(db, b, token.token);
    await expect(redeemToken(db, c, token.token)).rejects.toBeInstanceOf(
      TokenAlreadyRedeemedError,
    );
    await expect(redeemToken(db, b, token.token)).rejects.toBeInstanceOf(
      TokenAlreadyRedeemedError,
    );
    expect((await listBoxes(db, c)).shared).toEqual([]);

    const fresh = await createToken(
      db,
      owner,
      (await listBoxes(db, owner)).own[0]?.box.id ?? "",
      ["view:transactions"],
    );
    await expect(redeemToken(db, owner, fresh.token)).rejects.toBeInstanceOf(
      OwnBoxRedeemError,
    );
  });

  it("canje doble concurrente por dos usuarios → 1 éxito, 1 error, 1 fila en box_access", async () => {
    const { box, token } = await setup();
    const b = await makeUser("Bruno");
    const c = await makeUser("Carla");

    const results = await Promise.allSettled([
      redeemToken(db, b, token.token),
      redeemToken(db, c, token.token),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]?.status === "rejected" && failed[0].reason).toBeInstanceOf(
      TokenAlreadyRedeemedError,
    );

    const access = await db
      .select()
      .from(boxAccess)
      .where(eq(boxAccess.boxId, box.id));
    expect(access).toHaveLength(1);
    expect(access[0]?.tokenId).toBe(token.id);
    const row = await db
      .select()
      .from(boxTokens)
      .where(eq(boxTokens.id, token.id));
    expect(row[0]?.redeemedBy).toBe(access[0]?.userId);
  });

  it("un extraño recibe NotFoundError (404 oculto) al leer o escribir", async () => {
    const { box, token } = await setup();
    const stranger = await makeUser("Eve");

    await expect(getBox(db, stranger, box.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      getTransactionHistoryPage(db, stranger, box.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      createTransaction(db, stranger, box.id, { type: "deposit", amount: "1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(resetBox(db, stranger, box.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(renameBox(db, stranger, box.id, "X")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      createToken(db, stranger, box.id, ["view:transactions"]),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(expireToken(db, stranger, token.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect((await listBoxes(db, stranger)).shared).toEqual([]);
  });

  it("permisos inválidos al crear: vacío y desconocidos → ValidationError", async () => {
    const { owner, box } = await setup();

    await expect(createToken(db, owner, box.id, [])).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      createToken(db, owner, box.id, ["fly:moon"]),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createToken(db, owner, box.id, ["view:transactions", "nope"]),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("decisión vigente: un token sin view:transactions SÍ es válido (mínimo 1 permiso)", async () => {
    // El service documenta que NO fuerza `view:transactions`
    // (validateTokenPermissions). El guest con solo `create:transactions`
    // puede crear, pero no ver el historial.
    const { box, owner } = await setup();
    const created = await createToken(db, owner, box.id, [
      "create:transactions",
    ]);
    expect(created.permissions).toEqual(["create:transactions"]);

    const guest = await makeUser("Bruno");
    await redeemToken(db, guest, created.token);
    const tx = await createTransaction(db, guest, box.id, {
      type: "deposit",
      amount: "5",
    });
    expect(tx.createdBy).toBe(guest);
    await expect(
      getTransactionHistoryPage(db, guest, box.id),
    ).rejects.toBeInstanceOf(PermissionError);
  });
});
