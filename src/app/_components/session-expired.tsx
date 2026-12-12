"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { safeInternalPath } from "@/app/(auth)/_lib/forms";
import { logout } from "@/server/auth/actions";

/**
 * Aviso de sesión vencida para las páginas privadas: el browser todavía
 * manda la cookie `cm_session`, pero la sesión ya no existe en la DB
 * (expiró, o un recovery de la cuenta borró todas las sesiones).
 *
 * "Recargar" no alcanza: el proxy solo mira la PRESENCIA de la cookie, así
 * que `/login` redirigiría de vuelta acá (loop). Un Server Component no
 * puede borrar cookies, por eso el botón llama a la action `logout`
 * (idempotente: expira la cookie aunque la fila ya no exista) y recién
 * después navega a `/login?next=…` para volver a esta página al entrar.
 */
export function SessionExpired({ returnTo }: { returnTo: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function handleClick(): Promise<void> {
    setPending(true);
    setFailed(false);
    try {
      await logout();
      const next = safeInternalPath(returnTo, "/dashboard");
      router.replace(`/login?next=${encodeURIComponent(next)}`);
    } catch {
      setFailed(true);
      setPending(false);
    }
  }

  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <div className="flex w-full max-w-sm flex-col items-center gap-4 rounded-xl border border-line bg-surface p-6 text-center">
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold text-fg">Tu sesión expiró</h1>
          <p className="text-sm text-muted">
            Iniciá sesión de nuevo para seguir donde estabas.
          </p>
        </div>
        {failed && (
          <p className="text-sm text-red-400" role="alert">
            No se pudo cerrar la sesión vencida. Intentá de nuevo.
          </p>
        )}
        <button
          className="h-10 w-full rounded-md bg-accent px-4 text-sm font-semibold text-black transition-shadow hover:shadow-[0_0_16px_rgba(46,225,155,0.35)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
          disabled={pending}
          onClick={handleClick}
          type="button"
        >
          {pending ? "Redirigiendo…" : "Iniciar sesión"}
        </button>
      </div>
    </main>
  );
}
