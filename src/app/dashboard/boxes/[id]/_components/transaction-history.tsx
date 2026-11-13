"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import {
  Card,
  CurrencyChip,
  SmallButton,
} from "@/app/dashboard/_components/ui";
import { formatMinorUnitsDisplay } from "@/app/dashboard/_lib/currency-ui";
import { currencyExponent } from "@/lib/currency";
import {
  type LoadTransactionHistoryActionError,
  loadTransactionHistoryAction,
} from "@/server/transactions/actions";
import type { HistoryTransaction } from "../_lib/history";
import {
  type DateParts,
  dateParts,
  dayKey,
  formatDateTime,
  formatDayHeading,
  formatTime,
} from "../_lib/history-dates";

/**
 * T074 — Historial de transacciones con metadata completa (autor, fecha),
 * de la más nueva a la más vieja y agrupado por día.
 *
 * La primera página (lo más reciente) la resuelve la page server; las
 * anteriores las pide este componente con `loadTransactionHistoryAction`
 * ("Cargar anteriores"), pasándole el `nextCursor` opaco que devolvió la
 * página previa, y las agrega al FINAL de la lista (cada página es más
 * vieja que la anterior, así que la continuidad es directa). La action
 * devuelve también los nombres de los autores de cada página.
 *
 * ## Decisiones
 *
 * - **Orden**: nuevo → viejo. Así un movimiento recién registrado aparece
 *   arriba tras el `router.refresh()` sin importar cuántos haya.
 * - **Agrupación por día**: filas consecutivas del mismo día cuelgan de un
 *   título ("Hoy", "Ayer" o "5 oct 2026"). Como la lista ya viene ordenada,
 *   alcanza con cortar cuando cambia el día.
 * - **Autor**: la page pasa `authorNames: { [userId]: nombre }` (una query
 *   de users sobre los ids únicos de la página) y cada página cargada
 *   suma los suyos al map; si igual falta alguno (p. ej. usuario
 *   eliminado) se muestra "Usuario".
 * - **Fecha y hora, sin mismatch de hidratación**: el server no conoce la
 *   zona del navegador. Server y primer render del cliente usan UTC (con
 *   sufijo " UTC" y sin "Hoy"/"Ayer", que dependen del reloj de quien
 *   renderiza); apenas hidrata, `useSyncExternalStore` (snapshot de server
 *   `false`, de cliente `true`) pasa a hora local y a títulos relativos. No
 *   hace falta Effect ni `suppressHydrationWarning`. Las fechas se arman a
 *   mano (`_lib/history-dates.ts`), sin `Intl` ni `toLocaleString`.
 * - **Reset**: fila resaltada (fondo ámbar + borde), chip ↺ y badge
 *   "Reset"; deposit ▲ en el acento y withdraw ▼ en rojo.
 * - **Sincronía con refresh**: `useState(initial)` solo mira el primer
 *   render, así que tras un `router.refresh()` (nueva transacción o reset)
 *   el estado se re-alinea con la primera página que resuelve el server
 *   (patrón "ajustar estado durante el render" de React, sin Effect). Cada
 *   re-alineación avanza un `epoch`: una carga de "anteriores" que estaba
 *   en vuelo con el cursor viejo se descarta al volver, en vez de pegar
 *   una página que ya no encaja con la lista nueva (dejaría un hueco).
 */

/**
 * Store externo "vacío" de `useSyncExternalStore`: no hay nada a qué
 * suscribirse, el valor solo distingue server/hidratación (`false`) de
 * cliente ya hidratado (`true`).
 */
function subscribeNoop(): () => void {
  return () => undefined;
}

function getClientSnapshot(): boolean {
  return true;
}

function getServerSnapshot(): boolean {
  return false;
}

/** Mensaje genérico de fallo al cargar más (también para errores de red). */
const LOAD_MORE_ERROR =
  "No se pudieron cargar más transacciones. Intentá de nuevo.";

/** Texto para el usuario según el código tipado de la action. */
function loadMoreErrorMessage(
  error: LoadTransactionHistoryActionError,
): string {
  switch (error.code) {
    case "unauthorized":
      return "Tu sesión expiró. Recargá la página e iniciá sesión.";
    case "forbidden":
      return "No tenés permiso para ver el historial de esta alcancía.";
    case "not_found":
      return "Esta alcancía ya no está disponible. Recargá la página.";
    case "validation":
      return LOAD_MORE_ERROR;
  }
}

/** Estado de la lista: lo que se re-alinea con la page tras un refresh. */
type HistoryState = {
  /** Sube con cada re-alineación; invalida cargas en vuelo anteriores. */
  epoch: number;
  /** Transacciones cargadas, DESC (la más nueva primero). */
  items: HistoryTransaction[];
  /** Cursor para pedir las anteriores; `null` si no hay más. */
  nextCursor: string | null;
  /** Map { userId → nombre } acumulado de las páginas cargadas. */
  authorNames: Record<string, string>;
};

/** Presentación por tipo de movimiento: glifo, nombre y colores. */
function typeStyle(type: HistoryTransaction["type"]): {
  icon: string;
  /** Nombre del tipo, para lectores de pantalla y como título de reserva. */
  label: string;
  /** Colores del chip del ícono. */
  chipClassName: string;
  /** Color del monto. */
  amountClassName: string;
} {
  switch (type) {
    case "deposit":
      return {
        icon: "▲",
        label: "Depósito",
        chipClassName: "bg-accent-dim text-accent",
        amountClassName: "text-accent",
      };
    case "withdraw":
      return {
        icon: "▼",
        label: "Extracción",
        chipClassName: "bg-red-400/10 text-red-400",
        amountClassName: "text-red-400",
      };
    case "reset":
      return {
        icon: "↺",
        label: "Reset",
        chipClassName: "bg-amber-400/15 text-amber-400",
        amountClassName: "text-amber-400",
      };
  }
}

/**
 * Texto del monto con signo por tipo y miles agrupados (el reset lleva lo
 * que anuló).
 */
function amountText(
  type: HistoryTransaction["type"],
  amountMinor: number,
  exponent: number,
): string {
  const absolute = formatMinorUnitsDisplay(Math.abs(amountMinor), exponent);
  if (type === "withdraw") {
    return `−${absolute}`;
  }
  if (type === "reset") {
    return `±${absolute}`;
  }
  return `+${absolute}`;
}

/** Un día del historial: sus movimientos consecutivos, ya con la fecha descompuesta. */
type DayGroup = {
  key: number;
  parts: DateParts;
  entries: Array<{ tx: HistoryTransaction; parts: DateParts }>;
};

/**
 * Agrupa por día (UTC o local según `local`) cortando cuando cambia el día:
 * la lista viene ordenada DESC, así que los días quedan contiguos.
 */
function groupByDay(items: HistoryTransaction[], local: boolean): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const tx of items) {
    const parts = dateParts(tx.createdAt, local);
    const key = dayKey(parts);
    const last = groups[groups.length - 1];
    if (last !== undefined && last.key === key) {
      last.entries.push({ tx, parts });
    } else {
      groups.push({ key, parts, entries: [{ tx, parts }] });
    }
  }
  return groups;
}

/** Nombre visible de un autor, con fallback para ids sin nombre resuelto. */
function authorName(authorNames: Record<string, string>, userId: string) {
  return authorNames[userId] ?? "Usuario";
}

/**
 * Fila de un movimiento: chip del tipo a la izquierda, contraparte/nota al
 * medio (con autor y hora en la línea tenue) y monto en mono a la derecha.
 * Título: la contraparte; sin ella, la nota; sin ninguna, el nombre del
 * tipo. El reset va resaltado en ámbar y con su badge.
 */
function HistoryRow({
  tx,
  parts,
  local,
  author,
  exponent,
}: {
  tx: HistoryTransaction;
  parts: DateParts;
  /** `true` una vez hidratado (hora local); `false` = UTC. */
  local: boolean;
  author: string;
  exponent: number;
}) {
  const style = typeStyle(tx.type);
  const isReset = tx.type === "reset";
  const hasCounterparty = tx.counterparty !== null && tx.counterparty !== "";
  const hasNote = tx.note !== "";

  let title: string = style.label;
  let detail: string | null = null;
  if (hasCounterparty) {
    title = tx.counterparty ?? style.label;
    detail = hasNote ? tx.note : null;
  } else if (hasNote) {
    title = tx.note;
  }

  return (
    <li
      className={
        isReset
          ? "my-1.5 flex items-center gap-3 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2.5"
          : "flex items-center gap-3 border-b border-rowline px-3 py-3 last:border-b-0"
      }
    >
      <span
        className={`flex size-8 shrink-0 items-center justify-center rounded-lg text-xs ${style.chipClassName}`}
      >
        <span aria-hidden="true">{style.icon}</span>
        {/* El glifo es decorativo: el tipo se anuncia por texto, salvo que el
            título ya sea el nombre del tipo o el badge "Reset" lo diga. */}
        {title !== style.label && !isReset && (
          <span className="sr-only">{style.label}</span>
        )}
      </span>

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="break-words text-sm font-medium text-fg">{title}</p>
          {isReset && (
            <span className="shrink-0 rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-xs font-medium text-amber-400">
              Reset
            </span>
          )}
        </div>
        {detail !== null && (
          <p className="break-words text-sm text-muted">{detail}</p>
        )}
        <p className="text-xs text-faint">
          {author} ·{" "}
          <time
            dateTime={new Date(tx.createdAt).toISOString()}
            title={formatDateTime(parts, local)}
          >
            {formatTime(parts, local)}
          </time>
        </p>
      </div>

      <p
        className={`shrink-0 text-right font-mono text-sm font-semibold tabular-nums ${style.amountClassName}`}
      >
        {amountText(tx.type, tx.amountMinor, exponent)}
      </p>
    </li>
  );
}

export function TransactionHistory({
  boxId,
  currency,
  initialTransactions,
  initialNextCursor,
  authorNames: initialAuthorNames,
}: {
  boxId: string;
  currency: string;
  /** Primera página, ya resuelta server-side (DESC, la más nueva primero). */
  initialTransactions: HistoryTransaction[];
  /** Cursor para pedir las anteriores a la primera página; `null` si no hay. */
  initialNextCursor: string | null;
  /** Map { userId → nombre } para los autores de la página inicial. */
  authorNames: Record<string, string>;
}) {
  const exponent = currencyExponent(currency);
  const [history, setHistory] = useState<HistoryState>({
    epoch: 0,
    items: initialTransactions,
    nextCursor: initialNextCursor,
    authorNames: initialAuthorNames,
  });
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { items, nextCursor, authorNames } = history;
  const hasMore = nextCursor !== null;

  // `false` en server y en el primer render del cliente (UTC); `true` una vez
  // hidratado (hora local). Ver "Fecha y hora" en el comentario del módulo.
  const local = useSyncExternalStore(
    subscribeNoop,
    getClientSnapshot,
    getServerSnapshot,
  );
  const groups = useMemo(() => groupByDay(items, local), [items, local]);
  // "Hoy" solo existe en modo local: en UTC (server/hidratación) el reloj de
  // quien renderiza haría diferir el HTML. Se recalcula en cada render, así
  // que tras un refresh (o al volver a la pestaña) no queda pegado a ayer.
  const today = local ? dateParts(Date.now(), true) : null;

  // Tras un `router.refresh()` la page server re-resuelve la primera
  // página (nuevos props); el estado local vuelve a alinearse con ella,
  // igual que haría una recarga completa. Sin cambios de props (re-renders
  // locales por "Cargar anteriores"), la referencia es la misma y no se
  // toca.
  const [previousInitial, setPreviousInitial] = useState(initialTransactions);
  if (previousInitial !== initialTransactions) {
    setPreviousInitial(initialTransactions);
    setHistory((previous) => ({
      epoch: previous.epoch + 1,
      items: initialTransactions,
      nextCursor: initialNextCursor,
      authorNames: initialAuthorNames,
    }));
  }

  /**
   * Trae la página anterior con `loadTransactionHistoryAction`, usando el
   * cursor guardado. Cualquier fallo (error tipado de la action o excepción
   * de red) muestra el mensaje, apaga el "Cargando…" y permite reintentar.
   */
  async function handleLoadMore(): Promise<void> {
    if (nextCursor === null || loadingMore) {
      return;
    }
    const startedEpoch = history.epoch;
    setLoadingMore(true);
    setError(null);

    try {
      const result = await loadTransactionHistoryAction(boxId, nextCursor);
      if (!result.ok) {
        setError(loadMoreErrorMessage(result.error));
        return;
      }
      setHistory((previous) => {
        // La lista se re-alineó con la page mientras esperábamos: esta
        // página ya no continúa la lista actual, se descarta.
        if (previous.epoch !== startedEpoch) {
          return previous;
        }
        // Defensa anti-duplicados: un id ya visto no se agrega de nuevo
        // (el cursor exclusivo no debería repetirlo).
        const seen = new Set(previous.items.map((tx) => tx.id));
        const fresh = result.transactions.filter((tx) => !seen.has(tx.id));
        return {
          epoch: previous.epoch,
          items: [...previous.items, ...fresh],
          nextCursor: result.nextCursor,
          authorNames: { ...previous.authorNames, ...result.authorNames },
        };
      });
    } catch {
      // Error de red o excepción inesperada: sin esto `loadingMore`
      // quedaría en true y el botón diría "Cargando…" para siempre.
      setError(LOAD_MORE_ERROR);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold text-fg">Historial</h2>
          <CurrencyChip>{currency}</CurrencyChip>
        </div>
        <p className="text-sm text-muted">
          {items.length} {items.length === 1 ? "movimiento" : "movimientos"}
        </p>
      </div>

      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line bg-elevated px-4 py-8 text-center text-sm text-muted">
          Todavía no hay movimientos en esta alcancía.
        </p>
      ) : (
        <div className="flex flex-col gap-5">
          {groups.map((group) => (
            <div className="flex flex-col gap-1" key={group.entries[0].tx.id}>
              <h3 className="px-3 font-mono text-[11px] tracking-[0.18em] text-muted uppercase">
                {formatDayHeading(group.parts, today)}
              </h3>
              <ul className="flex flex-col">
                {group.entries.map(({ tx, parts }) => (
                  <HistoryRow
                    author={authorName(authorNames, tx.createdBy)}
                    exponent={exponent}
                    key={tx.id}
                    local={local}
                    parts={parts}
                    tx={tx}
                  />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {error !== null && (
        <p
          className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300"
          role="alert"
        >
          {error}
        </p>
      )}

      {hasMore && (
        <div className="flex justify-center">
          <SmallButton
            disabled={loadingMore}
            onClick={() => {
              void handleLoadMore();
            }}
          >
            {loadingMore ? "Cargando…" : "Cargar anteriores"}
          </SmallButton>
        </div>
      )}
    </Card>
  );
}
