import "server-only";
import { eq, lte, sql } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import { rateLimits } from "@/db/schema";
import { withBusyRetry } from "@/server/busy-retry";

/**
 * Rate limit compartido entre instancias: contadores en la tabla
 * `rate_limits` (Turso), no en memoria. En Vercel cada instancia serverless
 * tiene su propio proceso, así que un `Map` hacía el límite real N veces más
 * laxo; la DB es el único estado común.
 *
 * ## Algoritmo: ventana fija por key
 *
 * Una fila por key `{ count, windowStart, windowMs }`. Cada check hace UN
 * upsert atómico (`INSERT ... ON CONFLICT DO UPDATE ... RETURNING`), así dos
 * instancias concurrentes no pierden incrementos:
 *
 * - sin fila, o ventana vencida (`now - windowStart >= windowMs`): abre una
 *   ventana nueva con `count = 1`;
 * - dentro de la ventana: `count += 1` (también las llamadas bloqueadas, que
 *   NO estiran la ventana: el cupo vuelve recién cuando ésta termina).
 *
 * La llamada está permitida si `count <= limit`. Trade-off aceptado (igual
 * que antes): pegado al borde de dos ventanas se pueden hacer hasta ~2×
 * `limit` intentos en un tramo corto.
 *
 * ## Limpieza
 *
 * Con probabilidad `SWEEP_PROBABILITY` por check se borran las filas con la
 * ventana vencida (`sweepExpiredRateLimits`). Sin estado en proceso (válido
 * en serverless). Es best-effort: si falla se ignora, no afecta al check.
 *
 * ## Si la DB falla: fail-closed
 *
 * `checkRateLimit` propaga el error (el caller no llega a procesar el
 * intento). Justificación: login/recover/reveal/redeem consultan la MISMA
 * DB inmediatamente después, así que si el limiter no puede escribir la
 * operación tampoco podría completarse (no se pierde disponibilidad real),
 * y fail-open permitiría a un atacante que provoque errores de DB saltarse
 * el límite de fuerza bruta. `SQLITE_BUSY` transitorio se reintenta con
 * `withBusyRetry` antes de fallar.
 *
 * ## Uso
 *
 * ```ts
 * const result = await checkRateLimit(db, `login:${email}`, 5, 60_000);
 * if (!result.allowed) {
 *   // error de rate limit, informando `retryAfterMs`
 * }
 * ```
 *
 * Suposición: una misma key se consulta siempre con el mismo `windowMs`.
 */

type Db = LibSQLDatabase;

/** Resultado de un check de rate limit. */
export interface RateLimitResult {
  /** `true` si la llamada tiene cupo dentro de la ventana actual. */
  allowed: boolean;
  /**
   * `0` si la llamada está permitida; si está bloqueada, los milisegundos
   * que faltan para que la ventana reinicie y vuelva a haber cupo.
   */
  retryAfterMs: number;
}

/** Probabilidad por check de correr la limpieza de ventanas vencidas. */
export const SWEEP_PROBABILITY = 0.02;

/** Borra las filas cuya ventana venció a `now`. Devuelve nada; best-effort. */
export async function sweepExpiredRateLimits(
  db: Db,
  now: number = Date.now(),
): Promise<void> {
  await db
    .delete(rateLimits)
    .where(lte(sql`${rateLimits.windowStart} + ${rateLimits.windowMs}`, now));
}

/**
 * Aplica el límite de `limit` llamadas por ventana de `windowMs` ms para
 * `key`, contando en la DB compartida. Usa `Date.now()`, así en tests la
 * ventana se controla con fake timers.
 *
 * @returns `allowed: true` con `retryAfterMs: 0` si queda cupo; si no,
 *   `allowed: false` con los ms restantes hasta el reinicio de la ventana.
 * @throws el error de DB (fail-closed, ver arriba).
 */
export async function checkRateLimit(
  db: Db,
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult> {
  const now = Date.now();

  const expired = sql`excluded."windowStart" - ${rateLimits.windowStart} >= excluded."windowMs"`;
  const rows = await withBusyRetry(() =>
    db
      .insert(rateLimits)
      .values({ key, count: 1, windowStart: now, windowMs })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          count: sql`CASE WHEN ${expired} THEN 1 ELSE ${rateLimits.count} + 1 END`,
          windowStart: sql`CASE WHEN ${expired} THEN excluded."windowStart" ELSE ${rateLimits.windowStart} END`,
          windowMs: sql`excluded."windowMs"`,
        },
      })
      .returning({
        count: rateLimits.count,
        windowStart: rateLimits.windowStart,
      }),
  );

  // Limpieza oportunista; nunca rompe ni demora el resultado del check.
  if (Math.random() < SWEEP_PROBABILITY) {
    await sweepExpiredRateLimits(db, now).catch(() => undefined);
  }

  const row = rows[0];
  if (row === undefined) {
    // RETURNING siempre devuelve la fila; si no, no se puede afirmar nada.
    throw new Error("rate limit: el upsert no devolvió fila");
  }
  if (row.count <= limit) {
    return { allowed: true, retryAfterMs: 0 };
  }
  return {
    allowed: false,
    retryAfterMs: Math.max(0, row.windowStart + windowMs - now),
  };
}

/**
 * Borra el contador de `key`: el próximo check abre una ventana limpia.
 * Pensado para tests y para desbloqueos manuales explícitos; no afecta a
 * las demás keys.
 */
export async function resetRateLimit(db: Db, key: string): Promise<void> {
  await withBusyRetry(() =>
    db.delete(rateLimits).where(eq(rateLimits.key, key)),
  );
}
