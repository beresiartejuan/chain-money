import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  actionFieldErrors,
  normalizeRecoveryPhraseInput,
  safeInternalPath,
  zodFieldErrors,
} from "@/app/(auth)/_lib/forms";

/**
 * Helpers puros de los formularios de auth. `safeInternalPath` es la
 * defensa contra open redirect del query param `next` del login (lo setea
 * el proxy y lo reusa `SessionExpired`), así que fija los vectores
 * conocidos de los parsers de URL de los browsers.
 */

const FALLBACK = "/dashboard";

describe("safeInternalPath", () => {
  it("acepta rutas internas y conserva query + hash", () => {
    expect(safeInternalPath("/dashboard", FALLBACK)).toBe("/dashboard");
    expect(safeInternalPath("/redeem", FALLBACK)).toBe("/redeem");
    expect(safeInternalPath("/dashboard/boxes/abc?x=1#top", FALLBACK)).toBe(
      "/dashboard/boxes/abc?x=1#top",
    );
  });

  it("normaliza dot-segments", () => {
    expect(safeInternalPath("/dashboard/boxes/../", FALLBACK)).toBe(
      "/dashboard/",
    );
  });

  it("valores ausentes o que no son rutas → fallback", () => {
    for (const raw of [
      null,
      undefined,
      "",
      "dashboard",
      "javascript:alert(1)",
    ]) {
      expect(safeInternalPath(raw, FALLBACK)).toBe(FALLBACK);
    }
  });

  it("rechaza URLs absolutas y protocol-relative", () => {
    for (const raw of [
      "https://evil.com",
      "//evil.com",
      "//evil.com/dashboard",
      "///evil.com",
    ]) {
      expect(safeInternalPath(raw, FALLBACK)).toBe(FALLBACK);
    }
  });

  it("rechaza backslashes y controles ASCII que el browser reinterpreta", () => {
    for (const raw of [
      "/\\evil.com",
      "/\\/evil.com",
      "/\t/evil.com",
      "/\n/evil.com",
      "/\r/evil.com",
      "/ /evil.com",
      "/\u007f/evil.com",
    ]) {
      expect(safeInternalPath(raw, FALLBACK)).toBe(FALLBACK);
    }
  });

  it("rechaza lo que tras normalizar queda protocol-relative", () => {
    expect(safeInternalPath("/.//evil.com", FALLBACK)).toBe(FALLBACK);
  });

  it("deja pasar slashes percent-encoded (siguen siendo una ruta interna)", () => {
    expect(safeInternalPath("/%2F%2Fevil.com", FALLBACK)).toBe(
      "/%2F%2Fevil.com",
    );
  });
});

describe("normalizeRecoveryPhraseInput", () => {
  it("recorta extremos y pasa a minúsculas sin tocar separadores internos", () => {
    expect(normalizeRecoveryPhraseInput("  Hola-MUNDO  casa \n")).toBe(
      "hola-mundo  casa",
    );
  });
});

describe("zodFieldErrors", () => {
  it("toma el primer mensaje por campo e ignora issues sin campo", () => {
    const schema = z
      .object({
        email: z.string().min(3, "corto").email("formato"),
        name: z.string().min(1, "obligatorio"),
      })
      .refine(() => false, { message: "a nivel objeto" });

    const parsed = schema.safeParse({ email: "a", name: "" });
    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }
    expect(zodFieldErrors(parsed.error)).toEqual({
      email: "corto",
      name: "obligatorio",
    });
  });
});

describe("actionFieldErrors", () => {
  it("toma el primer mensaje de cada campo y omite los vacíos", () => {
    expect(
      actionFieldErrors({
        email: ["uno", "dos"],
        name: [],
        password: ["tres"],
      }),
    ).toEqual({ email: "uno", password: "tres" });
  });
});
