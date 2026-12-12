import type { ReactNode } from "react";
import { CurrencyChip, Kicker } from "@/app/dashboard/_components/ui";

/**
 * Hero del balance en la vista detalle (T072): el número grande en mono,
 * con la moneda como chip y un glow tenue del acento, igual que las cards
 * "de vitrina" de la landing. Server-safe (sin estado): el balance llega ya
 * formateado para mostrar (`formatMinorUnitsDisplay`, con signo y miles
 * agrupados).
 *
 * `children` es el slot de acciones del pie (hoy, el botón de reset cuando
 * el usuario tiene `reset:box`); sin acciones el pie muestra solo la nota
 * de cómo se calcula el balance.
 */
export function BalanceHero({
  balance,
  currency,
  children,
}: {
  /** Balance ya formateado, o un nodo que lo renderiza (`LiveBalance`, T080). */
  balance: ReactNode;
  currency: string;
  /** Acciones del pie (ej. `ResetBox`); opcional. */
  children?: ReactNode;
}) {
  return (
    <section
      aria-label="Balance"
      className="flex flex-col gap-4 overflow-hidden rounded-xl border border-line bg-surface bg-[radial-gradient(26rem_12rem_at_100%_0%,rgba(46,225,155,0.10),transparent_70%)] p-6 shadow-[0_0_40px_rgba(46,225,155,0.08)]"
    >
      <div className="flex items-center justify-between gap-3">
        <Kicker>Balance</Kicker>
        <CurrencyChip>{currency}</CurrencyChip>
      </div>

      {typeof balance === "string" ? (
        <p className="break-words font-mono text-4xl font-semibold tabular-nums text-fg sm:text-5xl">
          {balance}
        </p>
      ) : (
        balance
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-rowline pt-4">
        <p className="text-xs text-faint">
          Calculado desde el historial, nunca corregido a mano.
        </p>
        {children}
      </div>
    </section>
  );
}
