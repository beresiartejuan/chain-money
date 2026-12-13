"use client";

import { useEffect, useRef, useState } from "react";
import { FormErrorBanner } from "@/app/(auth)/_components/form-fields";
import { formatMinorUnitsDisplay } from "@/app/dashboard/_lib/currency-ui";
import { createBrowserBoxSync } from "@/lib/client/box-sync";
import { currencyExponent } from "@/lib/currency";

/**
 * T080 — Balance del hero con caché incremental del cliente.
 *
 * El server entrega el balance autoritativo (`serverBalanceMinor`) en cada
 * render; este componente además corre `syncBox` en el navegador: la
 * primera vez descarga el historial paginado y lo guarda en localStorage
 * (cursor + balance acumulado); después, y tras cada `router.refresh()`
 * (el balance del server cambia), solo pide los movimientos posteriores al
 * cursor y los aplica sobre la caché. Requiere `view:transactions` (lo
 * decide la page con `sync`).
 *
 * El número mostrado es siempre el del server (autoritativo): la caché se
 * verifica contra él y, si difiere —caché corrupta o de otra época—, se
 * descarta para que la próxima sync la reconstruya. Un fallo de sync
 * (red, sesión) no rompe la vista: queda el balance del server y un banner
 * genérico.
 */

const SYNC_ERROR =
  "No se pudo actualizar el balance en este dispositivo. Mostramos el último valor del servidor.";

export function LiveBalance({
  boxId,
  currency,
  serverBalanceMinor,
  sync,
}: {
  boxId: string;
  currency: string;
  serverBalanceMinor: number;
  /** `false` si el usuario no puede ver el historial (no hay sync). */
  sync: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const boxSync = useRef<ReturnType<typeof createBrowserBoxSync> | null>(null);

  useEffect(() => {
    if (!sync) {
      return;
    }
    let cancelled = false;
    boxSync.current ??= createBrowserBoxSync();
    const current = boxSync.current;

    async function run() {
      try {
        const result = await current.syncBox(boxId);
        if (cancelled) {
          return;
        }
        if (result.balanceMinor !== serverBalanceMinor) {
          // Caché desalineada: se descarta y rige el balance del server.
          current.storage.clear?.(boxId);
        }
        setFailed(false);
      } catch (error) {
        if (!cancelled) {
          console.warn("[sync] falló la sincronización de la alcancía", error);
          setFailed(true);
        }
      }
    }
    void run();

    return () => {
      cancelled = true;
    };
  }, [boxId, serverBalanceMinor, sync]);

  return (
    <>
      <p className="break-words font-mono text-4xl font-semibold tabular-nums text-fg sm:text-5xl">
        {formatMinorUnitsDisplay(
          serverBalanceMinor,
          currencyExponent(currency),
        )}
      </p>
      {failed && <FormErrorBanner>{SYNC_ERROR}</FormErrorBanner>}
    </>
  );
}
