"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";
import {
  FormErrorBanner,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/app/(auth)/_components/form-fields";
import {
  actionFieldErrors,
  normalizeRecoveryPhraseInput,
  zodFieldErrors,
} from "@/app/(auth)/_lib/forms";
import {
  authErrorMessage,
  rateLimitMessage,
  UNEXPECTED_AUTH_ERROR,
} from "@/lib/ui/auth-messages";
import { type RecoverInput, recoverSchema } from "@/lib/validation/auth";
import {
  type RecoverAccountActionResult,
  recoverAccount,
} from "@/server/auth/recovery-actions";

/**
 * T039 — Formulario de recuperación de cuenta (sin email).
 *
 * - email + frase (textarea con hint de formato) + nuevo password, validados
 *   client con `recoverSchema`.
 * - `invalid_credentials` → banner genérico "Email, frase o datos
 *   incorrectos": nunca se distingue qué falló.
 * - `rate_limited` → mensaje con la espera (`retryAfterMs`).
 * - Al éxito: redirige a `/login?recovered=1`, que muestra el banner de
 *   confirmación.
 */

type RecoverFormState = {
  fieldErrors: Partial<Record<keyof RecoverInput, string>>;
  banner: string | null;
};

const INITIAL_STATE: RecoverFormState = { fieldErrors: {}, banner: null };

/** Genérico de recovery: sobreescribe el de login para este formulario. */
const RECOVERY_OVERRIDES = {
  invalid_credentials: "Email, frase o datos incorrectos.",
} as const;

const PHRASE_HINT = "12 palabras separadas por espacios o guiones";

export function RecoverForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<RecoverFormState>(INITIAL_STATE);
  const [showPassword, setShowPassword] = useState(false);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    // `onSubmit` en vez de `action`: con `action`, React resetea el form
    // nativo tras cada envío y se borraban los campos aun con error.
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      const input = {
        email: String(formData.get("email") ?? ""),
        // minúsculas + trim antes de validar y de enviar: el teclado móvil
        // capitaliza la primera palabra y el schema solo acepta minúsculas.
        phrase: normalizeRecoveryPhraseInput(
          String(formData.get("phrase") ?? ""),
        ),
        newPassword: String(formData.get("newPassword") ?? ""),
      };

      const parsed = recoverSchema.safeParse(input);
      if (!parsed.success) {
        setErrors({
          fieldErrors: zodFieldErrors(
            parsed.error,
          ) as RecoverFormState["fieldErrors"],
          banner: null,
        });
        return;
      }
      setErrors(INITIAL_STATE);

      let result: RecoverAccountActionResult;
      try {
        result = await recoverAccount(parsed.data);
      } catch {
        // Red caída o 500 de la action: sin try/catch la excepción llega al
        // error boundary y se pierde lo tipeado. Se muestra el banner genérico.
        setErrors({ fieldErrors: {}, banner: UNEXPECTED_AUTH_ERROR });
        return;
      }
      if (result.ok) {
        router.push("/login?recovered=1");
        return;
      }
      if (result.error.code === "validation") {
        setErrors({
          fieldErrors: actionFieldErrors(
            result.error.fieldErrors,
          ) as RecoverFormState["fieldErrors"],
          banner: null,
        });
        return;
      }
      if (result.error.code === "rate_limited") {
        setErrors({
          fieldErrors: {},
          banner: rateLimitMessage(result.error.retryAfterMs),
        });
        return;
      }
      if (result.error.code === "invalid_credentials") {
        setErrors({
          fieldErrors: {},
          banner: authErrorMessage("invalid_credentials", RECOVERY_OVERRIDES),
        });
        return;
      }
      setErrors({ fieldErrors: {}, banner: UNEXPECTED_AUTH_ERROR });
    });
  }

  return (
    <form
      className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-6"
      onSubmit={handleSubmit}
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold text-fg">Recuperar cuenta</h2>
        <p className="text-sm text-muted">
          Usá tu frase de recuperación para setear una contraseña nueva.
        </p>
      </div>

      {errors.banner !== null && (
        <FormErrorBanner>{errors.banner}</FormErrorBanner>
      )}

      <TextField
        id="email"
        name="email"
        label="Email"
        type="email"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        required
        error={errors.fieldErrors.email}
      />

      <div className="flex flex-col gap-1.5">
        <TextAreaField
          id="phrase"
          name="phrase"
          label="Frase de recuperación"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          placeholder="palabra-palabra-… (12 palabras)"
          error={errors.fieldErrors.phrase}
        />
        <p className="text-xs text-faint">{PHRASE_HINT}</p>
      </div>

      <div className="relative flex flex-col gap-1.5">
        <TextField
          id="newPassword"
          name="newPassword"
          label="Nueva contraseña"
          type={showPassword ? "text" : "password"}
          autoComplete="new-password"
          required
          error={errors.fieldErrors.newPassword}
        />
        <button
          type="button"
          onClick={() => setShowPassword((value) => !value)}
          className="absolute right-2 top-8 text-sm font-medium text-muted underline underline-offset-2 hover:text-fg"
        >
          {showPassword ? "Ocultar" : "Mostrar"}
        </button>
      </div>

      <SubmitButton pending={pending} pendingLabel="Recuperando…">
        Recuperar cuenta
      </SubmitButton>

      <p className="text-center text-sm text-muted">
        ¿Recordaste la contraseña?{" "}
        <a
          href="/login"
          className="font-medium text-accent underline underline-offset-2 hover:text-fg"
        >
          Volvé al login
        </a>
      </p>
    </form>
  );
}
