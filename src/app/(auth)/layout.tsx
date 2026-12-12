import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { PiggyMark } from "@/app/_components/piggy-mark";

/**
 * Layout compartido por las páginas de auth (T037/T038/T039): route group
 * `(auth)`, sin efecto en la URL. Card centrada en pantalla completa.
 */
export const metadata: Metadata = {
  title: "Chain Money",
  description: "Alcancías de ahorro compartidas",
};

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col items-center justify-center bg-canvas px-4 py-16">
      <div className="w-full max-w-sm">
        <Link
          className="mb-8 flex items-center justify-center gap-2.5"
          href="/"
        >
          <PiggyMark />
          <span className="text-xl font-semibold tracking-tight text-fg">
            Chain Money
          </span>
        </Link>
        {children}
      </div>
    </div>
  );
}
