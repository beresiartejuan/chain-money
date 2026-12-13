import Link from "next/link";
import { LogoutButton } from "@/app/_components/logout-button";
import { PiggyMark } from "@/app/_components/piggy-mark";
import { UserAvatar } from "@/app/_components/user-avatar";
import { getCurrentUser } from "@/server/auth/session";

/**
 * Layout de las rutas privadas `/dashboard/**`: barra superior con la marca
 * (vuelve al dashboard), el usuario logueado (lleva a "Mi cuenta") y "Cerrar
 * sesión". Con cookie vencida `getCurrentUser` da null: se omite el chip y
 * cada page muestra `SessionExpired` (el proxy solo mira la presencia de la
 * cookie). `getCurrentUser` está cacheado por request, no suma consultas.
 */
export default async function DashboardLayout({
  children,
}: LayoutProps<"/dashboard">) {
  const user = await getCurrentUser();
  return (
    <div className="flex min-h-full flex-1 flex-col bg-canvas">
      <header className="sticky top-0 z-20 border-b border-rowline bg-canvas/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-3xl items-center justify-between gap-3 px-4">
          <Link className="flex items-center gap-2.5" href="/dashboard">
            <PiggyMark className="h-7 w-7" />
            <span className="text-base font-semibold tracking-tight text-fg">
              Chain Money
            </span>
          </Link>
          <nav className="flex items-center gap-2">
            {user !== null && (
              <Link
                className="flex items-center gap-2 rounded-md py-1 pr-2 pl-1 text-sm font-medium text-fg transition-colors hover:bg-elevated focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                href="/dashboard/account"
                title="Mi cuenta"
              >
                <UserAvatar name={user.name} />
                <span className="hidden max-w-[10rem] truncate sm:inline">
                  {user.name}
                </span>
                <span className="sr-only sm:hidden">Mi cuenta</span>
              </Link>
            )}
            <LogoutButton />
          </nav>
        </div>
      </header>
      {children}
    </div>
  );
}
