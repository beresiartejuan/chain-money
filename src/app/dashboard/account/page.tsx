import type { Metadata } from "next";
import Link from "next/link";
import { LogoutButton } from "@/app/_components/logout-button";
import { SessionExpired } from "@/app/_components/session-expired";
import { UserAvatar } from "@/app/_components/user-avatar";
import { db } from "@/db";
import { resolveAvatar } from "@/lib/avatar";
import { getCurrentUser } from "@/server/auth/session";
import { listBoxes } from "@/server/boxes/service";
import { AvatarEditor } from "../_components/avatar-editor";
import { RevealRecoveryPhrase } from "../_components/reveal-recovery-phrase";
import { Card } from "../_components/ui";

export const metadata: Metadata = { title: "Mi cuenta" };

/** "12 de diciembre de 2026" — se renderiza solo en el server (sin hidratar). */
function formatMemberSince(ms: number): string {
  return new Date(ms).toLocaleDateString("es-AR", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
    year: "numeric",
  });
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-1 flex-col gap-0.5 rounded-lg border border-rowline bg-elevated px-3 py-2.5">
      <span className="font-mono text-xl font-semibold text-fg">{value}</span>
      <span className="text-xs text-muted">{label}</span>
    </div>
  );
}

/**
 * /dashboard/account — perfil (nombre, email, alta), resumen de alcancías,
 * frase de recuperación (la action exige sesión y aplica rate limit +
 * auditoría) y cierre de sesión.
 */
export default async function AccountPage() {
  const user = await getCurrentUser();
  if (user === null) {
    return <SessionExpired returnTo="/dashboard/account" />;
  }
  const { own, shared } = await listBoxes(db, user.id);
  const avatar = resolveAvatar(user);

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-4 py-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">
          Mi cuenta
        </h1>
        <Link
          className="w-fit text-sm text-muted transition-colors hover:text-fg"
          href="/dashboard"
        >
          ← Volver a tus alcancías
        </Link>
      </div>

      <Card>
        <div className="flex items-center gap-4">
          <UserAvatar className="h-14 w-14" size={112} user={user} />
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-lg font-semibold text-fg">
              {user.name}
            </span>
            <span className="truncate text-sm text-muted">{user.email}</span>
            <span className="text-xs text-faint">
              Miembro desde {formatMemberSince(user.createdAt)}
            </span>
          </div>
        </div>
        <div className="flex gap-3">
          <Stat label="Alcancías propias" value={own.length} />
          <Stat label="Compartidas conmigo" value={shared.length} />
        </div>
      </Card>

      <AvatarEditor initialSeed={avatar.seed} initialStyle={avatar.style} />

      <RevealRecoveryPhrase />

      <Card>
        <h2 className="text-lg font-semibold text-fg">Sesión</h2>
        <p className="text-sm text-muted">
          Cerrá la sesión en este dispositivo. Para volver a entrar vas a
          necesitar tu email y tu contraseña.
        </p>
        <div>
          <LogoutButton variant="card" />
        </div>
      </Card>
    </main>
  );
}
