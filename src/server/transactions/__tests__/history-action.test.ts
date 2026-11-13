import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/db/__tests__/helpers";
import { users } from "@/db/schema";
import { makeCursor } from "@/lib/cursor";
import { newId } from "@/lib/ids";
import { createBox } from "@/server/boxes/service";
import { loadTransactionHistoryAction } from "@/server/transactions/actions";
import { TRANSACTION_HISTORY_PAGE_SIZE } from "@/server/transactions/history";
import { insertAccess, insertRawTransaction } from "./helpers";

/**
 * `loadTransactionHistoryAction` (capa delgada del botón "Cargar
 * anteriores"): sesión, parseo del cursor opaco, mapeo de errores de
 * dominio a códigos tipados y nombres de autor por página ("Vos" para el
 * usuario de la sesión). La lógica de orden/paginación se cubre en
 * `history.test.ts`; acá se fija el contrato de la action.
 *
 * La sesión (`requireCurrentUser`, que lee cookies) y el cliente `db` se
 * reemplazan por dobles: la action usa la DB de test real.
 */

// `server-only` solo funciona dentro del bundler de Next; en Vitest (Node)
// lanza al importarse. Stub vacío solo para este test.
vi.mock("server-only", () => ({}));

const holder = vi.hoisted(() => ({
  db: undefined as unknown,
  userId: null as string | null,
}));

vi.mock("@/db", () => ({
  get db() {
    return holder.db;
  },
}));

vi.mock("@/server/auth/session", async () => {
  const { UnauthorizedError: Unauthorized } = await import("@/server/errors");
  return {
    requireCurrentUser: async () => {
      if (holder.userId === null) {
        throw new Unauthorized();
      }
      return { id: holder.userId };
    },
  };
});

describe("loadTransactionHistoryAction", () => {
  const { db, migrateOnce } = createTestDb();
  holder.db = db;

  beforeAll(async () => {
    await migrateOnce();
  });

  beforeEach(() => {
    holder.userId = null;
  });

  async function insertNamedUser(name: string): Promise<string> {
    const id = newId();
    await db.insert(users).values({
      id,
      email: `action-${Date.now()}-${Math.random()}@example.com`,
      passwordHash: "scrypt$16384$8$1$seedSalt$seedHash",
      name,
    });
    return id;
  }

  /** Box con `count` depósitos; los pares los hace el owner, los impares el guest. */
  async function seedBox(count: number) {
    const ownerId = await insertNamedUser("Dueña");
    const guestId = await insertNamedUser("Invitado");
    const box = await createBox(db, ownerId, {
      name: "Acción",
      currency: "USD",
    });
    await insertAccess(db, box.id, guestId, ownerId, '["view:transactions"]');
    const t0 = 1_700_000_000_000;
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const tx = await insertRawTransaction(db, {
        boxId: box.id,
        type: "deposit",
        amountMinor: 100,
        note: `n${index}`,
        createdBy: index % 2 === 0 ? ownerId : guestId,
        createdAt: t0 + index * 1000,
      });
      ids.push(tx.id);
    }
    return { ownerId, guestId, box, ids };
  }

  it("sin sesión → unauthorized", async () => {
    const { box } = await seedBox(1);

    const result = await loadTransactionHistoryAction(box.id, null);

    expect(result).toEqual({ ok: false, error: { code: "unauthorized" } });
  });

  it("cursor null → primera página, la más nueva primero, con nombres de autor", async () => {
    const { ownerId, box, ids } = await seedBox(
      TRANSACTION_HISTORY_PAGE_SIZE + 5,
    );
    holder.userId = ownerId;

    const result = await loadTransactionHistoryAction(box.id, null);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.transactions).toHaveLength(TRANSACTION_HISTORY_PAGE_SIZE);
    expect(result.transactions[0]?.id).toBe(ids[ids.length - 1]);
    expect(result.hasMore).toBe(true);
    expect(result.nextCursor).not.toBeNull();
    // Autores de la página: el owner de la sesión es "Vos"; el guest, su nombre.
    expect(Object.values(result.authorNames).sort()).toEqual([
      "Invitado",
      "Vos",
    ]);
  });

  it("walk por cursor: cada tx exactamente una vez y autores de páginas posteriores resueltos", async () => {
    const total = TRANSACTION_HISTORY_PAGE_SIZE * 2 + 5;
    const { guestId, box, ids } = await seedBox(total);
    holder.userId = guestId;

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const result = await loadTransactionHistoryAction(box.id, cursor);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      pages += 1;
      seen.push(...result.transactions.map((tx) => tx.id));
      // Cada página trae los nombres de SUS autores (no "Usuario").
      for (const tx of result.transactions) {
        expect(result.authorNames[tx.createdBy]).toBe(
          tx.createdBy === guestId ? "Vos" : "Dueña",
        );
      }
      expect(result.hasMore).toBe(result.nextCursor !== null);
      cursor = result.nextCursor;
    } while (cursor !== null);

    expect(pages).toBe(3);
    expect(seen).toEqual([...ids].reverse());
  });

  it("cursor inválido → validation con fieldErrors.cursor", async () => {
    const { ownerId, box } = await seedBox(1);
    holder.userId = ownerId;

    for (const cursor of ["garbage", "", "e30", 42 as unknown as string]) {
      const result = await loadTransactionHistoryAction(box.id, cursor);
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }
      expect(result.error.code).toBe("validation");
      expect(
        result.error.code === "validation" && result.error.fieldErrors.cursor,
      ).toBeTruthy();
    }
  });

  it("extraño o box inexistente → not_found", async () => {
    const { box } = await seedBox(1);
    holder.userId = await insertNamedUser("Extraño");

    expect(await loadTransactionHistoryAction(box.id, null)).toEqual({
      ok: false,
      error: { code: "not_found" },
    });
    expect(
      await loadTransactionHistoryAction(newId(), makeCursor(1, "x")),
    ).toEqual({ ok: false, error: { code: "not_found" } });
  });

  it("guest sin view:transactions → forbidden", async () => {
    const { ownerId, box } = await seedBox(1);
    const guestId = await insertNamedUser("Solo crea");
    await insertAccess(db, box.id, guestId, ownerId, '["create:transactions"]');
    holder.userId = guestId;

    expect(await loadTransactionHistoryAction(box.id, null)).toEqual({
      ok: false,
      error: { code: "forbidden" },
    });
  });

  it("caja vacía → ok con lista vacía, sin cursor ni autores", async () => {
    const { ownerId, box } = await seedBox(0);
    holder.userId = ownerId;

    expect(await loadTransactionHistoryAction(box.id, null)).toEqual({
      ok: true,
      transactions: [],
      nextCursor: null,
      hasMore: false,
      authorNames: {},
    });
  });
});
