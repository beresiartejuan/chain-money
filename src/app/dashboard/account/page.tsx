import type { Metadata } from "next";
import { SessionExpired } from "@/app/_components/session-expired";
import { getCurrentUser } from "@/server/auth/session";
import { RevealRecoveryPhrase } from "../_components/reveal-recovery-phrase";

export const metadata: Metadata = { title: "Mi cuenta" };

/**
 * /dashboard/account — ajustes de cuenta. Hoy: revelar la frase de
 * recuperación (la action exige sesión y aplica rate limit + auditoría).
 */
export default async function AccountPage() {
  const user = await getCurrentUser();
  if (user === null) {
    return <SessionExpired returnTo="/dashboard/account" />;
  }
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8">
      <h1 className="text-2xl font-semibold tracking-tight text-fg">
        Mi cuenta
      </h1>
      <RevealRecoveryPhrase />
    </main>
  );
}
