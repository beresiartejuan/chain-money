import type { Metadata } from "next";
import { Suspense } from "react";

import { LoginForm } from "./login-form";

/** /login: login con errores genéricos + banner post-recovery. */
export const metadata: Metadata = {
  title: "Iniciar sesión",
};

export default function LoginPage() {
  return (
    // `LoginForm` usa `useSearchParams` (param `next` del proxy y `recovered`
    // de la recuperación): envuelto en Suspense para poder prerenderizar la página.
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
