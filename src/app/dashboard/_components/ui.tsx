import type { MouseEventHandler, ReactNode } from "react";

/**
 * Componentes de UI reutilizables del dashboard (T069). Server-safe (sin
 * estado ni handlers propios): el caller decide qué acciones renderiza
 * dentro de la card (T071: el botón de renombrar solo para owner). Usa los
 * tokens de marca de `globals.css` (tema verde-negro de la landing, T103b).
 */

/**
 * Card contenedora de superficie elevada, compartida con los formularios.
 * `className` suma clases (ej. `relative` + hover en las cards clickeables);
 * no pisa la base, así que solo conviene pasar utilidades que no choquen con
 * ella (posición, transiciones, estados).
 */
export function Card({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col gap-3 rounded-xl border border-line bg-surface p-5${className ? ` ${className}` : ""}`}
    >
      {children}
    </div>
  );
}

type ButtonProps = {
  children: ReactNode;
  "aria-label"?: string;
  className?: string;
  disabled?: boolean;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  type?: "button" | "submit";
};

/** Botón secundario compacto (acciones sobre una card, ej. cargar más). */
export function SmallButton({
  children,
  className,
  ...buttonProps
}: ButtonProps) {
  return (
    <button
      type="button"
      className={`rounded-md border border-line bg-elevated px-3 py-1.5 text-sm font-medium text-muted transition-colors hover:border-accent/40 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60${className ? ` ${className}` : ""}`}
      {...buttonProps}
    >
      {children}
    </button>
  );
}

/**
 * Botón "fantasma" compacto: sin borde ni fondo hasta el hover, para
 * acciones secundarias que no deben competir con el contenido (ej.
 * "Renombrar" en la card). `icon` es decorativo (`aria-hidden` lo pone el
 * caller en el SVG); si el botón es solo icono, pasar `aria-label`.
 */
export function GhostButton({
  children,
  className,
  icon,
  ...buttonProps
}: ButtonProps & { icon?: ReactNode }) {
  return (
    <button
      type="button"
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-elevated hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60${className ? ` ${className}` : ""}`}
      {...buttonProps}
    >
      {icon}
      {children}
    </button>
  );
}

/** Botón primario compacto (CTA principal, ej. crear alcancía). */
export function PrimaryButton({
  children,
  className,
  ...buttonProps
}: ButtonProps) {
  return (
    <button
      type="button"
      className={`rounded-md bg-accent px-4 py-2 text-sm font-semibold text-black transition-shadow hover:shadow-[0_0_16px_rgba(46,225,155,0.35)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60${className ? ` ${className}` : ""}`}
      {...buttonProps}
    >
      {children}
    </button>
  );
}

/** Badge informativo compacto (ej. "Compartida"). */
export function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-full border border-line bg-elevated px-2 py-0.5 text-xs font-medium text-muted">
      {children}
    </span>
  );
}

/**
 * Chip de moneda (código ISO en mono, ej. "USD"): identifica la moneda de
 * una alcancía sin competir con el balance, que es lo que se lee primero.
 */
export function CurrencyChip({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-md border border-line bg-elevated px-1.5 py-0.5 font-mono text-[11px] font-medium tracking-wider text-muted">
      {children}
    </span>
  );
}

/**
 * Etiqueta en mono mayúsculas de la landing ("libro contable"): rótulo
 * chico sobre un valor (ej. "Balance"). `className` permite cambiar el color
 * (por defecto `text-faint`).
 */
export function Kicker({
  children,
  className = "text-faint",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      className={`font-mono text-[11px] tracking-[0.22em] uppercase ${className}`}
    >
      {children}
    </p>
  );
}
