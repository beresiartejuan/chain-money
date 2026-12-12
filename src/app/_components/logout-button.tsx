"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { logout } from "@/server/auth/actions";

/**
 * Botón "Cerrar sesión": llama a la action `logout` (borra la fila de
 * sesión y expira la cookie httpOnly) y lleva a `/login`. `logout` es
 * idempotente, así que un doble click o una sesión ya vencida no fallan.
 */
export function LogoutButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function handleClick(): Promise<void> {
    setPending(true);
    setFailed(false);
    try {
      await logout();
      router.replace("/login");
      router.refresh();
    } catch {
      // Fallo de red o del server: la cookie sigue, se puede reintentar.
      setFailed(true);
      setPending(false);
    }
  }

  return (
    <button
      className="rounded-md px-2.5 py-1.5 text-sm font-medium text-muted transition-colors hover:bg-elevated hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
      disabled={pending}
      onClick={handleClick}
      title={
        failed ? "No se pudo cerrar la sesión. Intentá de nuevo." : undefined
      }
      type="button"
    >
      {pending ? "Saliendo…" : failed ? "Reintentar salir" : "Cerrar sesión"}
    </button>
  );
}
