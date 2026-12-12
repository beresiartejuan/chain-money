/**
 * Dinero como enteros en unidades menores (ej. cents).
 * Cero floats en el dominio del dinero.
 */

const DECIMAL_PATTERN = /^\d+(\.\d+)?$/;

/**
 * Saldo máximo de una alcancía, en unidades menores.
 *
 * Es `Number.MAX_SAFE_INTEGER` (2^53 - 1): el balance se calcula con un
 * `SUM` en SQL y se lee como `number` en JS, así que por encima de ese valor
 * la aritmética pierde precisión en silencio. Un depósito que dejaría el
 * saldo por encima de este tope se rechaza con `BalanceLimitExceededError`
 * (`balance_limit`) dentro de la transacción de DB, así que ningún saldo
 * persistido puede superarlo vía `createTransaction`.
 *
 * Es un tope técnico de precisión, no de producto: el monto máximo de un
 * movimiento individual ya es `MAX_SAFE_INTEGER` (ver
 * `parseAmountToMinorUnits`). Bajarlo requiere solo cambiar esta constante.
 */
export const MAX_BOX_BALANCE = Number.MAX_SAFE_INTEGER;

/**
 * Convierte un monto decimal (ej. "12.34") a unidades menores (1234).
 *
 * Reglas:
 * - Solo strings decimales positivas (sin signo).
 * - Rechaza cero, NaN, strings no numéricas.
 * - Rechaza más decimales que `exponent`.
 * - "12" sin decimales también es válido (se rellena con ceros).
 */
export function parseAmountToMinorUnits(
  input: string,
  exponent: number,
): number {
  if (!Number.isInteger(exponent) || exponent < 0) {
    throw new Error(
      `Exponent must be a non-negative integer, got: ${exponent}`,
    );
  }
  if (!DECIMAL_PATTERN.test(input)) {
    throw new Error(`Invalid amount format: ${JSON.stringify(input)}`);
  }

  const [intPart, decPart = ""] = input.split(".");

  if (decPart.length > exponent) {
    throw new Error(
      `Amount ${input} has more than ${exponent} decimal(s) for exponent ${exponent}`,
    );
  }

  const intDigits = intPart.replace(/^0+(?=\d)/, "");
  const paddedDecimals = decPart.padEnd(exponent, "0");
  const raw = BigInt(`${intDigits}${paddedDecimals}`);

  if (raw === BigInt(0)) {
    throw new Error(`Amount must be greater than zero, got: ${input}`);
  }
  if (raw > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`Amount ${input} exceeds the safe integer range`);
  }

  return Number(raw);
}

/**
 * Convierte unidades menores (1234) a string decimal (12.34).
 */
export function formatFromMinorUnits(minor: number, exponent: number): string {
  if (!Number.isInteger(minor) || minor < 0) {
    throw new Error(
      `Minor units must be a non-negative integer, got: ${minor}`,
    );
  }
  if (!Number.isInteger(exponent) || exponent < 0) {
    throw new Error(
      `Exponent must be a non-negative integer, got: ${exponent}`,
    );
  }

  if (exponent === 0) {
    return String(minor);
  }

  const s = String(minor).padStart(exponent + 1, "0");
  const cut = s.length - exponent;
  return `${s.slice(0, cut)}.${s.slice(cut)}`;
}

/**
 * Como `formatFromMinorUnits`, pero acepta enteros negativos: los antepone
 * con `-` (ej. -1234 → "-12.34"). Para renderizar balances, que pueden ser
 * negativos si el producto habilita el descubierto
 * (`ALLOW_NEGATIVE_BALANCE`) y no deben romper la página. Los montos de una
 * transacción siguen siendo no negativos: ahí se usa `formatFromMinorUnits`.
 *
 * @throws Error si `minor` no es un entero o `exponent` es inválido.
 */
export function formatSignedMinorUnits(
  minor: number,
  exponent: number,
): string {
  if (!Number.isInteger(minor)) {
    throw new Error(`Minor units must be an integer, got: ${minor}`);
  }
  if (minor < 0) {
    return `-${formatFromMinorUnits(Math.abs(minor), exponent)}`;
  }
  return formatFromMinorUnits(minor, exponent);
}
