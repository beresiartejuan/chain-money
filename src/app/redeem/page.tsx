import type { Metadata } from "next";
import { SessionExpired } from "@/app/_components/session-expired";
import { getCurrentUser } from "@/server/auth/session";
import { RedeemForm } from "./redeem-form";

/** T078 — /redeem: canje de tokens de acceso (ruta privada). */
export const metadata: Metadata = {
  title: "Canjear token",
};

export default async function RedeemPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // El proxy ya manda a /login sin cookie de sesión (chequeo barato); esta
  // es la validación real contra la DB. Con una cookie vencida NO se puede
  // redirigir a /login: el proxy ve la cookie y devuelve al dashboard
  // (loop). `SessionExpired` la borra antes de ir a /login. La action
  // vuelve a chequear la sesión por su cuenta.
  const user = await getCurrentUser();
  if (user === null) {
    // Conserva el query (p. ej. un link de invitación `?token=…`) para que
    // sobreviva al paso por el login.
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(await searchParams)) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item !== undefined) {
          query.append(key, item);
        }
      }
    }
    const qs = query.toString();
    return (
      <SessionExpired returnTo={qs === "" ? "/redeem" : `/redeem?${qs}`} />
    );
  }

  return (
    // Mismo espíritu que el layout `(auth)`: card centrada en pantalla
    // completa.
    <div className="flex min-h-full flex-1 flex-col items-center justify-center bg-canvas px-4 py-16">
      <div className="w-full max-w-sm">
        <RedeemForm />
      </div>
    </div>
  );
}
