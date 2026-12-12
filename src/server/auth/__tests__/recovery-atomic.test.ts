import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/db/__tests__/helpers";
import { sessions, users } from "@/db/schema";
import { encodeEncryptionKeyForTests } from "@/server/auth/__tests__/helpers";
import { recoverAccount } from "@/server/auth/recovery";
import { createSessionRow, registerUser } from "@/server/auth/service";
import { resetRateLimit } from "@/server/rate-limit";

/**
 * `recoverAccount` es atómico: el reset de password y el borrado de TODAS
 * las sesiones corren en una sola transacción. Si el delete de sesiones
 * falla, el password tampoco cambia (nunca quedan sesiones viejas vivas con
 * el password ya reseteado). Además bumpea `users.updatedAt` y reintenta
 * ante `SQLITE_BUSY` (el `BEGIN IMMEDIATE` de la transacción no espera).
 */

vi.mock("server-only", () => ({}));

const EMAIL = "recover-atomic@example.com";
const OLD_PASSWORD = "password-viejo-seguro";
const NEW_PASSWORD = "password-nuevo-seguro";

describe("recoverAccount — atomicidad y updatedAt", () => {
  const { db, migrateOnce } = createTestDb();
  const key = encodeEncryptionKeyForTests();
  let phrase: string;
  let userId: string;

  beforeAll(async () => {
    await migrateOnce();
    const registered = await registerUser(
      db,
      { email: EMAIL, password: OLD_PASSWORD, name: "Atomic" },
      key,
    );
    phrase = registered.recoveryPhrase;
    userId = registered.user.id;
  });

  async function loadUser() {
    const rows = await db.select().from(users).where(eq(users.id, userId));
    const row = rows[0];
    if (!row) {
      throw new Error("user not found");
    }
    return row;
  }

  it("bumpea updatedAt al resetear el password", async () => {
    // `updatedAt` solo se asigna al insertar: lo llevo a un valor viejo
    // conocido para que el bump sea inequívoco.
    await db.update(users).set({ updatedAt: 1 }).where(eq(users.id, userId));
    const before = Date.now();
    await resetRateLimit(db, `recover:${EMAIL}`);

    await recoverAccount(db, {
      email: EMAIL,
      phrase,
      newPassword: NEW_PASSWORD,
    });

    const after = await loadUser();
    expect(after.updatedAt).toBeGreaterThanOrEqual(before);
    expect(after.updatedAt).toBeLessThanOrEqual(Date.now());
  });

  it("si el delete de sesiones falla, el password NO cambia y las sesiones sobreviven", async () => {
    await resetRateLimit(db, `recover:${EMAIL}`);
    await createSessionRow(db, userId);
    await createSessionRow(db, userId);
    const hashBefore = (await loadUser()).passwordHash;
    const updatedAtBefore = (await loadUser()).updatedAt;

    const boom = new Error("falla el delete de sesiones");
    // Proxy: la tx real corre, pero su `delete` explota DESPUÉS del update
    // de password → el rollback debe deshacer el update.
    const failingDeleteDb = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "transaction") {
          return (callback: (tx: typeof db) => Promise<unknown>) =>
            target.transaction((tx) =>
              callback(
                new Proxy(tx as unknown as typeof db, {
                  get(txTarget, txProp, txReceiver) {
                    if (txProp === "delete") {
                      return () => {
                        throw boom;
                      };
                    }
                    return Reflect.get(txTarget, txProp, txReceiver);
                  },
                }),
              ),
            );
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    await expect(
      recoverAccount(failingDeleteDb, {
        email: EMAIL,
        phrase,
        newPassword: "otro-password-distinto",
      }),
    ).rejects.toBe(boom);

    const after = await loadUser();
    expect(after.passwordHash).toBe(hashBefore);
    expect(after.updatedAt).toBe(updatedAtBefore);
    const remaining = await db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, userId));
    expect(remaining).toHaveLength(2);
  });

  it("ante SQLITE_BUSY en el BEGIN IMMEDIATE reintenta y completa el reset", async () => {
    await resetRateLimit(db, `recover:${EMAIL}`);
    await createSessionRow(db, userId);
    let calls = 0;
    const busyOnceDb = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "transaction") {
          return (callback: Parameters<typeof target.transaction>[0]) => {
            calls += 1;
            if (calls === 1) {
              return Promise.reject(
                Object.assign(new Error("database is locked"), {
                  code: "SQLITE_BUSY",
                }),
              );
            }
            return target.transaction(callback);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    await expect(
      recoverAccount(busyOnceDb, {
        email: EMAIL,
        phrase,
        newPassword: "password-tras-busy",
      }),
    ).resolves.toEqual({ ok: true });

    expect(calls).toBe(2);
    const remaining = await db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, userId));
    expect(remaining).toHaveLength(0);
  });
});
