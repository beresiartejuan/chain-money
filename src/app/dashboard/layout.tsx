import Link from "next/link";
import { LogoutButton } from "@/app/_components/logout-button";
import { PiggyMark } from "@/app/_components/piggy-mark";

/**
 * Layout de las rutas privadas `/dashboard/**`: barra superior con la marca
 * (vuelve al dashboard) y "Cerrar sesión". Server Component: la sesión la
 * resuelve cada page (el proxy solo mira la presencia de la cookie).
 */
export default function DashboardLayout({
  children,
}: LayoutProps<"/dashboard">) {
  return (
    <div className="flex min-h-full flex-1 flex-col bg-canvas">
      <header className="sticky top-0 z-20 border-b border-rowline bg-canvas/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-3xl items-center justify-between px-4">
          <Link className="flex items-center gap-2.5" href="/dashboard">
            <PiggyMark className="h-7 w-7" />
            <span className="text-base font-semibold tracking-tight text-fg">
              Chain Money
            </span>
          </Link>
          <nav className="flex items-center gap-1">
            <Link
              className="rounded-md px-2.5 py-1.5 text-sm font-medium text-muted transition-colors hover:bg-elevated hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              href="/dashboard/account"
            >
              Mi cuenta
            </Link>
            <LogoutButton />
          </nav>
        </div>
      </header>
      {children}
    </div>
  );
}
