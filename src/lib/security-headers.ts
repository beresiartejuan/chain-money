/**
 * Headers de seguridad para todas las respuestas de la app.
 *
 * Función pura (sin I/O ni `next/*`): `next.config.ts` la llama dentro de
 * `headers()` y los tests la verifican directamente. Ver la sección
 * "Headers de seguridad" de `docs/ARCHITECTURE.md`.
 *
 * CSP estática a propósito: con nonces, Next exige render dinámico en todas
 * las páginas (pierde el prerender y el caché). Mientras la app sea estática,
 * `'unsafe-inline'` en scripts es el precio de hidratación/RSC sin nonces.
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

/**
 * Directivas de la CSP. Mantener en una sola línea por directiva para que el
 * valor del header quede legible y los tests puedan buscar cada una.
 *
 * - `script-src 'unsafe-inline'`: Next inyecta scripts inline de hidratación
 *   y del payload RSC. Sin nonces (ver el comentario de arriba) no hay forma
 *   de permitir solo esos.
 * - `style-src 'unsafe-inline'`: estilos inline que generan Next y React
 *   (atributos `style`), y Tailwind v4 en algunos casos.
 * - `'unsafe-eval'`: solo en desarrollo; React la usa para reconstruir stacks
 *   de errores del server. No aparece en producción.
 */
function buildContentSecurityPolicy(isDevelopment: boolean): string {
  const scriptSrc = isDevelopment
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : "script-src 'self' 'unsafe-inline'";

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
 * Lista de headers para `headers()` de Next (`source: "/(.*)"`).
 *
 * HSTS solo en producción: en `next dev` (http://localhost) y en tests no tiene
 * sentido y un HSTS pegado en un navegador bloquea el http local por un año.
 */
export function buildSecurityHeaders(
  options: SecurityHeadersOptions,
): SecurityHeader[] {
  const isProduction = options.nodeEnv === "production";
  const isDevelopment = options.nodeEnv === "development";

  const headers: SecurityHeader[] = [
    {
      key: "Content-Security-Policy",
      value: buildContentSecurityPolicy(isDevelopment),
    },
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
