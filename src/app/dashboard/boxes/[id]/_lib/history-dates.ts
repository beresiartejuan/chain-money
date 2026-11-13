/**
 * Fechas del historial (T074), puras y deterministas: sin `Intl` ni
 * `toLocaleString` (dependen del ICU del runtime) y con los nombres de mes
 * armados a mano, así el server y la hidratación producen el mismo texto.
 *
 * Cada función recibe `local`: `false` usa los getters UTC (server y primer
 * render del cliente, donde la zona del navegador no se conoce) y `true` los
 * locales (después de hidratar). El componente decide cuál según
 * `useSyncExternalStore`; acá no hay estado ni efectos.
 */

/** Campos de calendario de un instante, en UTC o en la zona local. */
export type DateParts = {
  year: number;
  /** 1–12. */
  month: number;
  /** 1–31. */
  day: number;
  hours: number;
  minutes: number;
};

/** Meses abreviados en español (índice 0 = enero). */
const MONTHS = [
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
] as const;

/** Descompone un timestamp (ms epoch) en UTC (`local: false`) o zona local. */
export function dateParts(timestamp: number, local: boolean): DateParts {
  const date = new Date(timestamp);
  if (local) {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hours: date.getHours(),
      minutes: date.getMinutes(),
    };
  }
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hours: date.getUTCHours(),
    minutes: date.getUTCMinutes(),
  };
}

/** Clave numérica del día (aaaammdd): sirve para agrupar y comparar. */
export function dayKey(parts: DateParts): number {
  return parts.year * 10000 + parts.month * 100 + parts.day;
}

/**
 * Clave del día anterior en el calendario. Aritmética sobre la fecha
 * abstracta (año/mes/día) vía `Date.UTC`, no restando 24 h a un instante:
 * así los cambios de horario de verano (días de 23/25 h) no la rompen y no
 * depende de la zona.
 */
function previousDayKey(parts: DateParts): number {
  const previous = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day - 1),
  );
  return (
    previous.getUTCFullYear() * 10000 +
    (previous.getUTCMonth() + 1) * 100 +
    previous.getUTCDate()
  );
}

/**
 * Título de un grupo de día: "Hoy", "Ayer" o "5 oct 2026".
 *
 * `today` es el día actual en la misma zona que `parts`; con `null` (render
 * de server / primer render del cliente) nunca hay relativos: "hoy" depende
 * del reloj de quien renderiza y haría diferir el HTML del server y de la
 * hidratación.
 */
export function formatDayHeading(
  parts: DateParts,
  today: DateParts | null,
): string {
  if (today !== null) {
    const key = dayKey(parts);
    if (key === dayKey(today)) {
      return "Hoy";
    }
    if (key === previousDayKey(today)) {
      return "Ayer";
    }
  }
  return `${parts.day} ${MONTHS[parts.month - 1]} ${parts.year}`;
}

/** Hora `HH:MM` (2 dígitos); en UTC lleva el sufijo " UTC" para no engañar. */
export function formatTime(parts: DateParts, local: boolean): string {
  const hours = String(parts.hours).padStart(2, "0");
  const minutes = String(parts.minutes).padStart(2, "0");
  return local ? `${hours}:${minutes}` : `${hours}:${minutes} UTC`;
}

/** Fecha y hora completas ("5 oct 2026, 17:28"), para el tooltip de la hora. */
export function formatDateTime(parts: DateParts, local: boolean): string {
  return `${formatDayHeading(parts, null)}, ${formatTime(parts, local)}`;
}
