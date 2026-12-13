import { describe, expect, it } from "vitest";
import {
  AVATAR_SEED_MAX_LENGTH,
  AVATAR_STYLES,
  avatarDataUri,
  DEFAULT_AVATAR_STYLE,
  isAvatarStyleId,
  normalizeAvatarSeed,
  resolveAvatar,
} from "@/lib/avatar";

function decode(uri: string): string {
  return decodeURIComponent(uri.slice(uri.indexOf(",") + 1));
}

describe("avatarDataUri", () => {
  it.each(AVATAR_STYLES.map((s) => s.id))("genera un SVG para %s", (style) => {
    const uri = avatarDataUri(style, "Sofía Ruiz");
    expect(uri.startsWith("data:image/svg+xml")).toBe(true);
    expect(decode(uri)).toContain("<svg");
  });

  it("es determinista: mismo estilo + seed, mismo SVG", () => {
    expect(avatarDataUri("lorelei", "gato")).toBe(
      avatarDataUri("lorelei", "gato"),
    );
  });

  it("seeds distintos dan avatares distintos", () => {
    expect(avatarDataUri("thumbs", "gato")).not.toBe(
      avatarDataUri("thumbs", "perro"),
    );
  });

  it("el seed no se inyecta como markup (initials escapa el texto)", () => {
    const svg = decode(avatarDataUri("initials", `<script>alert(1)</script>`));
    expect(svg).not.toContain("<script");
  });
});

describe("normalizeAvatarSeed", () => {
  it("recorta extremos y conserva el interior", () => {
    expect(normalizeAvatarSeed("  mi gato  ")).toBe("mi gato");
  });

  it("rechaza vacío, solo espacios y no-strings", () => {
    for (const raw of ["", "   ", null, undefined, 42, {}]) {
      expect(normalizeAvatarSeed(raw)).toBeNull();
    }
  });

  it("acepta el máximo y rechaza uno más (code points, no UTF-16)", () => {
    expect(
      normalizeAvatarSeed("a".repeat(AVATAR_SEED_MAX_LENGTH)),
    ).not.toBeNull();
    expect(
      normalizeAvatarSeed("a".repeat(AVATAR_SEED_MAX_LENGTH + 1)),
    ).toBeNull();
    // 60 emojis = 120 unidades UTF-16 pero 60 caracteres: válido.
    expect(
      normalizeAvatarSeed("😀".repeat(AVATAR_SEED_MAX_LENGTH)),
    ).not.toBeNull();
  });
});

describe("isAvatarStyleId", () => {
  it("solo acepta ids de la lista cerrada", () => {
    expect(isAvatarStyleId("lorelei")).toBe(true);
    expect(isAvatarStyleId("adventurer")).toBe(false);
    expect(isAvatarStyleId("../etc/passwd")).toBe(false);
    expect(isAvatarStyleId(null)).toBe(false);
  });
});

describe("resolveAvatar", () => {
  it("usa lo elegido cuando es válido", () => {
    expect(
      resolveAvatar({ name: "Ana", avatarStyle: "rings", avatarSeed: "luna" }),
    ).toEqual({ style: "rings", seed: "luna" });
  });

  it("sin elección: estilo por defecto con el nombre como seed", () => {
    expect(
      resolveAvatar({ name: "Ana", avatarStyle: null, avatarSeed: null }),
    ).toEqual({ style: DEFAULT_AVATAR_STYLE, seed: "Ana" });
  });

  it("datos corruptos en la DB caen al avatar por defecto", () => {
    expect(
      resolveAvatar({ name: "Ana", avatarStyle: "nope", avatarSeed: "x" }),
    ).toEqual({ style: DEFAULT_AVATAR_STYLE, seed: "Ana" });
    expect(
      resolveAvatar({ name: "Ana", avatarStyle: "rings", avatarSeed: "   " }),
    ).toEqual({ style: DEFAULT_AVATAR_STYLE, seed: "Ana" });
  });
});
