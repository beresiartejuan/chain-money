import { describe, expect, it } from "vitest";
import { revealErrorMessage } from "../recovery-messages";

describe("revealErrorMessage", () => {
  it("rate_limited incluye la espera", () => {
    expect(
      revealErrorMessage({ code: "rate_limited", retryAfterMs: 600_000 }),
    ).toContain("10 min");
  });

  it("rate_limited sin retryAfterMs usa texto genérico de espera", () => {
    expect(revealErrorMessage({ code: "rate_limited" })).toContain("más tarde");
  });

  it("unauthorized pide volver a iniciar sesión", () => {
    expect(revealErrorMessage({ code: "unauthorized" })).toContain(
      "Iniciá sesión",
    );
  });

  it("no_recovery_phrase y unreadable tienen mensaje propio", () => {
    expect(revealErrorMessage({ code: "no_recovery_phrase" })).toContain(
      "no tiene",
    );
    expect(
      revealErrorMessage({ code: "recovery_phrase_unreadable" }),
    ).toContain("No pudimos leer");
  });

  it("código desconocido cae en el genérico", () => {
    expect(revealErrorMessage({ code: "x" })).toBe(
      "Ocurrió un error inesperado. Intentá de nuevo.",
    );
  });
});
