/**
 * Avatares de usuario con DiceBear (https://www.dicebear.com).
 *
 * No hay servidor de archivos para subir fotos, así que cada usuario arma su
 * avatar a partir de TEXTO: un estilo (de una lista cerrada) + un `seed`. El
 * mismo estilo + seed produce siempre el mismo SVG (PRNG determinista), por
 * lo que en la DB solo se guardan esos dos strings.
 *
 * Decisiones:
 * - Se genera LOCAL con `@dicebear/core` + `@dicebear/styles`, no con la API
 *   HTTP de dicebear.com: sin requests a terceros (el seed es texto del
 *   usuario y no debe filtrarse), sin tocar la CSP (`img-src` ya admite
 *   `data:`) y sin depender de un servicio externo.
 * - Solo estilos CC0 (dominio público): no exigen atribución en la UI.
 * - Se usa `@dicebear/core/lite` (sin validadores de schema, ~la mitad de
 *   peso): las definiciones de estilo son las del paquete, no input externo.
 * - Módulo puro y cliente-safe: lo importan tanto el header (server) como el
 *   editor (client). No importar nada de `@/server`.
 */
import { Avatar, Style } from "@dicebear/core/lite";
import glass from "@dicebear/styles/glass.json";
import identicon from "@dicebear/styles/identicon.json";
import initials from "@dicebear/styles/initials.json";
import lorelei from "@dicebear/styles/lorelei.json";
import pixelArt from "@dicebear/styles/pixel-art.json";
import rings from "@dicebear/styles/rings.json";
import shapes from "@dicebear/styles/shapes.json";
import thumbs from "@dicebear/styles/thumbs.json";

/** Estilos disponibles (id estable guardado en la DB + etiqueta de UI). */
export const AVATAR_STYLES = [
  { id: "thumbs", label: "Manitos" },
  { id: "lorelei", label: "Retrato" },
  { id: "pixel-art", label: "Pixel art" },
  { id: "initials", label: "Iniciales" },
  { id: "identicon", label: "Identicon" },
  { id: "shapes", label: "Formas" },
  { id: "rings", label: "Anillos" },
  { id: "glass", label: "Vidrio" },
] as const;

export type AvatarStyleId = (typeof AVATAR_STYLES)[number]["id"];

/** Estilo que se usa mientras el usuario no eligió uno. */
export const DEFAULT_AVATAR_STYLE: AvatarStyleId = "thumbs";

/** Largo máximo del texto semilla. */
export const AVATAR_SEED_MAX_LENGTH = 60;

export const AVATAR_STYLE_MESSAGE = "Elegí uno de los estilos disponibles.";
export const AVATAR_SEED_MESSAGE = `El texto debe tener entre 1 y ${AVATAR_SEED_MAX_LENGTH} caracteres.`;

// Las definiciones se parsean una sola vez por proceso (Style es inmutable).
const STYLES: Record<AvatarStyleId, Style> = {
  thumbs: new Style(thumbs),
  lorelei: new Style(lorelei),
  "pixel-art": new Style(pixelArt),
  initials: new Style(initials),
  identicon: new Style(identicon),
  shapes: new Style(shapes),
  rings: new Style(rings),
  glass: new Style(glass),
};

export function isAvatarStyleId(value: unknown): value is AvatarStyleId {
  return (
    typeof value === "string" &&
    AVATAR_STYLES.some((style) => style.id === value)
  );
}

/**
 * Normaliza el texto semilla: recorta extremos y exige 1..60 caracteres
 * (contados como code points, así un emoji cuenta 1). Devuelve `null` si no
 * es un string o queda fuera de rango.
 */
export function normalizeAvatarSeed(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const seed = raw.trim();
  const length = Array.from(seed).length;
  if (length === 0 || length > AVATAR_SEED_MAX_LENGTH) {
    return null;
  }
  return seed;
}

/**
 * Avatar efectivo de un usuario: lo que eligió o, si no eligió nada, el
 * estilo por defecto con su nombre como seed (cada usuario tiene así un
 * avatar propio y estable desde el registro, sin migrar datos).
 */
export function resolveAvatar(user: {
  name: string;
  avatarStyle: string | null;
  avatarSeed: string | null;
}): { style: AvatarStyleId; seed: string } {
  if (isAvatarStyleId(user.avatarStyle) && user.avatarSeed !== null) {
    const seed = normalizeAvatarSeed(user.avatarSeed);
    if (seed !== null) {
      return { style: user.avatarStyle, seed };
    }
  }
  return { style: DEFAULT_AVATAR_STYLE, seed: user.name };
}

/**
 * Data URI (`data:image/svg+xml;…`) del avatar, listo para un `<img src>`.
 * Un `<img>` no ejecuta scripts del SVG, así que es seguro aunque el seed
 * sea texto arbitrario (además el seed solo alimenta el PRNG: no se inserta
 * en el SVG, salvo el estilo `initials`, que lo escapa).
 */
export function avatarDataUri(
  style: AvatarStyleId,
  seed: string,
  size = 64,
): string {
  return new Avatar(STYLES[style], { seed, size }).toDataUri();
}
