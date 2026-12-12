"use client";

import Link from "next/link";
import { useEffect } from "react";

/**
 * Error boundary de la app (errores inesperados al renderizar o al correr
 * una action dentro de una transición). En producción Next redacta el
 * mensaje de los errores del server: se muestra solo el `digest`, que
 * permite cruzarlo con los logs sin filtrar detalles internos.
 *
 * `retry` (estable desde Next 16.3) vuelve a pedir el segmento al server
 * y re-renderiza, a diferencia de `reset`, que solo limpia el estado.
 */
export default function ErrorPage({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="flex flex-1 items-center justify-center bg-canvas px-4 py-16">
      <div className="flex w-full max-w-sm flex-col items-center gap-5 rounded-xl border border-line bg-surface p-6 text-center">
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold text-fg">Algo salió mal</h1>
          <p className="text-sm text-muted">
            Ocurrió un error inesperado. Probá de nuevo en unos segundos.
          </p>
          {error.digest !== undefined && (
            <p className="mt-2 font-mono text-xs text-faint">
              Ref: {error.digest}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <button
            className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-black transition-shadow hover:shadow-[0_0_16px_rgba(46,225,155,0.35)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            onClick={retry}
            type="button"
          >
            Reintentar
          </button>
          <Link
            className="rounded-md border border-line bg-elevated px-4 py-2 text-sm font-medium text-muted transition-colors hover:border-accent/40 hover:text-fg"
            href="/"
          >
            Ir al inicio
          </Link>
        </div>
      </div>
    </main>
  );
}
