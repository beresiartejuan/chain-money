import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/db/__tests__/helpers";
import { transactions } from "@/db/schema";
import { MAX_BOX_BALANCE } from "@/lib/money";
import { createBox } from "@/server/boxes/service";
import { BalanceLimitExceededError } from "@/server/errors";
import { createTransactionAction } from "@/server/transactions/actions";
import { createTransaction } from "@/server/transactions/service";
import { insertRawTransaction, insertUser, sumBalance } from "./helpers";

/**
 * Tope de saldo `MAX_BOX_BALANCE` (= `Number.MAX_SAFE_INTEGER`) para los
 * depósitos. El balance se suma en SQL y se lee como `number`: por encima del
 * tope la aritmética en JS pierde precisión, así que un depósito que lo
 * superaría se rechaza dentro de la transacción de DB, sin insertar.
 *
 * Los saldos se llevan cerca del tope con un seed directo (`insertRawTransaction`)
 * porque ningún input real llega a esa cantidad en pocos pasos.
 */

// `server-only` solo funciona dentro del bundler de Next; en Vitest lanza.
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

/** Separación entre arranques de los concurrentes (ms), patrón de withdraw-rule. */
const STAGGER_MS = 60;

describe("createTransaction — tope de saldo en depósitos (MAX_BOX_BALANCE)", () => {
  const { db, migrateOnce } = createTestDb();
  holder.db = db;

  beforeAll(async () => {
    await migrateOnce();
  });

  beforeEach(() => {
    holder.userId = null;
  });

  /** Caja con saldo `balanceMinor` sembrado directamente (USD, 2 decimales). */
  async function boxWithBalance(balanceMinor: number) {
    const owner = await insertUser(db);
    const box = await createBox(db, owner.id, {
      name: "Tope",
      currency: "USD",
    });
    if (balanceMinor > 0) {
      await insertRawTransaction(db, {
        boxId: box.id,
        type: "deposit",
        amountMinor: balanceMinor,
        note: "seed",
        createdBy: owner.id,
      });
    }
    return { owner, box };
  }

  async function countRows(boxId: string): Promise<number> {
    const rows = await db
      .select()
      .from(transactions)
      .where(eq(transactions.boxId, boxId));
    return rows.length;
  }

  it("depósito que llega justo al tope → ok y balance = MAX_BOX_BALANCE", async () => {
    const { owner, box } = await boxWithBalance(MAX_BOX_BALANCE - 5);

    const tx = await createTransaction(db, owner.id, box.id, {
      type: "deposit",
      amount: "0.05",
    });

    expect(tx.amountMinor).toBe(5);
    await expect(sumBalance(db, box.id)).resolves.toBe(MAX_BOX_BALANCE);
  });

  it("depósito que supera el tope por 1 → BalanceLimitExceededError (balance_limit)", async () => {
    const { owner, box } = await boxWithBalance(MAX_BOX_BALANCE - 5);

    // Falta 5 para el tope: 6 minor lo supera por 1.
    await expect(
      createTransaction(db, owner.id, box.id, {
        type: "deposit",
        amount: "0.06",
      }),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(BalanceLimitExceededError);
      expect((error as BalanceLimitExceededError).code).toBe("balance_limit");
      return true;
    });
  });

  it("al rechazar, no se escribe la transacción y el saldo queda igual", async () => {
    const { owner, box } = await boxWithBalance(MAX_BOX_BALANCE - 5);
    const rowsBefore = await countRows(box.id);

    await expect(
      createTransaction(db, owner.id, box.id, {
        type: "deposit",
        amount: "0.06",
      }),
    ).rejects.toBeInstanceOf(BalanceLimitExceededError);

    await expect(countRows(box.id)).resolves.toBe(rowsBefore);
    await expect(sumBalance(db, box.id)).resolves.toBe(MAX_BOX_BALANCE - 5);
  });

  it("con el saldo en el tope, cualquier depósito de 1 minor se rechaza, y un withdraw sigue funcionando", async () => {
    const { owner, box } = await boxWithBalance(MAX_BOX_BALANCE);

    await expect(
      createTransaction(db, owner.id, box.id, {
        type: "deposit",
        amount: "0.01",
      }),
    ).rejects.toBeInstanceOf(BalanceLimitExceededError);

    // El tope solo limita depósitos: sacar plata sigue permitido.
    const tx = await createTransaction(db, owner.id, box.id, {
      type: "withdraw",
      amount: "0.01",
    });
    expect(tx.type).toBe("withdraw");
    await expect(sumBalance(db, box.id)).resolves.toBe(MAX_BOX_BALANCE - 1);
  });

  it("carrera: 2 depósitos simultáneos que juntos superan el tope → 1 ok, 1 balance_limit", async () => {
    const { owner, box } = await boxWithBalance(MAX_BOX_BALANCE - 10);

    // Arranques escalonados (mismo patrón que withdraw-rule): el segundo
    // depósito entra después de que el primero commitió y debe ver el saldo
    // actualizado bajo su propio `BEGIN IMMEDIATE`.
    const [first, second] = await Promise.allSettled([
      createTransaction(db, owner.id, box.id, {
        type: "deposit",
        amount: "0.06",
      }),
      (async () => {
        await new Promise((resolve) => setTimeout(resolve, STAGGER_MS));
        return createTransaction(db, owner.id, box.id, {
          type: "deposit",
          amount: "0.06",
        });
      })(),
    ]);

    const rejected = [first, second].filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(BalanceLimitExceededError);
    expect(first.status === "fulfilled" || second.status === "fulfilled").toBe(
      true,
    );
    await expect(sumBalance(db, box.id)).resolves.toBe(MAX_BOX_BALANCE - 4);
  });

  it("action: el rechazo llega a la UI como { code: 'balance_limit' }", async () => {
    const { owner, box } = await boxWithBalance(MAX_BOX_BALANCE - 5);
    holder.userId = owner.id;

    const result = await createTransactionAction(box.id, {
      type: "deposit",
      amount: "0.06",
    });

    expect(result).toEqual({
      ok: false,
      error: { code: "balance_limit" },
    });
    await expect(sumBalance(db, box.id)).resolves.toBe(MAX_BOX_BALANCE - 5);
  });

  it("action: un depósito que llega al tope devuelve ok", async () => {
    const { owner, box } = await boxWithBalance(MAX_BOX_BALANCE - 5);
    holder.userId = owner.id;

    const result = await createTransactionAction(box.id, {
      type: "deposit",
      amount: "0.05",
    });

    expect(result.ok).toBe(true);
    await expect(sumBalance(db, box.id)).resolves.toBe(MAX_BOX_BALANCE);
  });

  it("MAX_BOX_BALANCE es Number.MAX_SAFE_INTEGER", () => {
    expect(MAX_BOX_BALANCE).toBe(Number.MAX_SAFE_INTEGER);
  });
});
