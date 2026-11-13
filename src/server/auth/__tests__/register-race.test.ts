import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/db/__tests__/helpers";
import { sessions, users } from "@/db/schema";
import { encodeEncryptionKeyForTests } from "@/server/auth/__tests__/helpers";
import { registerUser } from "@/server/auth/service";
import { EmailTakenError } from "@/server/errors";

/**
 * Carrera de `registerUser`: el chequeo previo por email es un select, así
 * que dos registros simultáneos con el mismo email pasan ambos el chequeo y
 * el segundo INSERT choca con el UNIQUE de `users.email`. Esa violación debe
 * salir como `EmailTakenError` (409), no como un error crudo del driver (500).
 */

vi.mock("server-only", () => ({}));

const KEY = encodeEncryptionKeyForTests();

describe("registerUser — carrera por email duplicado", () => {
  const { db, migrateOnce } = createTestDb();

  beforeAll(async () => {
    await migrateOnce();
  });

  /**
   * Proxy: el PRIMER `select` (el chequeo previo de unicidad) devuelve
   * vacío aunque la fila ya exista, simulando que el otro request insertó
   * justo después del chequeo. El resto de las queries va a la DB real.
   */
  function dbWithStaleEmailCheck(realDb: typeof db) {
    let staleCheckUsed = false;
    return new Proxy(realDb, {
      get(target, prop, receiver) {
        if (prop === "select" && !staleCheckUsed) {
          staleCheckUsed = true;
          return () => ({
            from: () => ({
              where: () => ({ limit: async () => [] }),
            }),
          });
        }
        return Reflect.get(target, prop, receiver);
      },
    });
  }

  it("el INSERT choca con el UNIQUE tras un chequeo previo vacío → EmailTakenError", async () => {
    const email = "race-stale@example.com";
    await registerUser(
      db,
      { email, password: "contrasena-segura", name: "Primera" },
      KEY,
    );
    const sessionsBefore = (await db.select().from(sessions)).length;

    const staleDb = dbWithStaleEmailCheck(db);
    await expect(
      registerUser(
        staleDb,
        { email, password: "otra-contrasena-segura", name: "Segunda" },
        KEY,
      ),
    ).rejects.toBeInstanceOf(EmailTakenError);

    // La cuenta original queda intacta y no se creó ninguna sesión nueva.
    const rows = await db.select().from(users).where(eq(users.email, email));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe("Primera");
    expect((await db.select().from(sessions)).length).toBe(sessionsBefore);
  });

  it("dos registros simultáneos con el mismo email: uno gana, el otro EmailTakenError", async () => {
    const email = "race-concurrent@example.com";

    const results = await Promise.allSettled([
      registerUser(
        db,
        { email, password: "contrasena-segura", name: "Uno" },
        KEY,
      ),
      registerUser(
        db,
        { email, password: "contrasena-segura", name: "Dos" },
        KEY,
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(EmailTakenError);

    const rows = await db.select().from(users).where(eq(users.email, email));
    expect(rows).toHaveLength(1);
  });

  it("otros errores del INSERT no se disfrazan de email_taken", async () => {
    const boom = new Error("disco lleno");
    const failingDb = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "insert") {
          return () => ({ values: () => Promise.reject(boom) });
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    await expect(
      registerUser(
        failingDb,
        {
          email: "race-other@example.com",
          password: "contrasena-segura",
          name: "Otra",
        },
        KEY,
      ),
    ).rejects.toBe(boom);
  });
});
