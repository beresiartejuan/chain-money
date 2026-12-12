/**
 * Isotipo de marca: chanchito rosado sobre tile verde-agua (el de
 * `docs/images/hero.png` y el README). Server-safe y sin estado; lo usan la
 * landing, el layout de auth y el header del dashboard. `className` define
 * tamaño y forma del tile (default `h-8 w-8`, `rounded-lg`).
 */
export function PiggyMark({ className }: { className?: string }) {
  return (
    <span
      className={`flex items-center justify-center rounded-lg bg-gradient-to-b from-[#34e0a1] to-[#26b07f] shadow-[0_0_16px_rgba(46,225,155,0.35)] ${className ?? "h-8 w-8"}`}
    >
      <svg
        viewBox="0 0 26 26"
        fill="none"
        className="h-3/5 w-3/5"
        aria-hidden="true"
      >
        <ellipse cx="13.8" cy="14.4" rx="6.9" ry="5.7" fill="#f8a9c0" />
        <path d="M16.9 9.1c1.4-1 3-.5 3.4.5.3 1-.5 2-1.8 2.2" fill="#f8a9c0" />
        <path
          d="M20.4 12.6c1.2.5 1.3 1.9.3 2.4"
          stroke="#ef8fb0"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path
          d="M10.6 18.4v2M16.6 18.4v2"
          stroke="#ef8fb0"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        <ellipse cx="7.7" cy="14.9" rx="2.1" ry="1.7" fill="#ef8fb0" />
        <path
          d="M7.1 14.6v.9M8.3 14.6v.9"
          stroke="#c25e7e"
          strokeWidth="0.9"
          strokeLinecap="round"
        />
        <path
          d="M12 8.4h4.4"
          stroke="#c25e7e"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <circle cx="11.2" cy="12.4" r="0.8" fill="#c25e7e" />
      </svg>
    </span>
  );
}
