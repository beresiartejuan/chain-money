import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUSY_RETRY_BASE_DELAY_MS,
  BUSY_RETRY_MAX_ATTEMPTS,
  isSqliteBusyError,
  withBusyRetry,
} from "@/server/busy-retry";
import { LimitReachedError } from "@/server/errors";

/**
 * Helper compartido de reintentos ante `SQLITE_BUSY`: solo reintenta
 * contention del driver (con backoff lineal corto), nunca errores de
 * dominio ni cualquier otro error. Los timers van falsos para verificar el
 * backoff sin dormir de verdad.
 */

vi.mock("server-only", () => ({}));

/** Error que simula el SQLITE_BUSY del driver (con `code`, como libSQL). */
function busyError(message = "database is locked"): Error {
  return Object.assign(new Error(message), { code: "SQLITE_BUSY" });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("isSqliteBusyError", () => {
  it("detecta el code SQLITE_BUSY directo", () => {
    expect(isSqliteBusyError(busyError())).toBe(true);
  });

  it("recorre la cadena de cause (DrizzleQueryError envuelve el del driver)", () => {
    const wrapped = new Error("Failed query", { cause: busyError() });
    const doubleWrapped = new Error("outer", { cause: wrapped });
    expect(isSqliteBusyError(wrapped)).toBe(true);
    expect(isSqliteBusyError(doubleWrapped)).toBe(true);
  });

  it("no confunde otros errores ni valores no-Error", () => {
    expect(isSqliteBusyError(new Error("boom"))).toBe(false);
    expect(
      isSqliteBusyError(
        Object.assign(new Error("x"), { code: "SQLITE_CONSTRAINT_UNIQUE" }),
      ),
    ).toBe(false);
    expect(isSqliteBusyError(new LimitReachedError())).toBe(false);
    expect(isSqliteBusyError("SQLITE_BUSY")).toBe(false);
    expect(isSqliteBusyError(null)).toBe(false);
    expect(isSqliteBusyError(undefined)).toBe(false);
  });
});

describe("withBusyRetry", () => {
  it("sin error: ejecuta una sola vez y devuelve el resultado", async () => {
    const operation = vi.fn().mockResolvedValue("ok");

    await expect(withBusyRetry(operation)).resolves.toBe("ok");
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("reintenta ante SQLITE_BUSY con backoff lineal (25ms, 50ms) y devuelve el éxito", async () => {
    vi.useFakeTimers();
    const operation = vi
      .fn()
      .mockRejectedValueOnce(busyError())
      .mockRejectedValueOnce(busyError())
      .mockResolvedValueOnce("ok");

    const promise = withBusyRetry(operation);
    expect(operation).toHaveBeenCalledTimes(1);

    // Tras el 1er BUSY espera BASE * 1 antes del 2º intento.
    await vi.advanceTimersByTimeAsync(BUSY_RETRY_BASE_DELAY_MS - 1);
    expect(operation).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(operation).toHaveBeenCalledTimes(2);

    // Tras el 2º BUSY espera BASE * 2 antes del 3º.
    await vi.advanceTimersByTimeAsync(BUSY_RETRY_BASE_DELAY_MS * 2 - 1);
    expect(operation).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);

    await expect(promise).resolves.toBe("ok");
    expect(operation).toHaveBeenCalledTimes(3);
  });

  it("agota los intentos: propaga el último SQLITE_BUSY sin intento extra", async () => {
    vi.useFakeTimers();
    const operation = vi.fn().mockImplementation(() => {
      return Promise.reject(busyError(`busy #${operation.mock.calls.length}`));
    });

    const promise = withBusyRetry(operation);
    // Adjunto el handler antes de avanzar los timers: evita un rechazo sin
    // manejar mientras corren los backoffs.
    const assertion = expect(promise).rejects.toThrowError(
      `busy #${BUSY_RETRY_MAX_ATTEMPTS}`,
    );
    await vi.runAllTimersAsync();
    await assertion;

    expect(operation).toHaveBeenCalledTimes(BUSY_RETRY_MAX_ATTEMPTS);
  });

  it("errores de dominio no se reintentan: se propagan intactos al primer intento", async () => {
    const domainError = new LimitReachedError();
    const operation = vi.fn().mockRejectedValue(domainError);

    await expect(withBusyRetry(operation)).rejects.toBe(domainError);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("cualquier otro error tampoco se reintenta", async () => {
    const operation = vi.fn().mockRejectedValue(new Error("boom"));

    await expect(withBusyRetry(operation)).rejects.toThrowError("boom");
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("un error de dominio tras un BUSY sale sin más reintentos", async () => {
    vi.useFakeTimers();
    const domainError = new LimitReachedError();
    const operation = vi
      .fn()
      .mockRejectedValueOnce(busyError())
      .mockRejectedValueOnce(domainError);

    const promise = withBusyRetry(operation);
    const assertion = expect(promise).rejects.toBe(domainError);
    await vi.runAllTimersAsync();
    await assertion;

    expect(operation).toHaveBeenCalledTimes(2);
  });
});
