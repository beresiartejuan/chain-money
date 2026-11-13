"use client";

import { useState } from "react";
import { Card, SmallButton } from "@/app/dashboard/_components/ui";
import { currencyExponent } from "@/lib/currency";
import { formatFromMinorUnits } from "@/lib/money";
import {
  type LoadTransactionHistoryActionError,
  loadTransactionHistoryAction,
} from "@/server/transactions/actions";
import type { HistoryTransaction } from "../_lib/history";

/**
 * T074 — Historial de transacciones con metadata completa (autor, fecha),
 * de la más nueva a la más vieja.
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
 * - **Autor**: la page pasa `authorNames: { [userId]: nombre }` (una query
 *   de users sobre los ids únicos de la página) y cada página cargada
 *   suma los suyos al map; si igual falta alguno (p. ej. usuario
 *   eliminado) se muestra "Usuario".
 * - **Fecha**: formato determinista `dd/mm/aaaa HH:MM` en UTC con sufijo
 *   " UTC", armado a mano sin `Intl` con zona ni `toLocaleString`: server
 *   e hidratación producen exactamente el mismo string.
 * - **Reset**: fila resaltada (fondo ámbar + borde) y símbolo ↺; deposit
 *   ▲ verde y withdraw ▼ rojo.
 * - **Sincronía con refresh**: `useState(initial)` solo mira el primer
 *   render, así que tras un `router.refresh()` (nueva transacción o reset)
 *   el estado se re-alinea con la primera página que resuelve el server
 *   (patrón "ajustar estado durante el render" de React, sin Effect). Cada
 *   re-alineación avanza un `epoch`: una carga de "anteriores" que estaba
 *   en vuelo con el cursor viejo se descarta al volver, en vez de pegar
 *   una página que ya no encaja con la lista nueva (dejaría un hueco).
 */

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

/** Color e icono por tipo de movimiento. */
function typeStyle(type: HistoryTransaction["type"]): {
  icon: string;
  className: string;
} {
  switch (type) {
    case "deposit":
      return {
        icon: "▲",
        className: "text-accent",
      };
    case "withdraw":
      return {
        icon: "▼",
        className: "text-red-400",
      };
    case "reset":
      return {
        icon: "↺",
        className: "text-amber-400",
      };
  }
}

/** Texto del monto con signo por tipo (el reset lleva lo que anuló). */
function amountText(
  type: HistoryTransaction["type"],
  amountMinor: number,
  exponent: number,
): string {
  const absolute = formatFromMinorUnits(Math.abs(amountMinor), exponent);
  if (type === "withdraw") {
    return `−${absolute}`;
  }
  if (type === "reset") {
    return `±${absolute}`;
  }
  return `+${absolute}`;
}

/**
 * Fecha determinista `dd/mm/aaaa HH:MM` (UTC, 2 dígitos con cero), igual
 * en server y en hidratación: sin `Intl` ni `toLocaleString` (que dependen
 * del ICU del runtime) ni zona horaria local.
 */
function formatTimestamp(createdAt: number): string {
  const date = new Date(createdAt);
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const year = date.getUTCFullYear();
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${day}/${month}/${year} ${hours}:${minutes} UTC`;
}

/** Nombre visible de un autor, con fallback para ids sin nombre resuelto. */
function authorName(authorNames: Record<string, string>, userId: string) {
  return authorNames[userId] ?? "Usuario";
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
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold text-fg">Historial</h2>
        <p className="text-sm text-muted">
          {items.length} {items.length === 1 ? "movimiento" : "movimientos"}
        </p>
      </div>

      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line bg-elevated px-4 py-6 text-center text-sm text-muted">
          Todavía no hay movimientos en esta alcancía.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((tx) => {
            const style = typeStyle(tx.type);
            const isReset = tx.type === "reset";
            return (
              <li
                className={
                  isReset
                    ? "flex items-start justify-between gap-3 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2.5"
                    : "flex items-start justify-between gap-3 rounded-lg border border-rowline bg-elevated px-3 py-2.5"
                }
                key={tx.id}
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span
                      aria-hidden="true"
                      className={`font-semibold tabular-nums ${style.className}`}
                    >
                      {style.icon}
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${style.className}`}
                    >
                      {amountText(tx.type, tx.amountMinor, exponent)}{" "}
                      <span className="text-xs font-medium text-faint">
                        {currency}
                      </span>
                    </span>
                    {tx.counterparty !== null && tx.counterparty !== "" && (
                      <span className="text-sm text-muted">
                        · {tx.counterparty}
                      </span>
                    )}
                  </div>
                  {tx.note !== "" && (
                    <p className="break-words text-sm text-muted">{tx.note}</p>
                  )}
                  <p className="text-xs text-faint">
                    {authorName(authorNames, tx.createdBy)} ·{" "}
                    <time dateTime={new Date(tx.createdAt).toISOString()}>
                      {formatTimestamp(tx.createdAt)}
                    </time>
                  </p>
                </div>
                {isReset && (
                  <span className="shrink-0 rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-xs font-medium text-amber-400">
                    Reset
                  </span>
                )}
              </li>
            );
          })}
        </ul>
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
