/** Círculo con la inicial del usuario (decorativo: el nombre va al lado). */
export function UserAvatar({
  name,
  className = "h-8 w-8 text-sm",
}: {
  name: string;
  className?: string;
}) {
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? "?";
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full border border-accent/30 bg-accent-dim font-semibold text-accent ${className}`}
    >
      {initial}
    </span>
  );
}
