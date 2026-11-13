"use client";

import { useEffect, useRef, useState } from "react";
import { Modal } from "@/app/dashboard/_components/modal";
import { PrimaryButton, SmallButton } from "@/app/dashboard/_components/ui";

/**
 * T077 — Reveal del token crudo, UNA sola vez (tras crear un token en
 * T076).
 *
 * - El token crudo llega por prop desde el estado local del panel y SOLO
 *   vive ahí: al cerrar el panel lo descarta. Nunca toca localStorage ni
 *   estado global; en DB queda solo el hash, así que perderlo implica
 *   crear un token nuevo. Por eso el Modal es `dismissible={false}`: solo
 *   el botón explícito "Ya lo guardé" lo cierra (Escape o un click fuera
 *   accidental no lo pierden).
 * - "Copiar" usa la Clipboard API con feedback "Copiado" durante 2s (el
 *   timer se re-arma en cada copia y se limpia al desmontar). Si el
 *   portapapeles falla, el botón vuelve a "Copiar": el token sigue
 *   seleccionable a mano (`select-all`).
 * - Advertencia destacada de un solo uso antes del token.
 */
export function TokenRevealModal({
  token,
  onClose,
}: {
  token: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 2000);
    } catch {
      // Sin permiso de clipboard (o contexto inseguro): feedback neutro.
      setCopied(false);
    }
  }

  return (
    <Modal dismissible={false} onClose={onClose} title="Token creado">
      <p className="text-sm text-muted">
        Compartilo con la persona que quieras invitar a la alcancía; lo canjea
        desde la pantalla de canje.
      </p>

      <p className="rounded-md border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-sm font-semibold text-amber-400">
        No vas a ver este token de nuevo. Es de un solo uso.
      </p>

      <div className="rounded-md border border-line bg-elevated p-3">
        <code className="block break-all font-mono text-sm leading-6 text-accent select-all">
          {token}
        </code>
      </div>

      <div className="flex items-center justify-between gap-2">
        <SmallButton
          onClick={() => {
            void handleCopy();
          }}
        >
          {copied ? "Copiado" : "Copiar"}
        </SmallButton>
        <PrimaryButton onClick={onClose}>Ya lo guardé</PrimaryButton>
      </div>
    </Modal>
  );
}
