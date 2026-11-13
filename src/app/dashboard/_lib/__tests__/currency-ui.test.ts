import { describe, expect, it } from "vitest";
import {
  formatMinorUnitsDisplay,
  groupThousands,
  THOUSANDS_SEPARATOR,
} from "../currency-ui";

/**
 * Tests del formateo de display de montos: agrupación en miles con U+202F,
 * `.` como decimal y signo negativo. Sin React ni Next.
 */

const S = THOUSANDS_SEPARATOR;

describe("THOUSANDS_SEPARATOR", () => {
  it("es el espacio fino sin quiebre U+202F", () => {
    expect(S).toBe(" ");
    expect(S).toHaveLength(1);
  });
});

describe("groupThousands", () => {
  it("no toca montos de hasta 3 dígitos enteros", () => {
    expect(groupThousands("0")).toBe("0");
    expect(groupThousands("0.00")).toBe("0.00");
    expect(groupThousands("5.50")).toBe("5.50");
    expect(groupThousands("999")).toBe("999");
    expect(groupThousands("999.99")).toBe("999.99");
  });

  it("agrupa de a tres desde la derecha", () => {
    expect(groupThousands("1000")).toBe(`1${S}000`);
    expect(groupThousands("12345")).toBe(`12${S}345`);
    expect(groupThousands("123456")).toBe(`123${S}456`);
    expect(groupThousands("1234567")).toBe(`1${S}234${S}567`);
    expect(groupThousands("1000000000")).toBe(`1${S}000${S}000${S}000`);
  });

  it("conserva el punto decimal y no agrupa la parte decimal", () => {
    expect(groupThousands("20000.00")).toBe(`20${S}000.00`);
    expect(groupThousands("1234.5678")).toBe(`1${S}234.5678`);
    expect(groupThousands("0.12345")).toBe("0.12345");
  });

  it("maneja negativos", () => {
    expect(groupThousands("-1234.50")).toBe(`-1${S}234.50`);
    expect(groupThousands("-999.99")).toBe("-999.99");
    expect(groupThousands("-1000000")).toBe(`-1${S}000${S}000`);
  });

  it("usa solo U+202F como separador (nunca coma ni espacio común)", () => {
    const grouped = groupThousands("-1234567.89");
    expect(grouped).not.toContain(",");
    expect(grouped).not.toContain(" ");
    expect(grouped.split(S)).toHaveLength(3);
  });

  it("devuelve tal cual lo que no tiene forma de monto (sin lanzar)", () => {
    expect(groupThousands("")).toBe("");
    expect(groupThousands("abc")).toBe("abc");
    expect(groupThousands("1,234.50")).toBe("1,234.50");
    expect(groupThousands("+1234.50")).toBe("+1234.50");
    expect(groupThousands("12.")).toBe("12.");
    expect(groupThousands(".50")).toBe(".50");
  });

  it("es determinista: misma entrada, mismo resultado", () => {
    expect(groupThousands("1234567.89")).toBe(groupThousands("1234567.89"));
  });
});

describe("formatMinorUnitsDisplay", () => {
  it("formatea con decimales según el exponente y agrupa los miles", () => {
    expect(formatMinorUnitsDisplay(2000000, 2)).toBe(`20${S}000.00`);
    expect(formatMinorUnitsDisplay(123456789, 2)).toBe(`1${S}234${S}567.89`);
    expect(formatMinorUnitsDisplay(5, 2)).toBe("0.05");
    expect(formatMinorUnitsDisplay(0, 2)).toBe("0.00");
  });

  it("monedas sin decimales (exponente 0) no llevan punto", () => {
    expect(formatMinorUnitsDisplay(1500000, 0)).toBe(`1${S}500${S}000`);
    expect(formatMinorUnitsDisplay(999, 0)).toBe("999");
  });

  it("acepta balances negativos (descubierto) con signo y agrupación", () => {
    expect(formatMinorUnitsDisplay(-123450, 2)).toBe(`-1${S}234.50`);
    expect(formatMinorUnitsDisplay(-50, 2)).toBe("-0.50");
  });

  it("lanza con unidades menores no enteras o exponente inválido", () => {
    expect(() => formatMinorUnitsDisplay(1.5, 2)).toThrow();
    expect(() => formatMinorUnitsDisplay(100, -1)).toThrow();
  });
});
