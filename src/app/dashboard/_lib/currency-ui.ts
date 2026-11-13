import { CURRENCY_EXPONENTS, type CurrencyCode } from "@/lib/currency";
import { formatSignedMinorUnits } from "@/lib/money";

/**
 * Nombres legibles (español rioplatense) para el catálogo cerrado de
 * monedas. Solo se usan en UI: el dominio sigue comparando códigos ISO
 * (`CURRENCY_EXPONENTS`). Un código del catálogo sin nombre acá cae en el
 * código mismo, de modo que agregar una moneda al catálogo nunca rompe el
 * select (muestra el código hasta que se le pone nombre).
 */
const CURRENCY_LABELS: Partial<Record<CurrencyCode, string>> = {
  USD: "Dólar estadounidense",
  EUR: "Euro",
  GBP: "Libra esterlina",
  CHF: "Franco suizo",
  CAD: "Dólar canadiense",
  AUD: "Dólar australiano",
  ARS: "Peso argentino",
  BRL: "Real brasileño",
  MXN: "Peso mexicano",
  UYU: "Peso uruguayo",
  PEN: "Sol peruano",
  BOB: "Boliviano",
  VES: "Bolívar venezolano",
  CLP: "Peso chileno",
  JPY: "Yen japonés",
  KRW: "Won surcoreano",
  COP: "Peso colombiano",
  PYG: "Guaraní paraguayo",
};

/** Opciones del select de moneda: códigos soportados con nombre legible. */
export function currencyOptions(): Array<{ value: string; label: string }> {
  return (Object.keys(CURRENCY_EXPONENTS) as CurrencyCode[]).map((code) => ({
    value: code,
    label: CURRENCY_LABELS[code] ?? code,
  }));
}

/**
 * Separador de miles de los montos en pantalla: ESPACIO FINO SIN QUIEBRE
 * (U+202F, el que prescribe el SI). Al ser "no-break" un monto nunca se
 * parte en dos líneas por un separador, y al ser fino no ensancha la columna
 * de balances. El decimal sigue siendo `.` porque el input de monto espera
 * ese formato (un usuario que copia un balance al input no debe tropezar).
 */
export const THOUSANDS_SEPARATOR = "\u202F";

/** `[-]dígitos[.dígitos]`: lo que producen `formatFromMinorUnits`/`formatSignedMinorUnits`. */
const DISPLAY_AMOUNT_PATTERN = /^(-?)(\d+)(\.\d+)?$/;

/**
 * Agrupa de a tres la parte entera de un monto decimal ya formateado (ej.
 * "20000.00" → "20 000.00", "-1234.50" → "-1 234.50", con U+202F entre los
 * grupos). Es solo presentación: puro y determinista (sin `Intl` ni
 * `toLocaleString`, que dependen del ICU del runtime), así que el server y
 * la hidratación producen exactamente el mismo texto.
 *
 * No valida ni lanza: una cadena que no tenga la forma `[-]dígitos[.dígitos]`
 * se devuelve tal cual, para que un valor inesperado nunca rompa la pantalla.
 */
export function groupThousands(amount: string): string {
  const match = DISPLAY_AMOUNT_PATTERN.exec(amount);
  if (match === null) {
    return amount;
  }
  const [, sign, integer, fraction = ""] = match;
  const grouped = integer.replace(/\B(?=(\d{3})+$)/g, THOUSANDS_SEPARATOR);
  return `${sign}${grouped}${fraction}`;
}

/**
 * Monto en unidades menores listo para mostrar: con signo (`-` si es
 * negativo, ver `formatSignedMinorUnits`) y con la parte entera agrupada en
 * miles (ej. 2000000 con exponente 2 → "20 000.00"). Es la versión de
 * display de `formatSignedMinorUnits`; esa sigue siendo la de los valores
 * crudos.
 *
 * @throws Error si `minor` no es un entero o `exponent` es inválido.
 */
export function formatMinorUnitsDisplay(
  minor: number,
  exponent: number,
): string {
  return groupThousands(formatSignedMinorUnits(minor, exponent));
}
