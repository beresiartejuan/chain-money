import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { connection } from "next/server";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  // Base de las URLs absolutas de `opengraph-image` / `twitter-image`.
  metadataBase: new URL("https://chainmoney.beresiarte.xyz"),
  title: {
    default: "Chain Money",
    template: "%s · Chain Money",
  },
  description:
    "Registro de movimientos de dinero en alcancías compartidas, con historial inmutable y tokens de acceso de un solo uso.",
  twitter: { card: "summary_large_image" },
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // La CSP lleva un nonce por request (src/proxy.ts): todas las páginas deben
  // renderizarse por request para que Next lo aplique a sus scripts inline.
  await connection();
  return (
    <html
      lang="es"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
