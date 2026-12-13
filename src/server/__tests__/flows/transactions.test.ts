import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/db/__tests__/helpers";
import { transactions } from "@/db/schema";
import { MAX_BOX_BALANCE } from "@/lib/money";
import { createBox } from "@/server/boxes/service";
import {
  BalanceLimitExceededError,
  InsufficientFundsError,
  ValidationError,
} from "@/server/errors";
import {
  insertAccess,
  insertUser,
  sumBalance,
} from "@/server/transactions/__tests__/helpers";
import { getTransactionHistoryPage } from "@/server/transactions/history";
import {
  createTransaction,
  RESET_NOTE,
  resetBox,
} from "@/server/transactions/service";

/**
 * T089 — flujo del corazón del producto contra DB real (migraciones +
 * triggers): deposit/withdraw con atribución, reglas de saldo, reset,
 * inmutabilidad e historial. Todos los movimientos pasan por los services
 * reales; los tests encadenan estado en una sola alcancía (USD, exp. 2).
 */

// `server-only` solo funciona dentro del bundler de Next; en Vitest lanza.
vi.mock("server-only", () => ({}));

/** Tope en unidades mayores (USD, 2 decimales): 90071992547409.91. */
const MAX_AMOUNT = "90071992547409.91";

describe("flujo de transacciones inmutables + reset (T089)", () => {
  const { client, db, migrateOnce } = createTestDb();

  beforeAll(async () => {
    await migrateOnce();
  });

  /** Filas crudas de la box, ordenadas de forma estable por createdAt/id. */
  async function rowsOf(boxId: string) {
    const rows = await db
      .select()
      .from(transactions)
      .where(eq(transactions.boxId, boxId));
    return rows.sort((a, b) =>
      a.createdAt === b.createdAt
        ? a.id.localeCompare(b.id)
        : a.createdAt - b.createdAt,
    );
  }

  /** Mensaje del trigger, esté en el error o en su `cause`. */
  function messageOf(error: unknown): string {
    const cause = (error as { cause?: unknown }).cause;
    const source = cause instanceof Error ? cause : error;
    return source instanceof Error ? source.message : String(source);
  }

  async function rejection(promise: Promise<unknown>): Promise<unknown> {
    try {
      await promise;
    } catch (error) {
      return error;
    }
    throw new Error("Expected the promise to reject");
  }

  // Estado compartido del flujo encadenado.
  const ctx = {
    ownerId: "",
    guestId: "",
    boxId: "",
    depositId: "",
    withdrawId: "",
    beforeResetIds: [] as string[],
    resetId: "",
  };

  it("deposit y withdraw quedan atribuidos al usuario que los hizo", async () => {
    const owner = await insertUser(db);
    const guest = await insertUser(db);
    const box = await createBox(db, owner.id, {
      name: "Flujo tx",
      currency: "USD",
    });
    await insertAccess(
      db,
      box.id,
      guest.id,
      owner.id,
      '["view:transactions","create:transactions","reset:box"]',
    );
    Object.assign(ctx, { ownerId: owner.id, guestId: guest.id, boxId: box.id });

    const deposit = await createTransaction(db, owner.id, box.id, {
      type: "deposit",
      amount: "100.50",
      counterparty: "Abuela",
      note: "Cumple",
    });
    const withdraw = await createTransaction(db, guest.id, box.id, {
      type: "withdraw",
      amount: "30",
    });
    ctx.depositId = deposit.id;
    ctx.withdrawId = withdraw.id;

    expect(deposit).toMatchObject({
      type: "deposit",
      amountMinor: 10050,
      createdBy: owner.id,
      counterparty: "Abuela",
      note: "Cumple",
    });
    expect(withdraw).toMatchObject({
      type: "withdraw",
      amountMinor: 3000,
      createdBy: guest.id,
    });
    expect(await sumBalance(db, box.id)).toBe(7050);
  });

  it("withdraw mayor al balance se rechaza con InsufficientFundsError y no escribe nada", async () => {
    const before = await rowsOf(ctx.boxId);

    const error = await rejection(
      createTransaction(db, ctx.ownerId, ctx.boxId, {
        type: "withdraw",
        amount: "70.51", // 1 centavo más que el balance (70.50)
      }),
    );

    expect(error).toBeInstanceOf(InsufficientFundsError);
    expect(await rowsOf(ctx.boxId)).toEqual(before);
    expect(await sumBalance(db, ctx.boxId)).toBe(7050);

    // Retirar exactamente el balance sí pasa (borde), y se devuelve.
    const exact = await createTransaction(db, ctx.ownerId, ctx.boxId, {
      type: "withdraw",
      amount: "70.50",
    });
    expect(exact.amountMinor).toBe(7050);
    expect(await sumBalance(db, ctx.boxId)).toBe(0);
    await createTransaction(db, ctx.ownerId, ctx.boxId, {
      type: "deposit",
      amount: "70.50",
    });
    expect(await sumBalance(db, ctx.boxId)).toBe(7050);
  });

  it("deposit que supera MAX_BOX_BALANCE se rechaza; el que llega justo al tope pasa", async () => {
    // Fondo aparte para no ensuciar el flujo principal con el tope.
    const owner = await insertUser(db);
    const box = await createBox(db, owner.id, {
      name: "Flujo tope",
      currency: "USD",
    });

    const atCap = await createTransaction(db, owner.id, box.id, {
      type: "deposit",
      amount: MAX_AMOUNT,
    });
    expect(atCap.amountMinor).toBe(MAX_BOX_BALANCE);
    expect(await sumBalance(db, box.id)).toBe(MAX_BOX_BALANCE);

    const before = await rowsOf(box.id);
    const error = await rejection(
      createTransaction(db, owner.id, box.id, {
        type: "deposit",
        amount: "0.01",
      }),
    );
    expect(error).toBeInstanceOf(BalanceLimitExceededError);
    expect(await rowsOf(box.id)).toEqual(before);

    // Un centavo por debajo del tope: pasa y llega justo.
    await createTransaction(db, owner.id, box.id, {
      type: "withdraw",
      amount: "0.01",
    });
    const exact = await createTransaction(db, owner.id, box.id, {
      type: "deposit",
      amount: "0.01",
    });
    expect(exact.type).toBe("deposit");
    expect(await sumBalance(db, box.id)).toBe(MAX_BOX_BALANCE);

    // Y el tope también aplica al flujo principal: nada se escribió allí.
    expect(await sumBalance(db, ctx.boxId)).toBe(7050);
  });

  it("reset con balance 7050 registra un evento con el monto real reseteado", async () => {
    ctx.beforeResetIds = (await rowsOf(ctx.boxId)).map((r) => r.id);
    const countBefore = ctx.beforeResetIds.length;

    const result = await resetBox(db, ctx.guestId, ctx.boxId);
    expect(result).toEqual({ ok: true, reset: true, balanceMinor: 0 });

    const rows = await rowsOf(ctx.boxId);
    expect(rows).toHaveLength(countBefore + 1);
    const reset = rows.find((r) => !ctx.beforeResetIds.includes(r.id));
    expect(reset).toMatchObject({
      type: "reset",
      amountMinor: -7050,
      createdBy: ctx.guestId,
      counterparty: null,
      note: RESET_NOTE,
    });
    ctx.resetId = reset?.id ?? "";
    expect(await sumBalance(db, ctx.boxId)).toBe(0);
  });

  it("un segundo reset con balance 0 es no-op: no inserta nada", async () => {
    const before = await rowsOf(ctx.boxId);

    const result = await resetBox(db, ctx.ownerId, ctx.boxId);

    expect(result).toEqual({ ok: true, reset: false, balanceMinor: 0 });
    expect(await rowsOf(ctx.boxId)).toEqual(before);
  });

  it("UPDATE y DELETE crudos sobre transactions fallan por el trigger", async () => {
    const before = await rowsOf(ctx.boxId);

    const updateError = await rejection(
      client.execute({
        sql: "UPDATE transactions SET amountMinor = 1 WHERE id = ?",
        args: [ctx.depositId],
      }),
    );
    expect(messageOf(updateError)).toMatch(/transactions are immutable/);

    const deleteError = await rejection(
      client.execute({
        sql: "DELETE FROM transactions WHERE id = ?",
        args: [ctx.resetId],
      }),
    );
    expect(messageOf(deleteError)).toMatch(/transactions are immutable/);

    // También vía Drizzle (db.update / db.delete) y sobre toda la tabla.
    const drizzleDelete = await rejection(
      db.delete(transactions).where(eq(transactions.boxId, ctx.boxId)),
    );
    expect(messageOf(drizzleDelete)).toMatch(/transactions are immutable/);

    expect(await rowsOf(ctx.boxId)).toEqual(before);
  });

  it("el historial completo, incluidas las filas previas al reset, sigue intacto y suma 0", async () => {
    const rows = await rowsOf(ctx.boxId);

    // Todas las filas previas al reset siguen, con sus datos originales.
    for (const id of ctx.beforeResetIds) {
      expect(rows.some((r) => r.id === id)).toBe(true);
    }
    expect(rows.find((r) => r.id === ctx.depositId)).toMatchObject({
      type: "deposit",
      amountMinor: 10050,
      createdBy: ctx.ownerId,
    });
    expect(rows.find((r) => r.id === ctx.withdrawId)).toMatchObject({
      type: "withdraw",
      amountMinor: 3000,
      createdBy: ctx.guestId,
    });
    // deposit, withdraw, withdraw exacto, deposit, reset.
    expect(rows).toHaveLength(ctx.beforeResetIds.length + 1);
    expect(rows).toHaveLength(5);

    // Suma de signos (reset trae su propio signo) coincide con el balance.
    const signed = rows.reduce(
      (total, r) =>
        total + (r.type === "withdraw" ? -r.amountMinor : r.amountMinor),
      0,
    );
    expect(signed).toBe(0);
    expect(await sumBalance(db, ctx.boxId)).toBe(0);
  });

  it("el historial se ordena del más nuevo al más viejo", async () => {
    // Un movimiento posterior al reset: debe aparecer primero.
    const after = await createTransaction(db, ctx.ownerId, ctx.boxId, {
      type: "deposit",
      amount: "1",
    });

    const page = await getTransactionHistoryPage(db, ctx.ownerId, ctx.boxId);
    const ids = page.transactions.map((t) => t.id);

    expect(page.hasMore).toBe(false);
    expect(ids[0]).toBe(after.id);
    expect(ids[1]).toBe(ctx.resetId);
    expect(ids).toHaveLength(6);

    // DESC por (createdAt, id).
    for (let i = 1; i < page.transactions.length; i++) {
      const prev = page.transactions[i - 1];
      const cur = page.transactions[i];
      if (!prev || !cur) {
        throw new Error("unreachable");
      }
      const prevKey = [prev.createdAt, prev.id] as const;
      const curKey = [cur.createdAt, cur.id] as const;
      expect(
        prevKey[0] > curKey[0] ||
          (prevKey[0] === curKey[0] && prevKey[1] > curKey[1]),
      ).toBe(true);
    }
  });

  describe("validación de montos", () => {
    const invalid: [string, string][] = [
      ["cero", "0"],
      ["cero con decimales", "0.00"],
      ["negativo", "-5"],
      ["más de 2 decimales", "1.234"],
      ["no numérico", "abc"],
      ["vacío", ""],
      ["con coma", "1,50"],
    ];

    for (const type of ["deposit", "withdraw"] as const) {
      for (const [label, amount] of invalid) {
        it(`${type} con monto ${label} (${JSON.stringify(amount)}) → ValidationError sin escribir`, async () => {
          const before = await rowsOf(ctx.boxId);

          const error = await rejection(
            createTransaction(db, ctx.ownerId, ctx.boxId, { type, amount }),
          );

          expect(error).toBeInstanceOf(ValidationError);
          expect((error as ValidationError).fieldErrors).toHaveProperty(
            "amount",
          );
          expect(await rowsOf(ctx.boxId)).toEqual(before);
        });
      }
    }
  });
});
