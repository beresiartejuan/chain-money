/**
 * Headers de seguridad para todas las respuestas de la app.
 *
 * Funciones puras (sin I/O ni `next/*`). Se reparten así:
 * - `buildSecurityHeaders` (sin CSP de páginas): lo aplica `next.config.ts`
 *   dentro de `headers()`.
 * - `buildContentSecurityPolicy(nonce)`: la CSP de páginas lleva un nonce por
 *   request, por eso la genera `src/proxy.ts` (guía de Next "Content Security
 *   Policy"). Ver la sección "Headers de seguridad" de `docs/ARCHITECTURE.md`.
 *
 * La CSP es defensa en profundidad: la primera línea contra XSS es el
 * escapado de React y no usar `dangerouslySetInnerHTML`.
 */

export interface SecurityHeader {
  readonly key: string;
  readonly value: string;
}

export interface SecurityHeadersOptions {
  /** Valor de `process.env.NODE_ENV` al evaluar la config. */
  readonly nodeEnv: string | undefined;
}

/** Max-age de HSTS: un año. Sin `preload` (no hay decisión de dominio). */
const HSTS_MAX_AGE_SECONDS = 31_536_000;

/** CSP de las rutas `/api/**` (JSON, sin HTML): no cargan nada. */
export const API_CONTENT_SECURITY_POLICY =
  "default-src 'none'; frame-ancestors 'none'";

export interface ContentSecurityPolicyOptions {
  /** Nonce por request (base64). Lo reutiliza Next para sus scripts inline. */
  readonly nonce: string;
  readonly isDevelopment: boolean;
}

/** Nonce nuevo e impredecible por request (base64 de un UUID aleatorio). */
export function generateNonce(): string {
  return btoa(crypto.randomUUID());
}

/**
 * CSP de páginas, con nonce.
 *
 * - `script-src 'nonce-…' 'strict-dynamic'`: Next aplica el nonce a sus
 *   scripts inline (hidratación, payload RSC) y a los bundles; `strict-dynamic`
 *   deja cargar los chunks que ellos importan. `'self'` queda solo como
 *   fallback de navegadores sin `strict-dynamic` (los modernos lo ignoran).
 *   Sin `'unsafe-inline'`.
 * - `style-src 'unsafe-inline'`: se mantiene a propósito. React/Next emiten
 *   atributos `style` inline (no admiten nonce) y Tailwind v4 / next/font
 *   también; el riesgo de inyección de CSS es bajo frente al de scripts.
 * - `'unsafe-eval'`: solo en desarrollo (React reconstruye stacks de error).
 */
export function buildContentSecurityPolicy(
  options: ContentSecurityPolicyOptions,
): string {
  const scriptSrc = `script-src 'self' 'nonce-${options.nonce}' 'strict-dynamic'${
    options.isDevelopment ? " 'unsafe-eval'" : ""
  }`;

  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/**
 * Lista de headers para `headers()` de Next (`source: "/(.*)"`). No incluye
 * la CSP de páginas (ver `buildContentSecurityPolicy`, aplicada en el proxy).
 *
 * HSTS solo en producción: en `next dev` (http://localhost) y en tests no tiene
 * sentido y un HSTS pegado en un navegador bloquea el http local por un año.
 */
export function buildSecurityHeaders(
  options: SecurityHeadersOptions,
): SecurityHeader[] {
  const isProduction = options.nodeEnv === "production";

  const headers: SecurityHeader[] = [
    // Compatibilidad con navegadores sin soporte de `frame-ancestors`.
    { key: "X-Frame-Options", value: "DENY" },
    {
      key: "Referrer-Policy",
      value: "strict-origin-when-cross-origin",
    },
    { key: "X-Content-Type-Options", value: "nosniff" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=()",
    },
  ];

  if (isProduction) {
    headers.push({
      key: "Strict-Transport-Security",
      value: `max-age=${HSTS_MAX_AGE_SECONDS}; includeSubDomains`,
    });
  }

  return headers;
}
