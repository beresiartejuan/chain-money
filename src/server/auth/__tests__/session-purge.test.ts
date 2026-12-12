import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/db/__tests__/helpers";
import { sessions, users } from "@/db/schema";
import { generateAccessToken } from "@/lib/crypto/token";
import { newId } from "@/lib/ids";
import { encodeEncryptionKeyForTests } from "@/server/auth/__tests__/helpers";
import {
  createSessionRow,
  loginUser,
  purgeExpiredSessions,
  purgeExpiredSessionsSafely,
  registerUser,
  SESSION_PURGE_SAMPLE_RATE,
} from "@/server/auth/service";

/**
 * Limpieza oportunista de sesiones vencidas, contra DB real (SQLite temporal
 * con las migraciones de `drizzle/`). Cubre: el borrado por `expiresAt <= now`,
 * que las vigentes no se toquen, que un fallo del DELETE no rompa la creación
 * ni el login/registro, y que el muestreo dispare (o no) la purga.
 */

// `server-only` solo funciona dentro del bundler de Next; en Vitest lanza.
vi.mock("server-only", () => ({}));

const NOW = 1_800_000_000_000; // instante fijo para la purga explícita
const HOUR = 60 * 60 * 1000;

describe("limpieza de sesiones vencidas", () => {
  const { db, client, migrateOnce } = createTestDb();

  beforeAll(async () => {
    await migrateOnce();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function insertUser(): Promise<string> {
    const id = newId();
    await db.insert(users).values({
      id,
      email: `purge-${id}@example.com`,
      passwordHash: "scrypt$16384$8$1$seedSalt$seedHash",
      name: "Seed",
    });
    return id;
  }

  /** Inserta una fila de sesión con `expiresAt` controlado; devuelve su id. */
  async function insertSession(
    userId: string,
    expiresAt: number,
  ): Promise<string> {
    const id = generateAccessToken().hash;
    await db.insert(sessions).values({
      id,
      userId,
      expiresAt,
      createdAt: expiresAt,
    });
    return id;
  }

  async function sessionExists(id: string): Promise<boolean> {
    const rows = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.id, id));
    return rows.length > 0;
  }

  it("purgeExpiredSessions borra las vencidas (incluida expiresAt == now) y devuelve cuántas", async () => {
    const userId = await insertUser();
    const expiredOld = await insertSession(userId, NOW - HOUR);
    const expiredEdge = await insertSession(userId, NOW);
    const valid = await insertSession(userId, NOW + HOUR);

    const deleted = await purgeExpiredSessions(db, NOW);

    expect(deleted).toBeGreaterThanOrEqual(2);
    expect(await sessionExists(expiredOld)).toBe(false);
    expect(await sessionExists(expiredEdge)).toBe(false);
    expect(await sessionExists(valid)).toBe(true);
  });

  it("purgeExpiredSessions no toca sesiones vigentes", async () => {
    const userId = await insertUser();
    const valid = await insertSession(userId, NOW + 30 * 24 * HOUR);

    const deleted = await purgeExpiredSessions(db, NOW);

    expect(deleted).toBe(0);
    expect(await sessionExists(valid)).toBe(true);
  });

  it("purgeExpiredSessionsSafely no rechaza si el DELETE falla: warn y 0", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(db, "delete").mockImplementation(() => {
      throw new Error("SQLITE_BUSY");
    });

    await expect(purgeExpiredSessionsSafely(db, NOW)).resolves.toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("createSessionRow sin muestreo no dispara la purga", async () => {
    const userId = await insertUser();
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    const deleteSpy = vi.spyOn(db, "delete");

    await createSessionRow(db, userId);

    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("createSessionRow con muestreo purga las vencidas, sin bloquear la respuesta", async () => {
    const userId = await insertUser();
    const expired = await insertSession(userId, Date.now() - HOUR);
    vi.spyOn(Math, "random").mockReturnValue(0);

    const { row } = await createSessionRow(db, userId);

    await vi.waitFor(async () => {
      expect(await sessionExists(expired)).toBe(false);
    });
    expect(await sessionExists(row.id)).toBe(true);
  });

  it("un DELETE fallido en la purga no rompe createSessionRow", async () => {
    const userId = await insertUser();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.spyOn(db, "delete").mockImplementation(() => {
      throw new Error("SQLITE_BUSY");
    });

    const { token, row } = await createSessionRow(db, userId);

    expect(token).toBeTruthy();
    expect(row.userId).toBe(userId);
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalled();
    });
  });

  it("registro y login siguen funcionando con la purga fallando", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.spyOn(db, "delete").mockImplementation(() => {
      throw new Error("SQLITE_BUSY");
    });
    const email = `purge-login-${newId()}@example.com`;
    const password = "contrasena-segura";

    const registered = await registerUser(
      db,
      { email, password, name: "Ana" },
      encodeEncryptionKeyForTests(),
    );
    expect(registered.sessionToken).toBeTruthy();

    const logged = await loginUser(db, { email, password });
    expect(logged.sessionToken).toBeTruthy();
    expect(logged.user.email).toBe(email);

    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalled();
    });
  });

  it("el muestreo por defecto es ~5%", () => {
    expect(SESSION_PURGE_SAMPLE_RATE).toBe(0.05);
  });

  it("la migración crea el índice sessions_expires_at_idx", async () => {
    const result = await client.execute(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'sessions_expires_at_idx'",
    );
    expect(result.rows).toHaveLength(1);
  });
});
