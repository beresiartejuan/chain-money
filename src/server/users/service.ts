import { eq } from "drizzle-orm";
import type { db as appDb } from "@/db";
import { users } from "@/db/schema";
import {
  AVATAR_SEED_MESSAGE,
  AVATAR_STYLE_MESSAGE,
  type AvatarStyleId,
  isAvatarStyleId,
  normalizeAvatarSeed,
} from "@/lib/avatar";
import { NotFoundError, ValidationError } from "@/server/errors";

type Db = typeof appDb;

export type UpdateAvatarResult = {
  avatarStyle: AvatarStyleId;
  avatarSeed: string;
};

/**
 * Guarda el avatar DiceBear del usuario (estilo de la lista cerrada + texto
 * semilla). `input` llega de una Server Action (cualquier cosa puede venir
 * del cliente), así que se valida en runtime y los errores salen como
 * `ValidationError` con mensajes por campo (`style`, `seed`).
 */
export async function updateAvatar(
  db: Db,
  userId: string,
  input: unknown,
): Promise<UpdateAvatarResult> {
  const raw =
    typeof input === "object" && input !== null
      ? (input as Record<string, unknown>)
      : {};
  const fieldErrors: Record<string, string[]> = {};

  const style = raw.style;
  if (!isAvatarStyleId(style)) {
    fieldErrors.style = [AVATAR_STYLE_MESSAGE];
  }
  const seed = normalizeAvatarSeed(raw.seed);
  if (seed === null) {
    fieldErrors.seed = [AVATAR_SEED_MESSAGE];
  }
  if (!isAvatarStyleId(style) || seed === null) {
    throw new ValidationError(fieldErrors);
  }

  const updated = await db
    .update(users)
    .set({ avatarStyle: style, avatarSeed: seed, updatedAt: Date.now() })
    .where(eq(users.id, userId))
    .returning({ id: users.id });
  if (updated.length === 0) {
    throw new NotFoundError();
  }
  return { avatarStyle: style, avatarSeed: seed };
}
