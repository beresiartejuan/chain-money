"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";
import {
  FormErrorBanner,
  FormSuccessBanner,
  SubmitButton,
  TextField,
} from "@/app/(auth)/_components/form-fields";
import {
  actionFieldErrors,
  safeInternalPath,
  zodFieldErrors,
} from "@/app/(auth)/_lib/forms";
import {
  authErrorMessage,
  rateLimitMessage,
  UNEXPECTED_AUTH_ERROR,
} from "@/lib/ui/auth-messages";
import { type LoginInput, loginSchema } from "@/lib/validation/auth";
import { type AuthActionResult, login } from "@/server/auth/actions";

/**
 * T038 — Formulario de login.
 *
 * - Validación client con `loginSchema` (mensajes por campo).
 * - `invalid_credentials` → un único banner genérico: nunca se distingue si
 *   falló el email o el password.
 * - `rate_limited` → mensaje con la espera (`retryAfterMs` de la action).
 * - Query param `next` (lo setea el middleware en T040): tras loguear,
 *   redirige a esa ruta interna; los destinos no seguros caen en
 *   `/dashboard`.
 */

type LoginFormState = {
  fieldErrors: Partial<Record<keyof LoginInput, string>>;
  banner: string | null;
};

const INITIAL_STATE: LoginFormState = { fieldErrors: {}, banner: null };

/** Mensaje de confirmación que muestra /login tras un recovery exitoso. */
const RECOVERED_BANNER =
  "Tu contraseña se actualizó. Iniciá sesión con la nueva.";

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<LoginFormState>(INITIAL_STATE);
  const [recovered, setRecovered] = useState(
    searchParams.get("recovered") === "1",
  );

  const nextPath = safeInternalPath(searchParams.get("next"), "/dashboard");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    // `onSubmit` en vez de `action`: con `action`, React resetea el form
    // nativo tras cada envío y se borraban email y contraseña aun con error.
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      const input = {
        email: String(formData.get("email") ?? ""),
        password: String(formData.get("password") ?? ""),
      };

      const parsed = loginSchema.safeParse(input);
      if (!parsed.success) {
        setErrors({
          fieldErrors: zodFieldErrors(
            parsed.error,
          ) as LoginFormState["fieldErrors"],
          banner: null,
        });
        return;
      }
      setErrors(INITIAL_STATE);
      setRecovered(false);

      let result: AuthActionResult;
      try {
        result = await login(parsed.data);
      } catch {
        // Red caída o 500 de la action: sin esto la excepción llega al error
        // boundary y se pierde lo tipeado. Se muestra el banner genérico.
        setErrors({ fieldErrors: {}, banner: UNEXPECTED_AUTH_ERROR });
        return;
      }
      if (result.ok) {
        router.push(nextPath);
        return;
      }
      if (result.error.code === "validation") {
        setErrors({
          fieldErrors: actionFieldErrors(
            result.error.fieldErrors,
          ) as LoginFormState["fieldErrors"],
          banner: null,
        });
        return;
      }
      // `ActionError` es una unión cerrada: tras descartar `validation` solo
      // quedan `rate_limited` (con `retryAfterMs`), `invalid_credentials` y
      // `email_taken` (que `login` no devuelve; cae en el genérico).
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
          banner: authErrorMessage("invalid_credentials"),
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
        <h2 className="text-lg font-semibold text-fg">Iniciar sesión</h2>
        <p className="text-sm text-muted">Entrá con tu email y contraseña.</p>
      </div>

      {recovered && <FormSuccessBanner>{RECOVERED_BANNER}</FormSuccessBanner>}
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
      <TextField
        id="password"
        name="password"
        label="Contraseña"
        type="password"
        autoComplete="current-password"
        required
        error={errors.fieldErrors.password}
      />

      <SubmitButton pending={pending} pendingLabel="Ingresando…">
        Iniciar sesión
      </SubmitButton>

      <p className="text-center text-sm text-muted">
        ¿No tenés cuenta?{" "}
        <Link
          href="/register"
          className="font-medium text-accent underline underline-offset-2 hover:text-fg"
        >
          Creá una
        </Link>
      </p>
      <p className="text-center text-sm text-muted">
        ¿Olvidaste tu contraseña?{" "}
        <Link
          href="/recover"
          className="font-medium text-accent underline underline-offset-2 hover:text-fg"
        >
          Recuperá tu cuenta
        </Link>
      </p>
    </form>
  );
}
