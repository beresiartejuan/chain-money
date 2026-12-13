import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/db/__tests__/helpers";
import { savingsBoxes, users } from "@/db/schema";
import { newId } from "@/lib/ids";
import {
  BOX_NAME_MAX_LENGTH,
  createBox,
  getBox,
  listBoxes,
  MAX_BOXES_PER_USER,
  renameBox,
} from "@/server/boxes/service";
import {
  LimitReachedError,
  NotFoundError,
  PermissionError,
  ValidationError,
} from "@/server/errors";
import { ALL_PERMISSIONS } from "@/server/permissions/access";
import { createToken, redeemToken } from "@/server/tokens/service";
import { createTransaction } from "@/server/transactions/service";

/**
 * T088 — flujo del ciclo de alcancías contra DB real: límite de 5, rename,
 * list (own/shared + balances), moneda inmutable y concurrencia del límite.
 * Usa los services reales (boxes, tokens, transactions).
 */

// `server-only` solo funciona dentro del bundler de Next.
vi.mock("server-only", () => ({}));

const CURRENCIES = ["USD", "EUR", "ARS", "BRL", "CLP"];

describe("flujo de alcancías (T088)", () => {
  const { client, db, migrateOnce } = createTestDb();

  beforeAll(async () => {
    await migrateOnce();
  });

  async function seedUser(name: string): Promise<string> {
    const id = newId();
    await db.insert(users).values({
      id,
      email: `${name}-${id}@example.com`,
      passwordHash: "scrypt$16384$8$1$seedSalt$seedHash",
      name,
    });
    return id;
  }

  async function shareBox(
    ownerId: string,
    guestId: string,
    boxId: string,
    permissions: readonly string[],
  ): Promise<void> {
    const { token } = await createToken(db, ownerId, boxId, permissions);
    await redeemToken(db, guestId, token);
  }

  it("1. crea 5 alcancías con monedas distintas y rechaza la 6ta", async () => {
    const owner = await seedUser("owner-limit");
    for (const [i, currency] of CURRENCIES.entries()) {
      const box = await createBox(db, owner, { name: `Box ${i}`, currency });
      expect(box.currency).toBe(currency);
    }
    await expect(
      createBox(db, owner, { name: "Sexta", currency: "USD" }),
    ).rejects.toBeInstanceOf(LimitReachedError);

    const { own } = await listBoxes(db, owner);
    expect(own).toHaveLength(MAX_BOXES_PER_USER);
    expect(new Set(own.map((o) => o.box.currency)).size).toBe(5);

    // El límite es por usuario: otro owner sigue pudiendo crear.
    const other = await seedUser("owner-other");
    await expect(
      createBox(db, other, { name: "Mía", currency: "USD" }),
    ).resolves.toMatchObject({ ownerId: other });
  });

  it("2. rename: owner ok, guest PermissionError, extraño NotFoundError, nombres inválidos ValidationError", async () => {
    const owner = await seedUser("owner-rename");
    const guest = await seedUser("guest-rename");
    const stranger = await seedUser("stranger-rename");
    const box = await createBox(db, owner, {
      name: "Original",
      currency: "EUR",
    });
    await shareBox(owner, guest, box.id, ALL_PERMISSIONS);

    const renamed = await renameBox(db, owner, box.id, "  Nuevo nombre  ");
    expect(renamed.name).toBe("Nuevo nombre");
    expect(renamed.currency).toBe("EUR");

    await expect(renameBox(db, guest, box.id, "Hack")).rejects.toBeInstanceOf(
      PermissionError,
    );
    await expect(
      renameBox(db, stranger, box.id, "Hack"),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(renameBox(db, owner, newId(), "Hack")).rejects.toBeInstanceOf(
      NotFoundError,
    );

    const invalid: unknown[] = [
      "",
      "   ",
      "x".repeat(BOX_NAME_MAX_LENGTH + 1),
      null,
      undefined,
      42,
      { name: "x" },
    ];
    for (const name of invalid) {
      await expect(
        renameBox(db, owner, box.id, name as string),
      ).rejects.toBeInstanceOf(ValidationError);
    }

    // Ningún intento fallido modificó el nombre.
    const after = await getBox(db, owner, box.id);
    expect(after.box.name).toBe("Nuevo nombre");
  });

  it("3. list separa own/shared con balances y permisos del acceso", async () => {
    const owner = await seedUser("owner-list");
    const guest = await seedUser("guest-list");
    const guestOwn = await createBox(db, guest, {
      name: "Del guest",
      currency: "ARS",
    });
    const boxA = await createBox(db, owner, { name: "A", currency: "USD" });
    const boxB = await createBox(db, owner, { name: "B", currency: "EUR" });
    await createBox(db, owner, { name: "Vacía", currency: "BRL" });

    await createTransaction(db, owner, boxA.id, {
      type: "deposit",
      amount: "100",
    });
    await createTransaction(db, owner, boxA.id, {
      type: "withdraw",
      amount: "30.50",
    });
    await createTransaction(db, owner, boxB.id, {
      type: "deposit",
      amount: "5",
    });

    await shareBox(owner, guest, boxA.id, [
      "view:transactions",
      "create:transactions",
    ]);
    await shareBox(owner, guest, boxB.id, ["view:transactions"]);

    const ownerList = await listBoxes(db, owner);
    expect(ownerList.own).toHaveLength(3);
    expect(ownerList.shared).toHaveLength(0);
    const ownByName = new Map(ownerList.own.map((o) => [o.box.name, o]));
    expect(ownByName.get("A")?.balanceMinor).toBe(6950);
    expect(ownByName.get("B")?.balanceMinor).toBe(500);
    expect(ownByName.get("Vacía")?.balanceMinor).toBe(0);

    const guestList = await listBoxes(db, guest);
    expect(guestList.own.map((o) => o.box.id)).toEqual([guestOwn.id]);
    expect(guestList.own[0]?.balanceMinor).toBe(0);
    expect(guestList.shared).toHaveLength(2);
    const sharedById = new Map(guestList.shared.map((s) => [s.box.id, s]));
    expect(sharedById.get(boxA.id)?.permissions).toEqual([
      "view:transactions",
      "create:transactions",
    ]);
    expect(sharedById.get(boxA.id)?.balanceMinor).toBe(6950);
    expect(sharedById.get(boxB.id)?.permissions).toEqual(["view:transactions"]);
    expect(sharedById.get(boxB.id)?.balanceMinor).toBe(500);
  });

  it("4. la moneda no cambia por el service (rename la preserva)", async () => {
    const owner = await seedUser("owner-currency");
    const box = await createBox(db, owner, { name: "Peso", currency: "ARS" });

    // renameBox no tiene parámetro de moneda: ignora cualquier extra.
    const renameAny = renameBox as unknown as (
      ...args: unknown[]
    ) => Promise<{ currency: string }>;
    const renamed = await renameAny(db, owner, box.id, "Peso 2", "USD");
    expect(renamed.currency).toBe("ARS");

    const row = await db
      .select()
      .from(savingsBoxes)
      .where(eq(savingsBoxes.id, box.id));
    expect(row[0]?.currency).toBe("ARS");
    expect(row[0]?.name).toBe("Peso 2");

    // NOTA: no hay trigger de inmutabilidad sobre `savings_boxes` (solo
    // `transactions`, ver drizzle/*_immutability_triggers), así que un UPDATE
    // crudo de `currency` NO está bloqueado por la DB. Se reporta, no se testea.
  });

  it("5. creaciones concurrentes nunca superan el límite", async () => {
    const owner = await seedUser("owner-race");
    for (let i = 0; i < 4; i++) {
      await createBox(db, owner, { name: `Base ${i}`, currency: "USD" });
    }

    const results = await Promise.allSettled(
      Array.from({ length: 6 }, (_, i) =>
        createBox(db, owner, { name: `Race ${i}`, currency: "EUR" }),
      ),
    );

    const ok = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    expect(ok).toHaveLength(1);
    expect(rejected).toHaveLength(5);
    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(LimitReachedError);
    }

    const { own } = await listBoxes(db, owner);
    expect(own).toHaveLength(MAX_BOXES_PER_USER);
    const rs = await client.execute({
      sql: "SELECT COUNT(*) AS n FROM savings_boxes WHERE ownerId = ?",
      args: [owner],
    });
    expect(Number(rs.rows[0]?.n)).toBe(MAX_BOXES_PER_USER);
  });
});
