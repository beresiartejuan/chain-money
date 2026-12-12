import { rateLimitMessage, UNEXPECTED_AUTH_ERROR } from "./auth-messages";

/**
 * Mensajes en español para los fallos de `revealRecoveryPhrase`. Función
 * pura (sin React) para testarla directo. Códigos desconocidos caen en el
 * mensaje genérico.
 */
export function revealErrorMessage(error: {
  code: string;
  retryAfterMs?: number;
}): string {
  switch (error.code) {
    case "unauthorized":
      return "Tu sesión venció. Iniciá sesión de nuevo para ver tu frase.";
    case "rate_limited":
      return typeof error.retryAfterMs === "number"
        ? `Pediste ver la frase demasiadas veces. ${rateLimitMessage(error.retryAfterMs)}`
        : "Pediste ver la frase demasiadas veces. Probá más tarde.";
    case "no_recovery_phrase":
      return "Esta cuenta no tiene una frase de recuperación guardada.";
    case "recovery_phrase_unreadable":
      return "No pudimos leer tu frase guardada. Contactá al administrador.";
    default:
      return UNEXPECTED_AUTH_ERROR;
  }
}
