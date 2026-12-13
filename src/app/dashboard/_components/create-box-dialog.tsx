"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import {
  FormError,
  FormErrorBanner,
} from "@/app/(auth)/_components/form-fields";
import { actionFieldErrors } from "@/app/(auth)/_lib/forms";
import { currencyOptions } from "@/app/dashboard/_lib/currency-ui";
import {
  BOX_NAME_MAX_LENGTH,
  BOX_NAME_MIN_LENGTH,
} from "@/lib/validation/box-name";
import {
  type CreateBoxActionResult,
  createBoxAction,
} from "@/server/boxes/actions";
import { Modal } from "./modal";
import { PrimaryButton } from "./ui";

/**
 * Diálogo de creación de alcancía en `/dashboard`.
 *
 * - Select de moneda poblado SOLO con las claves de `CURRENCY_EXPONENTS`
 *   (catálogo cerrado) con nombre legible; default ARS (público local).
 * - Errores server reflejados: `limit_reached` → banner con el tope;
 *   `validation` → mensajes por campo (id stable para aria-describedby).
 * - Al crear: `router.refresh()` re-renderiza la page server con la lista
 *   actualizada (la action es delgada y no toca el cache de la ruta).
 */

const GENERIC_ERROR = "No se pudo crear la alcancía. Intentá de nuevo.";

const inputClassName =
  "h-10 w-full rounded-md border border-line bg-elevated px-3 text-sm text-fg outline-none transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/15";

const labelClassName = "text-sm font-medium text-muted";

export function CreateBoxDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    // `onSubmit` en vez de `action`: con `action`, React resetea el form
    // nativo tras cada envío y se perdía el nombre tipeado aun con error.
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setPending(true);
    setBanner(null);
    setFieldErrors({});

    let result: CreateBoxActionResult;
    try {
      result = await createBoxAction({
        name: String(formData.get("name") ?? ""),
        currency: String(formData.get("currency") ?? ""),
      });
    } catch {
      // Fallo de red o error inesperado (redactado por Next): sin esto el
      // botón quedaba en "Creando…" para siempre.
      setPending(false);
      setBanner(GENERIC_ERROR);
      return;
    }

    if (result.ok) {
      // La nueva alcancía debe aparecer en la lista server-renderizada.
      router.refresh();
      onClose();
      return;
    }
    setPending(false);

    if (result.error.code === "validation") {
      setFieldErrors(actionFieldErrors(result.error.fieldErrors));
      return;
    }
    if (result.error.code === "limit_reached") {
      setBanner(`Alcanzaste el límite de ${result.error.maxBoxes} alcancías.`);
      return;
    }
    if (result.error.code === "unauthorized") {
      setBanner("Tu sesión expiró. Recargá la página e iniciá sesión.");
      return;
    }
    setBanner(GENERIC_ERROR);
  }

  return (
    <Modal onClose={onClose} title="Nueva alcancía">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {banner !== null && <FormErrorBanner>{banner}</FormErrorBanner>}

        <div className="flex flex-col gap-1.5">
          <label className={labelClassName} htmlFor="create-box-name">
            Nombre
          </label>
          <input
            aria-describedby={
              fieldErrors.name ? "create-box-name-error" : undefined
            }
            aria-invalid={fieldErrors.name ? true : undefined}
            className={inputClassName}
            id="create-box-name"
            maxLength={BOX_NAME_MAX_LENGTH}
            name="name"
            required
            type="text"
          />
          <FormError id="create-box-name-error">{fieldErrors.name}</FormError>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className={labelClassName} htmlFor="create-box-currency">
            Moneda
          </label>
          <select
            aria-describedby={
              fieldErrors.currency ? "create-box-currency-error" : undefined
            }
            aria-invalid={fieldErrors.currency ? true : undefined}
            className={inputClassName}
            defaultValue="ARS"
            id="create-box-currency"
            name="currency"
          >
            {currencyOptions().map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <FormError id="create-box-currency-error">
            {fieldErrors.currency}
          </FormError>
        </div>

        <div className="flex justify-end gap-2">
          <button
            className="rounded-md border border-line bg-elevated px-4 py-2 text-sm font-medium text-muted transition-colors hover:border-accent/40 hover:text-fg"
            onClick={onClose}
            type="button"
          >
            Cancelar
          </button>
          <PrimaryButton disabled={pending} type="submit">
            {pending ? "Creando…" : "Crear alcancía"}
          </PrimaryButton>
        </div>
      </form>
      <p className="text-xs text-faint">
        El nombre debe tener entre {BOX_NAME_MIN_LENGTH} y {BOX_NAME_MAX_LENGTH}{" "}
        caracteres.
      </p>
    </Modal>
  );
}
