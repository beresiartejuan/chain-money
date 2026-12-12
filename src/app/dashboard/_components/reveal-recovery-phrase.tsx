"use client";

import { useState } from "react";
import { FormError } from "@/app/(auth)/_components/form-fields";
import { UNEXPECTED_AUTH_ERROR } from "@/lib/ui/auth-messages";
import { revealErrorMessage } from "@/lib/ui/recovery-messages";
import { revealRecoveryPhrase } from "@/server/auth/recovery-actions";
import { Modal } from "./modal";
import { Card, PrimaryButton, SmallButton } from "./ui";

/**
 * Revelar la frase de recuperación desde el dashboard. Flujo: botón ->
 * modal de confirmación explícita (advierte del límite de 3/hora y de que
 * nadie debe mirar la pantalla) -> action `revealRecoveryPhrase` -> frase
 * visible con "Copiar" y "Ocultar". La frase vive solo en `useState`: nunca
 * en storage; ocultar o desmontar la descarta. El modal no es descartable
 * por click fuera/Escape mientras se muestra la frase.
 */
type Step = "idle" | "confirm" | "revealed";

export function RevealRecoveryPhrase() {
  const [step, setStep] = useState<Step>("idle");
  const [phrase, setPhrase] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  function close() {
    setStep("idle");
    setPhrase(null);
    setError(null);
    setCopied(false);
  }

  async function handleReveal() {
    setPending(true);
    setError(null);
    try {
      const result = await revealRecoveryPhrase();
      if (result.ok) {
        setPhrase(result.recoveryPhrase);
        setStep("revealed");
      } else {
        setError(revealErrorMessage(result.error));
      }
    } catch {
      setError(UNEXPECTED_AUTH_ERROR);
    } finally {
      setPending(false);
    }
  }

  async function handleCopy() {
    if (phrase === null) {
      return;
    }
    try {
      await navigator.clipboard.writeText(phrase);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Card>
      <h2 className="text-lg font-semibold text-fg">Frase de recuperación</h2>
      <p className="text-sm text-muted">
        Es la única forma de recuperar tu cuenta si olvidás la contraseña. Si no
        la anotaste al registrarte, podés verla de nuevo acá.
      </p>
      <div>
        <SmallButton onClick={() => setStep("confirm")}>
          Ver mi frase
        </SmallButton>
      </div>

      {step === "confirm" && (
        <Modal onClose={close} title="¿Mostrar tu frase?">
          <p className="text-sm text-muted">
            Quien la vea puede recuperar tu cuenta. Asegurate de que nadie mire
            tu pantalla. Podés pedirla hasta 3 veces por hora y cada consulta
            queda registrada.
          </p>
          {error !== null && <FormError id="reveal-error">{error}</FormError>}
          <div className="flex justify-end gap-2">
            <SmallButton disabled={pending} onClick={close}>
              Cancelar
            </SmallButton>
            <PrimaryButton disabled={pending} onClick={handleReveal}>
              {pending ? "Mostrando…" : "Mostrar frase"}
            </PrimaryButton>
          </div>
        </Modal>
      )}

      {step === "revealed" && phrase !== null && (
        <Modal dismissible={false} onClose={close} title="Tu frase">
          <div className="rounded-md border border-line bg-elevated p-3">
            <p className="break-words font-mono text-sm leading-6 text-accent select-all">
              {phrase}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <SmallButton onClick={handleCopy}>
              {copied ? "¡Copiada!" : "Copiar"}
            </SmallButton>
            <PrimaryButton onClick={close}>Ocultar</PrimaryButton>
          </div>
        </Modal>
      )}
    </Card>
  );
}
