import { describe, expect, it } from "vitest";
import {
  dateParts,
  dayKey,
  formatDateTime,
  formatDayHeading,
  formatTime,
} from "../history-dates";

/**
 * Tests de las fechas del historial: descomposición UTC/local, claves de
 * día, títulos "Hoy"/"Ayer"/"5 oct 2026" y hora `HH:MM`. Sin React ni Next.
 * El modo local depende de la zona del proceso, así que ahí solo se verifica
 * la coherencia con los getters locales de `Date`.
 */

/** 5 oct 2026, 17:28 UTC. */
const OCT_5 = Date.UTC(2026, 9, 5, 17, 28);

describe("dateParts", () => {
  it("descompone en UTC con mes 1-12", () => {
    expect(dateParts(OCT_5, false)).toEqual({
      year: 2026,
      month: 10,
      day: 5,
      hours: 17,
      minutes: 28,
    });
  });

  it("en UTC no depende de la zona del proceso (cruce de medianoche)", () => {
    expect(dateParts(Date.UTC(2026, 0, 1, 0, 0), false)).toEqual({
      year: 2026,
      month: 1,
      day: 1,
      hours: 0,
      minutes: 0,
    });
    expect(dateParts(Date.UTC(2025, 11, 31, 23, 59), false)).toMatchObject({
      year: 2025,
      month: 12,
      day: 31,
      hours: 23,
      minutes: 59,
    });
  });

  it("en modo local coincide con los getters locales de Date", () => {
    const date = new Date(OCT_5);
    expect(dateParts(OCT_5, true)).toEqual({
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hours: date.getHours(),
      minutes: date.getMinutes(),
    });
  });
});

describe("dayKey", () => {
  it("es aaaammdd y ordena cronológicamente", () => {
    expect(dayKey(dateParts(OCT_5, false))).toBe(20261005);
    expect(dayKey(dateParts(Date.UTC(2026, 11, 31), false))).toBeGreaterThan(
      dayKey(dateParts(Date.UTC(2026, 0, 1), false)),
    );
  });
});

describe("formatDayHeading", () => {
  const today = dateParts(OCT_5, false);

  it("sin `today` (server / primer render) nunca usa relativos", () => {
    expect(formatDayHeading(today, null)).toBe("5 oct 2026");
  });

  it('marca "Hoy" y "Ayer" respecto de `today`', () => {
    expect(formatDayHeading(today, today)).toBe("Hoy");
    expect(
      formatDayHeading(dateParts(Date.UTC(2026, 9, 4), false), today),
    ).toBe("Ayer");
  });

  it("antes de ayer y los días futuros llevan fecha", () => {
    expect(
      formatDayHeading(dateParts(Date.UTC(2026, 9, 3), false), today),
    ).toBe("3 oct 2026");
    expect(
      formatDayHeading(dateParts(Date.UTC(2026, 9, 6), false), today),
    ).toBe("6 oct 2026");
  });

  it('"Ayer" cruza fin de mes y de año', () => {
    const firstOfMonth = dateParts(Date.UTC(2026, 10, 1), false);
    expect(
      formatDayHeading(dateParts(Date.UTC(2026, 9, 31), false), firstOfMonth),
    ).toBe("Ayer");
    const newYear = dateParts(Date.UTC(2027, 0, 1), false);
    expect(
      formatDayHeading(dateParts(Date.UTC(2026, 11, 31), false), newYear),
    ).toBe("Ayer");
    // 1 de marzo: ayer es 28 feb (2027 no es bisiesto) y 29 feb en 2028.
    expect(
      formatDayHeading(
        dateParts(Date.UTC(2027, 1, 28), false),
        dateParts(Date.UTC(2027, 2, 1), false),
      ),
    ).toBe("Ayer");
    expect(
      formatDayHeading(
        dateParts(Date.UTC(2028, 1, 29), false),
        dateParts(Date.UTC(2028, 2, 1), false),
      ),
    ).toBe("Ayer");
  });

  it("arma los 12 meses abreviados a mano, día sin cero a la izquierda", () => {
    const names = [
      "ene",
      "feb",
      "mar",
      "abr",
      "may",
      "jun",
      "jul",
      "ago",
      "sep",
      "oct",
      "nov",
      "dic",
    ];
    names.forEach((name, index) => {
      expect(
        formatDayHeading(dateParts(Date.UTC(2026, index, 9), false), null),
      ).toBe(`9 ${name} 2026`);
    });
  });
});

describe("formatTime", () => {
  it("rellena con ceros y sufija UTC solo en modo UTC", () => {
    const parts = dateParts(Date.UTC(2026, 9, 5, 7, 5), false);
    expect(formatTime(parts, false)).toBe("07:05 UTC");
    expect(formatTime(parts, true)).toBe("07:05");
  });

  it("medianoche es 00:00", () => {
    expect(formatTime(dateParts(Date.UTC(2026, 9, 5), false), false)).toBe(
      "00:00 UTC",
    );
  });
});

describe("formatDateTime", () => {
  it("combina fecha completa y hora", () => {
    const parts = dateParts(OCT_5, false);
    expect(formatDateTime(parts, false)).toBe("5 oct 2026, 17:28 UTC");
    expect(formatDateTime(parts, true)).toBe("5 oct 2026, 17:28");
  });
});
