"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { logout } from "@/server/auth/actions";

/**
 * Botón "Cerrar sesión": llama a la action `logout` (borra la fila de
 * sesión y expira la cookie httpOnly) y lleva a `/login`. `logout` es
 * idempotente, así que un doble click o una sesión ya vencida no fallan.
 */
export function LogoutButton({
  variant = "nav",
}: {
  /** `nav`: compacto para el header. `card`: botón completo para la cuenta. */
  variant?: "nav" | "card";
}) {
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
      className={`inline-flex items-center justify-center gap-1.5 rounded-md border border-line bg-elevated text-sm font-medium text-fg transition-colors hover:border-red-400/50 hover:text-red-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60 ${variant === "nav" ? "px-2.5 py-1.5" : "h-10 px-4"}`}
      disabled={pending}
      onClick={handleClick}
      title={
        failed ? "No se pudo cerrar la sesión. Intentá de nuevo." : undefined
      }
      type="button"
    >
      <svg
        aria-hidden="true"
        className="h-4 w-4"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
        viewBox="0 0 24 24"
      >
        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
        <path d="m16 17 5-5-5-5" />
        <path d="M21 12H9" />
      </svg>
      {pending ? "Saliendo…" : failed ? "Reintentar salir" : "Cerrar sesión"}
    </button>
  );
}
