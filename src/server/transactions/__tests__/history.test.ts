import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/db/__tests__/helpers";
import { users } from "@/db/schema";
import { type Cursor, makeCursor, parseCursor } from "@/lib/cursor";
import { newId } from "@/lib/ids";
import { createBox } from "@/server/boxes/service";
import {
  NotFoundError,
  PermissionError,
  ValidationError,
} from "@/server/errors";
import {
  getTransactionHistoryPage,
  resolveAuthorNames,
  SELF_AUTHOR_LABEL,
  TRANSACTION_HISTORY_PAGE_SIZE,
  type TransactionHistoryPage,
} from "@/server/transactions/history";
import { insertAccess, insertRawTransaction, insertUser } from "./helpers";

/**
 * Historial de la alcancía (más nueva primero) contra DB real: orden DESC
 * por `(createdAt, id)`, walk completo con `before` sin gaps ni
 * duplicados (incluso con `createdAt` compartido), gate de permisos igual
 * que el sync incremental, validación de `limit` y resolución de nombres
 * de autor. Regresión del bug "el historial mostraba las 20 más VIEJAS":
 * con más de una página, la primera tiene que traer las últimas.
 */

// `server-only` solo funciona dentro del bundler de Next; en Vitest (Node)
// lanza al importarse. Stub vacío solo para este test (patrón de
// `incremental.test.ts`). Vitest hoistea `vi.mock` al tope del archivo.
vi.mock("server-only", () => ({}));

describe("getTransactionHistoryPage", () => {
  const { db, migrateOnce } = createTestDb();

  beforeAll(async () => {
    await migrateOnce();
  });

  /** Inserta una tx con `createdAt` (y opcionalmente `id`) forzados. */
  async function seedTx(
    boxId: string,
    ownerId: string,
    createdAt: number,
    id?: string,
  ) {
    return insertRawTransaction(db, {
      boxId,
      type: "deposit",
      amountMinor: 100,
      note: `tx@${createdAt}`,
      createdBy: ownerId,
      createdAt,
      id,
    });
  }

  async function seedBox(ownerId: string, name = "Historial") {
    return createBox(db, ownerId, { name, currency: "USD" });
  }

  /** Recorre todas las páginas con `before`; devuelve ids y nº de páginas. */
  async function walk(
    userId: string,
    boxId: string,
    limit: number,
  ): Promise<{ ids: string[]; pages: TransactionHistoryPage[] }> {
    const ids: string[] = [];
    const pages: TransactionHistoryPage[] = [];
    let before: Cursor | undefined;
    for (let guard = 0; guard < 100; guard += 1) {
      const page = await getTransactionHistoryPage(db, userId, boxId, {
        before,
        limit,
      });
      pages.push(page);
      ids.push(...page.transactions.map((tx) => tx.id));
      if (page.nextCursor === null) {
        return { ids, pages };
      }
      const parsed = parseCursor(page.nextCursor);
      expect(parsed).not.toBeNull();
      before = parsed ?? undefined;
    }
    throw new Error("El walk no terminó: cursor sin avance");
  }

  it("caja vacía → { transactions: [], nextCursor: null, hasMore: false }", async () => {
    const owner = await insertUser(db);
    const box = await seedBox(owner.id, "Vacía");

    const result = await getTransactionHistoryPage(db, owner.id, box.id);

    expect(result).toEqual({
      transactions: [],
      nextCursor: null,
      hasMore: false,
    });
  });

  it("orden DESC por (createdAt, id): la más nueva primero", async () => {
    const owner = await insertUser(db);
    const box = await seedBox(owner.id);
    const t0 = 1_700_000_000_000;
    const first = await seedTx(box.id, owner.id, t0);
    const second = await seedTx(box.id, owner.id, t0 + 1000);
    const third = await seedTx(box.id, owner.id, t0 + 2000);

    const result = await getTransactionHistoryPage(db, owner.id, box.id);

    expect(result.hasMore).toBe(false);
    expect(result.nextCursor).toBeNull();
    expect(result.transactions.map((tx) => tx.id)).toEqual([
      third.id,
      second.id,
      first.id,
    ]);
  });

  it("regresión: con más de una página, la primera trae las más NUEVAS", async () => {
    const owner = await insertUser(db);
    const box = await seedBox(owner.id, "Más de una página");
    const t0 = 1_700_000_000_000;
    const total = TRANSACTION_HISTORY_PAGE_SIZE + 5;
    const seeded: string[] = [];
    for (let index = 0; index < total; index += 1) {
      const tx = await seedTx(box.id, owner.id, t0 + index * 1000);
      seeded.push(tx.id);
    }

    // Sin `limit` usa el tamaño de página de la UI.
    const page = await getTransactionHistoryPage(db, owner.id, box.id);

    expect(page.transactions).toHaveLength(TRANSACTION_HISTORY_PAGE_SIZE);
    expect(page.hasMore).toBe(true);
    // La más nueva (recién registrada) está al tope de la primera página.
    expect(page.transactions[0]?.id).toBe(seeded[total - 1]);
    expect(page.transactions.map((tx) => tx.id)).toEqual(
      [...seeded].reverse().slice(0, TRANSACTION_HISTORY_PAGE_SIZE),
    );
  });

  it("nextCursor es el de la tx más vieja de la página y solo si hasMore", async () => {
    const owner = await insertUser(db);
    const box = await seedBox(owner.id);
    const t0 = 1_700_000_000_000;
    await seedTx(box.id, owner.id, t0);
    await seedTx(box.id, owner.id, t0 + 1000);
    const newest = await seedTx(box.id, owner.id, t0 + 2000);

    const page = await getTransactionHistoryPage(db, owner.id, box.id, {
      limit: 2,
    });
    const oldestOnPage = page.transactions[1];

    expect(page.hasMore).toBe(true);
    expect(page.transactions[0]?.id).toBe(newest.id);
    expect(oldestOnPage).toBeDefined();
    expect(page.nextCursor).toBe(
      makeCursor(oldestOnPage?.createdAt ?? 0, oldestOnPage?.id ?? ""),
    );

    // Página exacta (limit == total): sin fila extra → no hay más.
    const exact = await getTransactionHistoryPage(db, owner.id, box.id, {
      limit: 3,
    });
    expect(exact.hasMore).toBe(false);
    expect(exact.nextCursor).toBeNull();
  });

  it("`before` es exclusivo: solo trae lo estrictamente anterior", async () => {
    const owner = await insertUser(db);
    const box = await seedBox(owner.id);
    const t0 = 1_700_000_000_000;
    const oldest = await seedTx(box.id, owner.id, t0);
    const middle = await seedTx(box.id, owner.id, t0 + 1000);
    await seedTx(box.id, owner.id, t0 + 2000);

    const result = await getTransactionHistoryPage(db, owner.id, box.id, {
      before: { createdAtMs: middle.createdAt, id: middle.id },
    });

    expect(result.transactions.map((tx) => tx.id)).toEqual([oldest.id]);
    expect(result.hasMore).toBe(false);
  });

  it("walk con `before` devuelve cada tx exactamente una vez, aun con createdAt compartido", async () => {
    const owner = await insertUser(db);
    const box = await seedBox(owner.id, "Empates");
    const t0 = 1_700_000_000_000;
    // Ids fijos y `createdAt` repetidos en bloques: el desempate por id
    // tiene que sostener el orden entre páginas (bordes en medio de un
    // grupo de timestamps iguales).
    const seeded = [
      await seedTx(box.id, owner.id, t0, "tx-a1"),
      await seedTx(box.id, owner.id, t0, "tx-a2"),
      await seedTx(box.id, owner.id, t0, "tx-a3"),
      await seedTx(box.id, owner.id, t0 + 1000, "tx-b1"),
      await seedTx(box.id, owner.id, t0 + 1000, "tx-b2"),
      await seedTx(box.id, owner.id, t0 + 1000, "tx-b3"),
      await seedTx(box.id, owner.id, t0 + 1000, "tx-b4"),
      await seedTx(box.id, owner.id, t0 + 2000, "tx-c1"),
      await seedTx(box.id, owner.id, t0 + 2000, "tx-c2"),
    ];
    const expected = [...seeded]
      .sort((a, b) =>
        a.createdAt !== b.createdAt
          ? b.createdAt - a.createdAt
          : b.id < a.id
            ? -1
            : 1,
      )
      .map((tx) => tx.id);

    for (const limit of [1, 2, 3, 4, 5, 9, 10]) {
      const { ids } = await walk(owner.id, box.id, limit);
      expect(ids, `limit=${limit}`).toEqual(expected);
      expect(new Set(ids).size, `limit=${limit}`).toBe(seeded.length);
    }
  });

  it("no mezcla transacciones de otra alcancía", async () => {
    const owner = await insertUser(db);
    const box = await seedBox(owner.id, "Propia");
    const other = await seedBox(owner.id, "Ajena");
    const t0 = 1_700_000_000_000;
    const mine = await seedTx(box.id, owner.id, t0);
    await seedTx(other.id, owner.id, t0 + 1000);

    const result = await getTransactionHistoryPage(db, owner.id, box.id);

    expect(result.transactions.map((tx) => tx.id)).toEqual([mine.id]);
  });

  it("extraño sin relación → NotFoundError; box inexistente → NotFoundError", async () => {
    const owner = await insertUser(db);
    const stranger = await insertUser(db);
    const box = await seedBox(owner.id);
    await seedTx(box.id, owner.id, 1_700_000_000_000);

    await expect(
      getTransactionHistoryPage(db, stranger.id, box.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      getTransactionHistoryPage(db, owner.id, newId()),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("guest sin view:transactions → PermissionError (no puede ver el historial)", async () => {
    const owner = await insertUser(db);
    const guest = await insertUser(db);
    const box = await seedBox(owner.id);
    await seedTx(box.id, owner.id, 1_700_000_000_000);
    await insertAccess(
      db,
      box.id,
      guest.id,
      owner.id,
      '["create:transactions"]',
    );

    await expect(
      getTransactionHistoryPage(db, guest.id, box.id),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(PermissionError);
      expect((error as PermissionError).code).toBe("forbidden");
      return true;
    });
  });

  it("guest con view:transactions → lee el historial (y puede paginar)", async () => {
    const owner = await insertUser(db);
    const guest = await insertUser(db);
    const box = await seedBox(owner.id);
    const t0 = 1_700_000_000_000;
    const older = await seedTx(box.id, owner.id, t0);
    const newer = await seedTx(box.id, owner.id, t0 + 1000);
    await insertAccess(db, box.id, guest.id, owner.id, '["view:transactions"]');

    const page = await getTransactionHistoryPage(db, guest.id, box.id, {
      limit: 1,
    });
    expect(page.transactions.map((tx) => tx.id)).toEqual([newer.id]);
    expect(page.hasMore).toBe(true);

    const before = page.nextCursor ? parseCursor(page.nextCursor) : null;
    expect(before).not.toBeNull();
    const rest = await getTransactionHistoryPage(db, guest.id, box.id, {
      before: before ?? undefined,
    });
    expect(rest.transactions.map((tx) => tx.id)).toEqual([older.id]);
  });

  it("limit inválido → ValidationError con fieldErrors.limit", async () => {
    const owner = await insertUser(db);
    const box = await seedBox(owner.id);

    for (const limit of [0, -1, 101, 1.5, Number.NaN]) {
      await expect(
        getTransactionHistoryPage(db, owner.id, box.id, { limit }),
      ).rejects.toSatisfy((error: unknown) => {
        expect(error).toBeInstanceOf(ValidationError);
        expect((error as ValidationError).fieldErrors.limit).toBeDefined();
        return true;
      });
    }

    // Los bordes válidos pasan.
    await expect(
      getTransactionHistoryPage(db, owner.id, box.id, { limit: 1 }),
    ).resolves.toBeDefined();
    await expect(
      getTransactionHistoryPage(db, owner.id, box.id, { limit: 100 }),
    ).resolves.toBeDefined();
  });

  it("el gate corre antes que la validación: extraño + limit inválido → NotFoundError", async () => {
    const owner = await insertUser(db);
    const stranger = await insertUser(db);
    const box = await seedBox(owner.id);

    await expect(
      getTransactionHistoryPage(db, stranger.id, box.id, { limit: 0 }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("resolveAuthorNames", () => {
  const { db, migrateOnce } = createTestDb();

  beforeAll(async () => {
    await migrateOnce();
  });

  async function insertNamedUser(name: string): Promise<string> {
    const id = newId();
    await db.insert(users).values({
      id,
      email: `named-${Date.now()}-${Math.random()}@example.com`,
      passwordHash: "scrypt$16384$8$1$seedSalt$seedHash",
      name,
    });
    return id;
  }

  it("mapea userId → nombre, deduplicando ids repetidos", async () => {
    const ana = await insertNamedUser("Ana");
    const beto = await insertNamedUser("Beto");

    const names = await resolveAuthorNames(db, [ana, beto, ana, beto, ana]);

    expect(names).toEqual({ [ana]: "Ana", [beto]: "Beto" });
  });

  it("el usuario actual figura como 'Vos' sin consultarlo", async () => {
    const ana = await insertNamedUser("Ana");
    const beto = await insertNamedUser("Beto");

    const names = await resolveAuthorNames(db, [ana, beto], ana);

    expect(SELF_AUTHOR_LABEL).toBe("Vos");
    expect(names).toEqual({ [ana]: "Vos", [beto]: "Beto" });
  });

  it("solo el usuario actual → 'Vos' sin tocar la tabla users", async () => {
    const names = await resolveAuthorNames(
      db,
      ["no-existe-en-users"],
      "no-existe-en-users",
    );

    expect(names).toEqual({ "no-existe-en-users": "Vos" });
  });

  it("ids sin fila en users quedan fuera del map; vacío → {}", async () => {
    const ana = await insertNamedUser("Ana");

    expect(await resolveAuthorNames(db, [ana, "fantasma"])).toEqual({
      [ana]: "Ana",
    });
    expect(await resolveAuthorNames(db, [])).toEqual({});
  });

  it("el usuario actual ausente de los ids no aparece en el map", async () => {
    const ana = await insertNamedUser("Ana");
    const beto = await insertNamedUser("Beto");

    expect(await resolveAuthorNames(db, [beto], ana)).toEqual({
      [beto]: "Beto",
    });
  });
});
