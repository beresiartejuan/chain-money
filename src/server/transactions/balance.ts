import "server-only";
import { sql } from "drizzle-orm";
import { transactions } from "@/db/schema";

/**
 * Expresión SQL del balance de una alcancía: fuente única de la fórmula
 * (la usan `transactions/service.ts` para el chequeo de fondos/reset y
 * `boxes/service.ts` para los balances agregados del dashboard).
 *
 * `deposit` suma +amountMinor, `withdraw` suma -amountMinor y `reset` suma
 * su `amountMinor` (que por construcción es -(balance previo) y lleva a 0).
 * `COALESCE` devuelve 0 para una alcancía sin transacciones. Se calcula,
 * nunca se almacena (PRODUCT.md, invariante 9).
 */
export function balanceSql() {
  return sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'withdraw' THEN -${transactions.amountMinor} ELSE ${transactions.amountMinor} END), 0)`;
}
