import "server-only";

/**
 * Reintentos ante `SQLITE_BUSY` en el `BEGIN IMMEDIATE` de una transacción.
 * El driver local (@libsql/client 0.18) abre cada transacción con busy
 * timeout 0 (tursodatabase/libsql-client-ts#288): si otra transacción
 * escribiendo gana el lock primero, la nuestra falla al instante. La
 * escritura es igual de válida, así que se reintenta con backoff corto en
 * vez de propagar un error 500 al usuario. Los errores de dominio
 * (`LimitReachedError`, `InsufficientFundsError`, errores de token…) NUNCA
 * se reintentan: no son contention y se propagan intactos.
 */
export const BUSY_RETRY_MAX_ATTEMPTS = 3;
export const BUSY_RETRY_BASE_DELAY_MS = 25;

/**
 * Recorre la cadena de `cause` buscando el code `SQLITE_BUSY` de libSQL:
 * drizzle envuelve los errores de query en `DrizzleQueryError`, cuyo
 * `cause` es el error del driver con `code: "SQLITE_BUSY"`. El `BEGIN
 * IMMEDIATE` falla antes de pasar por drizzle (error crudo del client), y
 * el recorrido por `cause` también lo alcanza.
 */
export function isSqliteBusyError(error: unknown): boolean {
  for (
    let current: unknown = error;
    current instanceof Error;
    current = current.cause
  ) {
    const code = (current as { code?: unknown }).code;
    if (code === "SQLITE_BUSY") {
      return true;
    }
  }
  return false;
}

/** Espera `ms` milisegundos (para el backoff entre reintentos). */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Ejecuta `operation` (típicamente un `db.transaction(...)`) reintentando
 * solo ante `SQLITE_BUSY`, hasta `BUSY_RETRY_MAX_ATTEMPTS` intentos con
 * backoff lineal corto (`BUSY_RETRY_BASE_DELAY_MS * intento`). Cualquier
 * otro error se propaga en el acto, y el último `SQLITE_BUSY` se propaga
 * cuando se agotan los intentos.
 *
 * Ante `SQLITE_BUSY` el rollback automático del driver dejó la transacción
 * limpia: si el `BEGIN IMMEDIATE` falló, la tx nunca se abrió; si falló el
 * COMMIT, `Sqlite3Transaction.commit()` ya devolvió la conexión al pool y
 * `release` hace ROLLBACK de lo que quedara abierto. El reintento arranca
 * una transacción nueva, así que `operation` debe ser segura de re-ejecutar
 * (releer bajo lock, ids frescos): no debe tener efectos fuera de la
 * transacción.
 */
export async function withBusyRetry<T>(
  operation: () => Promise<T>,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= BUSY_RETRY_MAX_ATTEMPTS; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (isSqliteBusyError(error) && attempt < BUSY_RETRY_MAX_ATTEMPTS) {
        lastError = error;
        await delay(BUSY_RETRY_BASE_DELAY_MS * attempt);
        continue;
      }
      throw error;
    }
  }
  // Inalcanzable: el loop siempre retorna o lanza. Guarda para TS.
  throw lastError;
}
