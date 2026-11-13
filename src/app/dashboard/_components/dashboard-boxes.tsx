"use client";

import Link from "next/link";
import { useState } from "react";
import { BoxCard } from "./box-card";
import { CreateBoxDialog } from "./create-box-dialog";
import { PrimaryButton } from "./ui";

/**
 * T069/T070 — Sección interactiva de la page `/dashboard`: CTA de creación
 * (abre el diálogo de T070) y grillas de cards propias/compartidas que la
 * page server le pasa ya resueltas (datos serializables, balance
 * formateado para mostrar). Cliente solo por el estado del modal y por
 * `router.refresh` de los diálogos.
 */

/** Isotipo de bóveda de la landing, para el estado vacío (hereda el color). */
function VaultIcon() {
  return (
    <svg
      aria-hidden="true"
      className="size-6"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.8}
      viewBox="0 0 24 24"
    >
      <rect height="16" rx="3" width="18" x="3" y="4" />
      <circle cx="12" cy="12" r="4" />
      <path d="M9 8h6" />
    </svg>
  );
}

/** Una alcancía lista para renderizar, con el balance ya formateado para mostrar. */
export type DashboardBoxView = {
  boxId: string;
  name: string;
  currency: string;
  balance: string;
  canRename: boolean;
};

export function DashboardBoxes({
  own,
  shared,
  maxBoxes,
}: {
  own: DashboardBoxView[];
  shared: DashboardBoxView[];
  /** Tope de alcancías propias (para el contador "N/5"). */
  maxBoxes: number;
}) {
  const [creating, setCreating] = useState(false);
  // Un pip por cupo de alcancía propia: 0..maxBoxes-1.
  const slots = Array.from({ length: maxBoxes }, (_, slot) => slot);

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-fg">
            Tus alcancías
          </h1>
          <p className="flex items-center gap-2.5 text-sm text-muted">
            {/* Un pip por cupo: los ocupados en acento (decorativo; el texto
                del contador ya dice lo mismo). */}
            <span aria-hidden="true" className="flex gap-1">
              {slots.map((slot) => (
                <span
                  className={`h-1.5 w-4 rounded-full ${
                    slot < own.length ? "bg-accent" : "bg-elevated"
                  }`}
                  key={slot}
                />
              ))}
            </span>
            <span>
              <span className="font-mono tabular-nums text-fg">
                {own.length}/{maxBoxes}
              </span>{" "}
              propias
            </span>
          </p>
        </div>
        <PrimaryButton
          disabled={own.length >= maxBoxes}
          onClick={() => setCreating(true)}
        >
          Nueva alcancía
        </PrimaryButton>
      </header>

      {own.length === 0 ? (
        <div className="flex flex-col items-center gap-5 overflow-hidden rounded-xl border border-line bg-surface bg-[radial-gradient(32rem_14rem_at_50%_0%,rgba(46,225,155,0.10),transparent_70%)] px-6 py-14 text-center shadow-[0_0_40px_rgba(46,225,155,0.06)]">
          <span className="flex size-12 items-center justify-center rounded-xl border border-accent/25 bg-accent-dim text-accent shadow-[0_0_24px_rgba(46,225,155,0.18)]">
            <VaultIcon />
          </span>
          <div className="flex max-w-sm flex-col gap-1.5">
            <h2 className="text-lg font-semibold text-fg">
              Todavía no tenés alcancías propias.
            </h2>
            <p className="text-sm text-muted">
              Creá la primera, elegí su moneda y empezá a anotar depósitos y
              extracciones. Cada movimiento queda registrado para siempre.
            </p>
          </div>
          <PrimaryButton onClick={() => setCreating(true)}>
            Crear la primera
          </PrimaryButton>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {own.map((box) => (
            <BoxCard
              balance={box.balance}
              boxId={box.boxId}
              canRename={box.canRename}
              currency={box.currency}
              key={box.boxId}
              name={box.name}
              shared={false}
            />
          ))}
        </div>
      )}

      {shared.length > 0 && (
        <section className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold text-fg">
              Compartidas con vos
            </h2>
            <span className="font-mono text-sm tabular-nums text-faint">
              {shared.length}
            </span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {shared.map((box) => (
              <BoxCard
                balance={box.balance}
                boxId={box.boxId}
                canRename={box.canRename}
                currency={box.currency}
                key={box.boxId}
                name={box.name}
                shared
              />
            ))}
          </div>
        </section>
      )}

      {creating && <CreateBoxDialog onClose={() => setCreating(false)} />}

      <p className="border-t border-rowline pt-6 text-center text-sm text-muted">
        ¿Te compartieron una alcancía?{" "}
        <Link
          className="font-medium text-accent underline underline-offset-2 hover:text-fg"
          href="/redeem"
        >
          Canjeá tu código
        </Link>
      </p>
    </div>
  );
}
