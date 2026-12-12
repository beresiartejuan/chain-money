import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createTestDb } from "@/db/__tests__/helpers";
import { rateLimits } from "@/db/schema";
import {
  checkRateLimit,
  resetRateLimit,
  SWEEP_PROBABILITY,
  sweepExpiredRateLimits,
} from "@/server/rate-limit";

// `server-only` solo funciona dentro del bundler de Next; en Vitest (Node)
// lanza al importarse. Stub vacío solo para este test.
vi.mock("server-only", () => ({}));

/**
 * T030 — rate limit compartido (DB). Sin sleeps reales: el tiempo se controla con
 * fake timers de Vitest, que también finge `Date.now()`, la única fuente de
 * tiempo que usa el módulo.
 */

const KEY = "login:ana@example.com";
const OTHER_KEY = "login:bob@example.com";
const LIMIT = 5;
const WINDOW_MS = 60_000;

describe("checkRateLimit", () => {
  const { db, migrateOnce } = createTestDb();

  beforeAll(async () => {
    await migrateOnce();
  });

  beforeEach(async () => {
    vi.useFakeTimers();
    await resetRateLimit(db, KEY);
    await resetRateLimit(db, OTHER_KEY);
  });

  afterEach(async () => {
    await resetRateLimit(db, KEY);
    await resetRateLimit(db, OTHER_KEY);
    vi.useRealTimers();
  });

  it("permite hasta limit llamadas dentro de la ventana", async () => {
    for (let i = 0; i < LIMIT; i += 1) {
      const result = await checkRateLimit(db, KEY, LIMIT, WINDOW_MS);
      expect(result).toEqual({ allowed: true, retryAfterMs: 0 });
    }
  });

  it("bloquea la (limit+1)-ésima llamada con retryAfterMs > 0", async () => {
    for (let i = 0; i < LIMIT; i += 1) {
      await checkRateLimit(db, KEY, LIMIT, WINDOW_MS);
    }

    const blocked = await checkRateLimit(db, KEY, LIMIT, WINDOW_MS);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBeGreaterThan(0);
  });

  it("tras agotar el cupo, bloquea en 0 ms restantes justo al vencer la ventana", async () => {
    for (let i = 0; i < LIMIT; i += 1) {
      await checkRateLimit(db, KEY, LIMIT, WINDOW_MS);
    }

    vi.advanceTimersByTime(WINDOW_MS - 1);
    expect((await checkRateLimit(db, KEY, LIMIT, WINDOW_MS)).allowed).toBe(
      false,
    );

    // Al vencer la ventana se abre una nueva: vuelve a permitir.
    vi.advanceTimersByTime(1);
    expect(await checkRateLimit(db, KEY, LIMIT, WINDOW_MS)).toEqual({
      allowed: true,
      retryAfterMs: 0,
    });
  });

  it("vuelve a permitir después de la ventana (fake timers)", async () => {
    for (let i = 0; i < LIMIT; i += 1) {
      await checkRateLimit(db, KEY, LIMIT, WINDOW_MS);
    }
    expect((await checkRateLimit(db, KEY, LIMIT, WINDOW_MS)).allowed).toBe(
      false,
    );

    vi.advanceTimersByTime(WINDOW_MS);
    expect(await checkRateLimit(db, KEY, LIMIT, WINDOW_MS)).toEqual({
      allowed: true,
      retryAfterMs: 0,
    });
  });

  it("keys distintas no comparten contador", async () => {
    for (let i = 0; i < LIMIT; i += 1) {
      await checkRateLimit(db, KEY, LIMIT, WINDOW_MS);
    }
    // KEY agotó su cupo, OTHER_KEY arranca con ventana propia.
    expect(await checkRateLimit(db, OTHER_KEY, LIMIT, WINDOW_MS)).toEqual({
      allowed: true,
      retryAfterMs: 0,
    });
    expect((await checkRateLimit(db, KEY, LIMIT, WINDOW_MS)).allowed).toBe(
      false,
    );
  });

  it("resetRateLimit limpia el contador de la key", async () => {
    for (let i = 0; i < LIMIT; i += 1) {
      await checkRateLimit(db, KEY, LIMIT, WINDOW_MS);
    }
    expect((await checkRateLimit(db, KEY, LIMIT, WINDOW_MS)).allowed).toBe(
      false,
    );

    await resetRateLimit(db, KEY);
    expect(await checkRateLimit(db, KEY, LIMIT, WINDOW_MS)).toEqual({
      allowed: true,
      retryAfterMs: 0,
    });
  });

  it("sweepExpiredRateLimits borra solo las filas vencidas", async () => {
    await checkRateLimit(db, KEY, LIMIT, WINDOW_MS);
    vi.advanceTimersByTime(WINDOW_MS - 1);
    await checkRateLimit(db, OTHER_KEY, LIMIT, WINDOW_MS);
    vi.advanceTimersByTime(1);

    await sweepExpiredRateLimits(db);

    const keys = (await db.select().from(rateLimits)).map((r) => r.key);
    expect(keys).toContain(OTHER_KEY);
    expect(keys).not.toContain(KEY);
  });

  it("el check dispara la limpieza oportunista (SWEEP_PROBABILITY)", async () => {
    await checkRateLimit(db, KEY, LIMIT, WINDOW_MS);
    vi.advanceTimersByTime(WINDOW_MS + 1);

    const random = vi
      .spyOn(Math, "random")
      .mockReturnValue(SWEEP_PROBABILITY / 2);
    await checkRateLimit(db, OTHER_KEY, LIMIT, WINDOW_MS);
    random.mockRestore();

    const keys = (await db.select().from(rateLimits)).map((r) => r.key);
    expect(keys).not.toContain(KEY);
  });

  it("un error de DB se propaga (fail-closed)", async () => {
    // Un error de DB se propaga (fail-closed): el caller no procesa el intento.
    const broken = {
      insert: () => {
        throw new Error("db down");
      },
    } as unknown as typeof db;
    await expect(checkRateLimit(broken, KEY, LIMIT, WINDOW_MS)).rejects.toThrow(
      "db down",
    );
  });
});
