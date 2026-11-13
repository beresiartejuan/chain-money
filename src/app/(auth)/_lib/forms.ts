import type { z } from "zod";

/**
 * Helpers puros compartidos por los formularios de auth: mapeo de errores a
 * mensajes por campo y validación del destino del query param `next`. Sin
 * dependencias de React/Next para poder testearlos directo.
 */

/**
 * Primer mensaje de error por campo a partir de un error de Zod. Los issues
 * sin campo (path vacío, p. ej. refines a nivel objeto) se ignoran: los
 * formularios solo muestran errores por campo.
 */
export function zodFieldErrors(error: z.ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "");
    if (field === "" || field in fieldErrors) {
      continue;
    }
    fieldErrors[field] = issue.message;
  }
  return fieldErrors;
}

/**
 * Igual que `zodFieldErrors` pero a partir del `fieldErrors` que devuelven
 * las actions (`Record<string, string[]>`): toma el primer mensaje de cada
 * campo, que es el que muestra la UI.
 */
export function actionFieldErrors(
  fieldErrors: Record<string, string[]>,
): Record<string, string> {
  const single: Record<string, string> = {};
  for (const [field, messages] of Object.entries(fieldErrors)) {
    const first = messages[0];
    if (first !== undefined) {
      single[field] = first;
    }
  }
  return single;
}

/**
 * Normaliza la frase de recuperación tipeada en el form: `trim` + minúsculas.
 * Los teclados móviles capitalizan la primera palabra de un campo de texto y
 * `recoverSchema` exige solo minúsculas, aunque el server (`parseRecoveryPhrase`)
 * ya es case-insensitive. Separadores y espacios internos no se tocan: el
 * schema los acepta tal cual (espacios o guiones).
 */
export function normalizeRecoveryPhraseInput(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Origen ficticio contra el que se resuelve `next` para detectar saltos de origen. */
const INTERNAL_BASE = "http://internal.invalid";

/**
 * ¿Hay algún carácter que el parser de URLs de los browsers trata de forma
 * especial? `\` se interpreta como `/` en URLs http(s) (`/\evil.com` →
 * `https://evil.com/`) y tab/CR/LF se descartan antes de parsear
 * (`/\t/evil.com` → `//evil.com`). Se rechaza todo backslash y todo
 * control/espacio ASCII (≤ 0x20 y 0x7f): ninguno aparece en una ruta interna
 * legítima, que llegaría percent-encoded.
 */
function hasUnsafeUrlChars(raw: string): boolean {
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f || raw[i] === "\\") {
      return true;
    }
  }
  return false;
}

/**
 * Validación del destino del query param `next` del login (T038; el middleware
 * lo setea en T040). Solo se aceptan rutas internas; cualquier otro valor cae
 * en `fallback`, para no convertir el parámetro en un open redirect.
 *
 * Defensa en capas:
 * 1. Debe empezar con `/` y no con `//` (protocol-relative).
 * 2. Sin backslashes ni controles/espacios ASCII (ver `hasUnsafeUrlChars`).
 * 3. Se resuelve con `new URL` contra un origen ficticio y el resultado debe
 *    conservarlo: lo que el parser mande a otro origen se rechaza.
 * 4. Se devuelve el `pathname + search + hash` normalizado, no el raw. Como la
 *    normalización colapsa dot-segments, se re-chequea que no quede en `//…`
 *    (`/.//evil.com` normaliza a `//evil.com`).
 */
export function safeInternalPath(
  raw: string | null | undefined,
  fallback: string,
): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//")) {
    return fallback;
  }
  if (hasUnsafeUrlChars(raw)) {
    return fallback;
  }

  let url: URL;
  try {
    url = new URL(raw, INTERNAL_BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== new URL(INTERNAL_BASE).origin) {
    return fallback;
  }

  const normalized = `${url.pathname}${url.search}${url.hash}`;
  if (!normalized.startsWith("/") || normalized.startsWith("//")) {
    return fallback;
  }
  return normalized;
}
