import { avatarDataUri, resolveAvatar } from "@/lib/avatar";

/**
 * Avatar del usuario (DiceBear, ver `@/lib/avatar`): SVG determinista armado
 * a partir del estilo + texto que eligió, o de su nombre si no eligió nada.
 * Decorativo (`alt=""`): el nombre siempre va escrito al lado. Se renderiza
 * como `<img>` con data URI: no hace requests ni ejecuta scripts del SVG.
 *
 * `size` es el tamaño del SVG generado (px): conviene ~2x el tamaño en
 * pantalla para que se vea nítido en pantallas de alta densidad.
 */
export function UserAvatar({
  user,
  className = "h-8 w-8",
  size = 64,
}: {
  user: { name: string; avatarStyle: string | null; avatarSeed: string | null };
  className?: string;
  size?: number;
}) {
  const { style, seed } = resolveAvatar(user);
  return (
    // biome-ignore lint/performance/noImgElement: data URI local, no hay nada que optimizar con next/image
    <img
      alt=""
      className={`shrink-0 rounded-full border border-accent/30 bg-accent-dim object-cover ${className}`}
      height={size}
      src={avatarDataUri(style, seed, size)}
      width={size}
    />
  );
}
