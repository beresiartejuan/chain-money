import type { Metadata } from "next";
import Link from "next/link";
import { PiggyMark } from "@/app/_components/piggy-mark";

export const metadata: Metadata = { title: "No encontrado" };

/**
 * 404 de la app (rutas inexistentes y `notFound()` de las pages). El texto
 * no distingue "no existe" de "no tenés acceso" a propósito: la vista de
 * una alcancía ajena responde 404 para no filtrar su existencia.
 */
export default function NotFound() {
  return (
    <main className="flex flex-1 items-center justify-center bg-canvas px-4 py-16">
      <div className="flex w-full max-w-sm flex-col items-center gap-5 rounded-xl border border-line bg-surface p-6 text-center">
        <PiggyMark className="h-10 w-10 rounded-xl" />
        <div className="flex flex-col gap-1">
          <p className="font-mono text-[11px] tracking-[0.22em] text-faint uppercase">
            Error 404
          </p>
          <h1 className="text-lg font-semibold text-fg">
            No encontramos esta página
          </h1>
          <p className="text-sm text-muted">
            Puede que no exista o que no tengas acceso.
          </p>
        </div>
        <Link
          className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-black transition-shadow hover:shadow-[0_0_16px_rgba(46,225,155,0.35)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          href="/"
        >
          Volver al inicio
        </Link>
      </div>
    </main>
  );
}
