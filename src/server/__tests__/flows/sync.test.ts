import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/db/__tests__/helpers";
import { SyncRequestError } from "@/lib/client/box-sync";
import { makeCursor } from "@/lib/cursor";
import { createBox, getBox } from "@/server/boxes/service";
import {
  insertAccess,
  insertRawTransaction,
  insertUser,
} from "@/server/transactions/__tests__/helpers";
import { createTransaction, resetBox } from "@/server/transactions/service";
import { createMemoryStorage, createWiredSync } from "./helpers/sync-helpers";

/**
 * T091 — flujo de la sync incremental de punta a punta: el cliente REAL
 * (`createBoxSync` + `createFetchPage`) contra el Route Handler REAL y una
 * DB real, sin navegador. Mocks: `server-only`, y sesión/`@/db` como en
 * `incremental-endpoint.test.ts`; el usuario activo se cambia con
 * `currentUserId`.
 */
vi.mock("server-only", () => ({}));

let currentUserId: string | null = null;
vi.mock("@/server/auth/session", async () => {
  const { UnauthorizedError } = await import("@/server/errors");
  return {
    requireCurrentUser: async () => {
      if (currentUserId === null) {
        throw new UnauthorizedError();
      }
      return { id: currentUserId };
    },
  };
});

let routeDb: unknown = null;
vi.mock("@/db", () => ({
  get db() {
    if (routeDb === null) {
      throw new Error("routeDb not initialized");
    }
    return routeDb;
  },
}));

import { GET } from "@/app/api/boxes/[boxId]/transactions/route";

const T0 = 1_700_000_000_000;

describe("flujo: sync incremental cliente real + servidor real (T091)", () => {
  const { db, migrateOnce } = createTestDb();

  beforeAll(async () => {
    await migrateOnce();
    routeDb = db;
  });

  /** A (owner) + B (guest view+create+reset) comparten una alcancía. */
  async function seedWorld() {
    const a = await insertUser(db);
    const b = await insertUser(db);
    const stranger = await insertUser(db);
    const box = await createBox(db, a.id, { name: "Sync", currency: "USD" });
    await insertAccess(
      db,
      box.id,
      b.id,
      a.id,
      '["view:transactions","create:transactions","reset:box"]',
    );
    return { a, b, stranger, box };
  }

  async function serverBalance(userId: string, boxId: string) {
    return (await getBox(db, userId, boxId)).balanceMinor;
  }

  it("delta exacto: A sincroniza, B agrega 3, A resincroniza y baja solo 3", async () => {
    const { a, b, box } = await seedWorld();
    await createTransaction(db, a.id, box.id, {
      type: "deposit",
      amount: "10.00",
    });
    await createTransaction(db, a.id, box.id, {
      type: "deposit",
      amount: "5.00",
    });

    const storage = createMemoryStorage();
    const client = createWiredSync(GET, storage);

    currentUserId = a.id;
    const first = await client.syncBox(box.id);
    expect(first.transactionsDownloaded).toBe(2);
    expect(first.balanceMinor).toBe(1500);

    // Sin cambios: delta vacío.
    const idle = await client.syncBox(box.id);
    expect(idle.transactionsDownloaded).toBe(0);
    expect(idle.balanceMinor).toBe(1500);

    currentUserId = b.id;
    await createTransaction(db, b.id, box.id, {
      type: "deposit",
      amount: "20.00",
    });
    await createTransaction(db, b.id, box.id, {
      type: "withdraw",
      amount: "3.50",
    });
    await createTransaction(db, b.id, box.id, {
      type: "deposit",
      amount: "1.25",
    });

    currentUserId = a.id;
    const second = await client.syncBox(box.id);
    expect(second.transactionsDownloaded).toBe(3);
    expect(second.transactionCount).toBe(5);
    expect(second.balanceMinor).toBe(await serverBalance(a.id, box.id));
    expect(second.balanceMinor).toBe(1500 + 2000 - 350 + 125);
  });

  it("paginación: limit chico da el mismo resultado que una sola página", async () => {
    const { a, box } = await seedWorld();
    for (let i = 0; i < 25; i += 1) {
      await insertRawTransaction(db, {
        boxId: box.id,
        type: i % 5 === 4 ? "withdraw" : "deposit",
        amountMinor: 100 + i,
        note: `n${i}`,
        createdBy: a.id,
        createdAt: T0 + i * 1000,
      });
    }
    currentUserId = a.id;

    const paged = createWiredSync(GET, createMemoryStorage());
    const single = createWiredSync(GET, createMemoryStorage());
    const pagedResult = await paged.syncBox(box.id, { limit: 4 });
    const singleResult = await single.syncBox(box.id, { limit: 100 });

    expect(paged.requests.length).toBe(7); // ceil(25 / 4)
    expect(single.requests.length).toBe(1);
    expect(pagedResult).toEqual(singleResult);
    expect(pagedResult.transactionsDownloaded).toBe(25);
    expect(pagedResult.balanceMinor).toBe(await serverBalance(a.id, box.id));
  });

  it("reset de B: A resincroniza un delta de 1 y el balance del cliente es 0", async () => {
    const { a, b, box } = await seedWorld();
    await createTransaction(db, a.id, box.id, {
      type: "deposit",
      amount: "40.00",
    });
    await createTransaction(db, a.id, box.id, {
      type: "withdraw",
      amount: "5.00",
    });

    const client = createWiredSync(GET, createMemoryStorage());
    currentUserId = a.id;
    const first = await client.syncBox(box.id);
    expect(first.balanceMinor).toBe(3500);

    currentUserId = b.id;
    const reset = await resetBox(db, b.id, box.id);
    expect(reset.reset).toBe(true);

    currentUserId = a.id;
    const second = await client.syncBox(box.id);
    expect(second.transactionsDownloaded).toBe(1);
    expect(second.transactionCount).toBe(3);
    expect(second.balanceMinor).toBe(0);
    expect(await serverBalance(a.id, box.id)).toBe(0);
  });

  it("cursor corrupto en storage: resync completo con balance correcto", async () => {
    const { a, box } = await seedWorld();
    await createTransaction(db, a.id, box.id, {
      type: "deposit",
      amount: "7.00",
    });
    await createTransaction(db, a.id, box.id, {
      type: "deposit",
      amount: "3.00",
    });

    const storage = createMemoryStorage();
    storage.set(box.id, {
      cursor: "###no-es-un-cursor###",
      balanceMinor: 999_999,
      transactionCount: 77,
      updatedAt: 1,
    });
    currentUserId = a.id;
    const result = await createWiredSync(GET, storage).syncBox(box.id);
    expect(result.transactionsDownloaded).toBe(2);
    expect(result.transactionCount).toBe(2);
    expect(result.balanceMinor).toBe(1000);
  });

  it("cursor válido de OTRA alcancía: el server lo rechaza y el cliente resincroniza", async () => {
    const { a, box } = await seedWorld();
    const other = await createBox(db, a.id, { name: "Otra", currency: "USD" });
    const foreign = await insertRawTransaction(db, {
      boxId: other.id,
      type: "deposit",
      amountMinor: 1,
      note: "x",
      createdBy: a.id,
      createdAt: T0,
    });
    await createTransaction(db, a.id, box.id, {
      type: "deposit",
      amount: "2.00",
    });
    await createTransaction(db, a.id, box.id, {
      type: "deposit",
      amount: "4.00",
    });

    const storage = createMemoryStorage();
    storage.set(box.id, {
      cursor: makeCursor(foreign.createdAt, foreign.id),
      balanceMinor: 12_345,
      transactionCount: 9,
      updatedAt: foreign.createdAt,
    });
    currentUserId = a.id;
    const client = createWiredSync(GET, storage);
    const result = await client.syncBox(box.id);

    // Primer pedido con cursor (rechazado) + resync completo.
    expect(client.requests[0]).toContain("sinceTransactionId=");
    expect(client.requests[1]).not.toContain("sinceTransactionId=");
    expect(result.transactionsDownloaded).toBe(2);
    expect(result.transactionCount).toBe(2);
    expect(result.balanceMinor).toBe(600);
  });

  it("sin permiso: el handler responde 404 y la sync lanza error", async () => {
    const { a, stranger, box } = await seedWorld();
    await createTransaction(db, a.id, box.id, {
      type: "deposit",
      amount: "9.00",
    });

    currentUserId = stranger.id;
    const direct = await GET(new Request("http://localhost:3000/x"), {
      params: Promise.resolve({ boxId: box.id }),
    });
    expect(direct.status).toBe(404);

    const storage = createMemoryStorage();
    const client = createWiredSync(GET, storage);
    await expect(client.syncBox(box.id)).rejects.toBeInstanceOf(
      SyncRequestError,
    );
  });

  it("sin permiso con estado guardado: el error no pisa la caché (404 con ancla → resync que falla)", async () => {
    const { a, stranger, box } = await seedWorld();
    await createTransaction(db, a.id, box.id, {
      type: "deposit",
      amount: "9.00",
    });

    const storage = createMemoryStorage();
    currentUserId = a.id;
    const client = createWiredSync(GET, storage);
    await client.syncBox(box.id);
    const saved = storage.get(box.id);
    expect(saved?.balanceMinor).toBe(900);

    currentUserId = stranger.id;
    await expect(client.syncBox(box.id)).rejects.toThrow();
    expect(storage.get(box.id)).toEqual(saved);
  });

  it("mismo createdAt: desempate por id, sin perder ni duplicar", async () => {
    const { a, b, box } = await seedWorld();
    const seed = (id: string, amountMinor: number, type = "deposit") =>
      insertRawTransaction(db, {
        boxId: box.id,
        type,
        amountMinor,
        note: id,
        createdBy: a.id,
        createdAt: T0,
        id,
      });

    // Cuatro txs con el MISMO createdAt: tres crudas y una vía el servicio
    // real con Date.now fijo (id UUIDv7 distinto).
    await seed("m-01", 100);
    await seed("m-02", 200);
    await seed("m-03", 300);
    currentUserId = b.id;
    const spy = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      await createTransaction(db, b.id, box.id, {
        type: "deposit",
        amount: "0.07",
      });
    } finally {
      spy.mockRestore();
    }

    // limit 2 corta la página EN medio del empate.
    const storage = createMemoryStorage();
    currentUserId = a.id;
    const client = createWiredSync(GET, storage);
    const first = await client.syncBox(box.id, { limit: 2 });
    expect(first.transactionsDownloaded).toBe(4);
    expect(first.transactionCount).toBe(4);
    expect(first.balanceMinor).toBe(607);

    // Más empates llegados después, con id mayor al cursor guardado.
    await seed("m-04", 400);
    await seed("m-05", 50, "withdraw");
    const second = await client.syncBox(box.id, { limit: 2 });
    expect(second.transactionsDownloaded).toBe(2);
    expect(second.transactionCount).toBe(6);
    expect(second.balanceMinor).toBe(957);
    expect(second.balanceMinor).toBe(await serverBalance(a.id, box.id));

    const fresh = await createWiredSync(GET, createMemoryStorage()).syncBox(
      box.id,
      { limit: 2 },
    );
    expect(fresh.transactionCount).toBe(6);
    expect(fresh.balanceMinor).toBe(second.balanceMinor);
  });
});
