import { eq } from "drizzle-orm";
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
import { TokenAlreadyRedeemedError } from "@/server/errors";
import { resetRateLimit } from "@/server/rate-limit";
import { createToken, redeemToken } from "@/server/tokens/service";

/**
 * Reintentos ante `SQLITE_BUSY` en `redeemToken`: dos canjes simultáneos de
 * tokens distintos compiten por el `BEGIN IMMEDIATE` y el perdedor falla al
 * instante (busy timeout 0 del driver). El service reintenta con
 * `withBusyRetry`; es seguro porque el callback relee el status del token
 * bajo lock y el CAS `WHERE status = 'active'` impide canjear dos veces.
 *
 * Igual que `busy-retry.test.ts` de boxes: Proxy sobre la DB real cuya
 * `transaction` rechaza con `SQLITE_BUSY` las primeras N veces y delega el
 * resto.
 */

vi.mock("server-only", () => ({}));

/** Error que simula el SQLITE_BUSY del driver (con `code`, como libSQL). */
function busyError(): Error {
  return Object.assign(new Error("database is locked"), {
    code: "SQLITE_BUSY",
  });
}

describe("redeemToken — retry ante SQLITE_BUSY", () => {
  const { db, migrateOnce } = createTestDb();
  let owner: { id: string };
  let box: SavingsBox;

  beforeAll(async () => {
    await migrateOnce();
    process.env.TURSO_DATABASE_URL ??= "file:./probe-redeem-busy.db";

    const ownerRow = await db
      .insert(users)
      .values({
        id: newId(),
        email: "redeem-busy-owner@example.com",
        passwordHash: "scrypt$16384$8$1$seedSalt$seedHash",
        name: "Owner",
      })
      .returning();
    owner = ownerRow[0] as { id: string };

    const boxRow = await db
      .insert(savingsBoxes)
      .values({
        id: newId(),
        ownerId: owner.id,
        name: "Box busy",
        currency: "USD",
      })
      .returning();
    box = boxRow[0] as SavingsBox;
  });

  /** Guest nuevo (cada test usa el suyo: sin estado compartido de rate limit). */
  async function insertGuest(): Promise<{ id: string }> {
    const id = newId();
    await db.insert(users).values({
      id,
      email: `redeem-busy-guest-${id}@example.com`,
      passwordHash: "scrypt$16384$8$1$seedSalt$seedHash",
      name: "Guest",
    });
    await resetRateLimit(db, `redeem:${id}`);
    return { id };
  }

  /** DB real con un Proxy que cuenta `transaction` y falla las primeras N. */
  function dbBusyFirstN(failTimes: number) {
    const state = { calls: 0 };
    const proxy = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "transaction") {
          return (callback: Parameters<typeof target.transaction>[0]) => {
            state.calls += 1;
            if (state.calls <= failTimes) {
              return Promise.reject(busyError());
            }
            return target.transaction(callback);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    return { db: proxy, state };
  }

  it("1er intento SQLITE_BUSY, el reintento canjea y otorga el acceso", async () => {
    const guest = await insertGuest();
    const { token, id: tokenId } = await createToken(db, owner.id, box.id, [
      "view:transactions",
    ]);
    const flaky = dbBusyFirstN(1);

    const result = await redeemToken(flaky.db, guest.id, token);

    expect(result).toEqual({ boxId: box.id });
    expect(flaky.state.calls).toBe(2);
    const redeemed = (
      await db.select().from(boxTokens).where(eq(boxTokens.id, tokenId))
    )[0];
    expect(redeemed?.status).toBe("redeemed");
    expect(redeemed?.redeemedBy).toBe(guest.id);
    const accessRows = await db
      .select()
      .from(boxAccess)
      .where(eq(boxAccess.userId, guest.id));
    expect(accessRows).toHaveLength(1);
  });

  it("BUSY en las 3 attempts → el error propaga y el token sigue active", async () => {
    const guest = await insertGuest();
    const { token, id: tokenId } = await createToken(db, owner.id, box.id, [
      "view:transactions",
    ]);
    const flaky = dbBusyFirstN(3);

    await expect(redeemToken(flaky.db, guest.id, token)).rejects.toThrowError(
      "database is locked",
    );

    expect(flaky.state.calls).toBe(3);
    const row = (
      await db.select().from(boxTokens).where(eq(boxTokens.id, tokenId))
    )[0];
    expect(row?.status).toBe("active");
    const accessRows = await db
      .select()
      .from(boxAccess)
      .where(eq(boxAccess.userId, guest.id));
    expect(accessRows).toHaveLength(0);
  });

  it("un error de dominio dentro del lock no se reintenta", async () => {
    const guest = await insertGuest();
    const { token, id: tokenId } = await createToken(db, owner.id, box.id, [
      "view:transactions",
    ]);
    // El token se canjea justo antes de abrir la tx: el re-check bajo lock
    // lanza `TokenAlreadyRedeemedError`, que es respuesta de dominio.
    let calls = 0;
    const racingDb = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "transaction") {
          return async (callback: Parameters<typeof target.transaction>[0]) => {
            calls += 1;
            await db
              .update(boxTokens)
              .set({
                status: "redeemed",
                redeemedAt: Date.now(),
                redeemedBy: owner.id,
              })
              .where(eq(boxTokens.id, tokenId));
            return target.transaction(callback);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    await expect(redeemToken(racingDb, guest.id, token)).rejects.toBeInstanceOf(
      TokenAlreadyRedeemedError,
    );
    expect(calls).toBe(1);
  });
});
