"use client";

import Link from "next/link";
import { useState } from "react";
import { RenameBoxDialog } from "./rename-box-dialog";
import { Badge, Card, CurrencyChip, GhostButton, Kicker } from "./ui";

/**
 * T069/T071 — Card de una alcancía del dashboard, con la interacción de
 * renombrar. Componente cliente solo por el estado del modal: los datos
 * (nombre, moneda, balance ya formateado) llegan listos desde la page
 * server. El botón "Renombrar" solo se renderiza con `canRename` (T071:
 * `true` solo para el owner; los guests no lo ven).
 *
 * ## Toda la card es clickeable (stretched link)
 *
 * Hay UN solo `<Link>` real, el del nombre (así lectores de pantalla y
 * teclado ven un único enlace con texto significativo). Su `::after` se
 * estira sobre toda la card (`after:absolute after:inset-0`, con la card
 * `relative` como contenedor de posición), de modo que cualquier click en
 * la card navega al detalle. "Renombrar" va con `relative z-10` para quedar
 * por encima de esa capa y seguir siendo clickeable. El foco de teclado del
 * enlace se dibuja sobre toda la card (outline en el `::after`).
 */
export function BoxCard({
  boxId,
  name,
  currency,
  balance,
  shared,
  canRename,
}: {
  boxId: string;
  name: string;
  currency: string;
  /** Balance ya formateado para mostrar (`formatMinorUnitsDisplay` en la page). */
  balance: string;
  /** Badge "Compartida" para las no propias. */
  shared: boolean;
  /** Mostrar el botón "Renombrar" (T071: solo owner). */
  canRename: boolean;
}) {
  const [renaming, setRenaming] = useState(false);

  return (
    <Card className="group relative transition-[border-color,box-shadow] duration-200 hover:border-accent/30 hover:shadow-[0_0_24px_rgba(46,225,155,0.08)]">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-2">
          <Link
            className="break-words text-base font-semibold text-fg transition-colors group-hover:text-accent after:absolute after:inset-0 after:rounded-xl focus-visible:outline-hidden focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-accent"
            href={`/dashboard/boxes/${boxId}`}
          >
            {name}
          </Link>
          <div className="flex flex-wrap items-center gap-1.5">
            <CurrencyChip>{currency}</CurrencyChip>
            {shared && <Badge>Compartida</Badge>}
          </div>
        </div>

        {canRename && (
          <GhostButton
            className="relative z-10 -me-1.5 -mt-1 shrink-0"
            icon={
              <svg
                aria-hidden="true"
                className="size-3.5"
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                viewBox="0 0 24 24"
              >
                <path d="M4 20h4L19 9a2.83 2.83 0 0 0-4-4L4 16v4z" />
                <path d="M13.5 6.5l4 4" />
              </svg>
            }
            onClick={() => setRenaming(true)}
          >
            Renombrar
          </GhostButton>
        )}
      </div>

      <div className="flex flex-col gap-1 pt-2">
        <Kicker>Balance</Kicker>
        <p className="break-words font-mono text-2xl font-semibold tabular-nums text-fg">
          {balance}
        </p>
      </div>

      {renaming && (
        <RenameBoxDialog
          boxId={boxId}
          boxName={name}
          onClose={() => setRenaming(false)}
        />
      )}
    </Card>
  );
}
