import "server-only";
import { createHash } from "node:crypto";
import { and, eq, gt, lte } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import { type Session, sessions, type User, users } from "@/db/schema";
import { encrypt } from "@/lib/crypto/aead";
import { hashPassword, verifyPassword } from "@/lib/crypto/password";
import { generateAccessToken } from "@/lib/crypto/token";
import { newId } from "@/lib/ids";
import { generateRecoveryPhrase, parseRecoveryPhrase } from "@/lib/recovery";
import {
  type LoginInput,
  loginSchema,
  type RegisterInput,
  registerSchema,
} from "@/lib/validation/auth";
import { SESSION_TTL_MS } from "@/server/auth/cookies";
import {
  EmailTakenError,
  InvalidCredentialsError,
  RateLimitError,
  toFieldErrors,
  ValidationError,
} from "@/server/errors";
import { checkRateLimit } from "@/server/rate-limit";
import { RATE_LIMITS, rateLimitKey } from "@/server/rate-limits";

/**
 * Lógica de negocio de auth, pura respecto al request: cada función recibe la
 * db por parámetro y no toca cookies (`next/headers`) ni nada del runtime de
 * Next. Así es testeable con una DB real y reutilizable desde actions, Route
 * Handlers o jobs. `actions.ts` es la capa delgada que valida y setea la
 * cookie.
 */

/** Tipo de db esperado por el service: lo que produce `drizzle()` libsql. */
type Db = LibSQLDatabase;

/**
 * Hash fijo de un password dummy, precalculado una vez (lazy) con
 * `hashPassword`. Cuando el email no existe, el login corre `verifyPassword`
 * contra este hash con el mismo coste scrypt que un intento real: la respuesta
 * tarda lo mismo exista o no la cuenta, y no se filtran emails por timing.
 * Los errores de login son genéricos (ver `InvalidCredentialsError`).
 */
let dummyHashPromise: Promise<string> | null = null;

async function getDummyHash(): Promise<string> {
  dummyHashPromise ??= hashPassword("timing-equalizer-dummy-password");
  return dummyHashPromise;
}

/**
 * Recorre la cadena de `cause` buscando la violación UNIQUE de `users.email`:
 * drizzle envuelve los errores de query en `DrizzleQueryError`, cuyo `cause`
 * es el error del driver libSQL con `code` `SQLITE_CONSTRAINT_UNIQUE` (o el
 * genérico `SQLITE_CONSTRAINT`) y mensaje `UNIQUE constraint failed:
 * users.email`. Se exige el nombre de la columna para no confundir otras
 * violaciones (p. ej. una colisión de `id`) con un email ya registrado.
 */
function isEmailUniqueViolation(error: unknown): boolean {
  for (
    let current: unknown = error;
    current instanceof Error;
    current = current.cause
  ) {
    const code = (current as { code?: unknown }).code;
    if (
      (code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT") &&
      (current.message.includes("UNIQUE constraint failed: users.email") ||
        current.message.includes("users_email_lower_unique"))
    ) {
      return true;
    }
  }
  return false;
}

/** Resultado de registrar: el usuario creado y su sesión ya activa. */
export type AuthSuccess = {
  user: User;
  session: Session;
  /**
   * Token crudo de la sesión recién creada: la action lo setea en la cookie
   * httpOnly dentro del mismo request y nunca lo persiste ni lo loguea.
   */
  sessionToken: string;
};

/**
 * Resultado de registrar con la frase de recuperación incluida: el usuario
 * creado, su sesión ya activa y la frase **cruda**, que la action devuelve a
 * la UI una sola vez (post-registro). Nunca se persiste la frase en claro ni
 * se vuelve a obtener sin auth.
 */
export type RegisterSuccess = {
  user: User;
  session: Session;
  /**
   * Token crudo de la sesión recién creada (para la cookie httpOnly, una
   * sola vez dentro del request; nunca persistido ni logueado).
   */
  sessionToken: string;
  /** Frase de recuperación cruda (12 palabras, minúsculas, separadas por `-`). */
  recoveryPhrase: string;
};

/**
 * Normaliza una frase de recuperación recién generada para hashear/encriptar:
 * minúsculas + trim de extremos. Es la misma normalización que aplicará la
 * verificación al revelar la frase, así que el hash siempre coincide.
 */
function normalizePhrase(phrase: string): string {
  const parsed = parseRecoveryPhrase(phrase);
  if (!parsed) {
    throw new Error("Recovery phrase generated is invalid");
  }
  return parsed.join("-");
}

/**
 * Registra un usuario: valida, garantiza email único, guarda el password
 * hasheado (scrypt; el password plano nunca llega a la DB), genera la frase
 * de recuperación y crea una sesión activa.
 *
 * La frase se genera aquí y se persiste sin texto plano:
 * - `recoveryPhraseHash`: SHA-256 hex de la frase normalizada (lowercase).
 * - `recoveryPhraseEncrypted`: AES-256-GCM (`encrypt`) de la frase
 *   normalizada, con la key de 32 bytes que recibe por parámetro.
 *
 * La frase cruda se devuelve una única vez en `RegisterSuccess.recoveryPhrase`
 * para que la UI la muestre en el registro; luego no hay forma de leerla sin
 * autenticación. Nunca se loguea.
 *
 * @throws ValidationError si la entrada no pasa `registerSchema`.
 * @throws EmailTakenError si el email ya tiene una cuenta.
 * @throws AeadError si `encryptionKey` no es un Buffer de 32 bytes.
 */
export async function registerUser(
  db: Db,
  input: unknown,
  encryptionKey: Buffer,
): Promise<RegisterSuccess> {
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError(toFieldErrors(parsed.error));
  }
  const data: RegisterInput = parsed.data;

  // Chequeo explícito de unicidad para dar el error de dominio
  // `email_taken` sin pagar el hash scrypt. No es atómico: la carrera entre
  // este select y el insert la cierra el UNIQUE de `users.email` (ver abajo).
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, data.email))
    .limit(1);
  if (existing.length > 0) {
    throw new EmailTakenError();
  }

  // Frase de recuperación: se genera una vez, se hashea y se encripta, y el
  // texto crudo se descarta al salir de este scope (nunca se persiste ni se
  // loguea; solo viaja en el valor de retorno de esta función).
  const recoveryPhrase = normalizePhrase(generateRecoveryPhrase());
  const recoveryPhraseHash = createHash("sha256")
    .update(recoveryPhrase, "utf8")
    .digest("hex");
  const recoveryPhraseEncrypted = encrypt(recoveryPhrase, encryptionKey);

  const passwordHash = await hashPassword(data.password);
  const userId = newId();

  // El chequeo previo no cierra la carrera: dos registros simultáneos con el
  // mismo email pasan ambos el select y el segundo INSERT choca con el UNIQUE
  // de `users.email`. Esa violación es la misma respuesta de dominio que el
  // chequeo previo (`email_taken`), no un 500.
  try {
    await db.insert(users).values({
      id: userId,
      email: data.email,
      passwordHash,
      name: data.name,
      recoveryPhraseEncrypted,
      recoveryPhraseHash,
    });
  } catch (error) {
    if (isEmailUniqueViolation(error)) {
      throw new EmailTakenError();
    }
    throw error;
  }

  const created = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const user = created[0];
  if (!user) {
    throw new Error("User not found right after insert");
  }

  const { token, row: session } = await createSessionRow(db, userId);
  return { user, session, sessionToken: token, recoveryPhrase };
}

/**
 * Autentica con email + password y crea una sesión activa.
 *
 * Flujo: validación → rate limit por email → lookup → verificación del
 * password → creación de sesión.
 *
 * Rate limit: 5 intentos por minuto por email, key
 * `login:{email}`. El check corre ANTES del lookup y la key usa la MISMA
 * normalización del email que el lookup: `loginSchema` recorta y pasa a
 * minúsculas (email case-insensitive), así que el email validado se usa tal
 * cual en ambos lugares.
 *
 * Decisión sobre el contador (ventana fija): todo intento que llega al check
 * con cupo disponible **incrementa el contador**, independientemente de que el
 * login luego acierte o falle; los que llegan con la ventana agotada no suman
 * ni la estiran (semántica de `checkRateLimit`). En particular, el login
 * exitoso **NO resetea** el contador: resetearlo regalaría un oráculo de
 * enumeración de passwords (acertar limpiaría el cupo de la key y delataría
 * el acierto ante quien sondee la misma key). El cupo se recobra solo al
 * vencer la ventana. El estado vive en memoria por proceso (limitación
 * conocida del MVP, documentada en `rate-limit.ts`).
 *
 * Email inexistente y password incorrecto devuelven exactamente el mismo
 * error (`invalid_credentials`): no se revela cuál falló. Cuando el email no
 * existe, corre un `verifyPassword` dummy con el mismo coste scrypt para
 * emparejar el timing.
 *
 * @throws ValidationError si la entrada no pasa `loginSchema` (antes del
 *   rate limit: un input malformado no consume cupo, igual que en recovery).
 * @throws RateLimitError si el email agotó sus 5 intentos en la ventana de
 *   60s, con `retryAfterMs` para que la UI muestre la espera.
 * @throws InvalidCredentialsError si el email no existe o el password falla.
 */
export async function loginUser(db: Db, input: unknown): Promise<AuthSuccess> {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError(toFieldErrors(parsed.error));
  }
  const data: LoginInput = parsed.data;

  // Rate limit por email, antes del lookup: el contador corre aunque el
  // email no exista (igual que `recoverAccount`). El intento consume cupo
  // venga o no el login; NO se resetea en éxito (el cupo se recobra solo
  // al vencer la ventana).
  const limit = await checkRateLimit(
    db,
    rateLimitKey("login", data.email),
    RATE_LIMITS.login.limit,
    RATE_LIMITS.login.windowMs,
  );
  if (!limit.allowed) {
    throw new RateLimitError(limit.retryAfterMs);
  }

  const found = await db
    .select({ user: users })
    .from(users)
    .where(eq(users.email, data.email))
    .limit(1);
  const user = found[0]?.user;

  const passwordOk = user
    ? await verifyPassword(data.password, user.passwordHash)
    : await verifyPassword(data.password, await getDummyHash());

  if (!user || !passwordOk) {
    throw new InvalidCredentialsError();
  }

  const { token, row: session } = await createSessionRow(db, user.id);
  return { user, session, sessionToken: token };
}

/** Resultado de crear una sesión: token crudo (uso interno) + fila creada. */
export type CreateSessionResult = {
  /** Token crudo. Solo para setear la cookie en el mismo request; nunca persistir. */
  token: string;
  /** Hash SHA-256 del token, igual a `sessions.id`. */
  tokenHash: string;
  /** Fila de sesión creada, tal como quedó en la DB. */
  row: Session;
};

/**
 * Fracción de creaciones de sesión que disparan la limpieza oportunista de
 * sesiones vencidas. Con ~5% el costo amortizado es un DELETE indexado cada
 * ~20 logins, y la tabla no crece sin límite aunque nadie vuelva a usar sus
 * cookies.
 */
export const SESSION_PURGE_SAMPLE_RATE = 0.05;

/**
 * Borra las sesiones vencidas (`expiresAt <= now`, mismo criterio que
 * `resolveSessionUser`: vencida = no autentica) y devuelve cuántas filas
 * borró. Usa `sessions_expires_at_idx`, así que el costo es proporcional a lo
 * que se borra, no al tamaño de la tabla.
 *
 * Lanza si la DB falla: quien la llama decide si eso es fatal. Para la
 * limpieza oportunista usar `purgeExpiredSessionsSafely`.
 */
export async function purgeExpiredSessions(
  db: Db,
  now: number,
): Promise<number> {
  const deleted = await db
    .delete(sessions)
    .where(lte(sessions.expiresAt, now))
    .returning({ id: sessions.id });
  return deleted.length;
}

/**
 * Variante para la limpieza oportunista: nunca rechaza. Si el DELETE falla
 * (p. ej. SQLITE_BUSY) loguea un warning y devuelve 0; la sesión que
 * disparó la purga ya quedó creada y el login sigue su curso. La siguiente
 * creación (5% de chances) reintenta.
 */
export async function purgeExpiredSessionsSafely(
  db: Db,
  now: number,
): Promise<number> {
  try {
    return await purgeExpiredSessions(db, now);
  } catch (error) {
    console.warn(
      "[auth] la limpieza de sesiones vencidas falló; el login no se ve afectado:",
      error,
    );
    return 0;
  }
}

/**
 * Crea una fila de sesión para `userId` y devuelve el token crudo. La DB
 * guarda el hash SHA-256 del token (id de la fila), nunca el token en claro.
 * Expira a `now + SESSION_TTL_MS` (30 días).
 *
 * Tras insertar la fila, con probabilidad `SESSION_PURGE_SAMPLE_RATE` dispara
 * `purgeExpiredSessionsSafely` SIN await: el login no paga la latencia del
 * DELETE y, si falla, no falla el login. Es el único punto de creación de
 * sesiones (login y registro pasan por aquí), así que la purga corre siempre
 * después de la verificación de credenciales.
 *
 * @throws Error si `userId` no existe (FK violation del insert).
 */
export async function createSessionRow(
  db: Db,
  userId: string,
): Promise<CreateSessionResult> {
  const token = generateAccessToken();
  const now = Date.now();

  const inserted = await db
    .insert(sessions)
    .values({
      id: token.hash,
      userId,
      expiresAt: now + SESSION_TTL_MS,
      createdAt: now,
    })
    .returning();

  const row = inserted[0];
  if (!row) {
    throw new Error("Failed to insert session");
  }

  if (Math.random() < SESSION_PURGE_SAMPLE_RATE) {
    void purgeExpiredSessionsSafely(db, now);
  }

  return { token: token.token, tokenHash: token.hash, row };
}

/**
 * Cierra la sesión cuyo id es `sessionTokenHash`: borra la fila por el hash
 * del token (nunca hay token crudo en DB). Idempotente: si la fila no existe,
 * no falla.
 */
export async function logoutSession(
  db: Db,
  sessionTokenHash: string,
): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, sessionTokenHash));
}

/**
 * Resuelve el usuario dueño de la sesión `tokenHash`, verificando que la
 * sesión no haya expirado (`expiresAt > now`). Devuelve `null` si el hash no
 * corresponde a ninguna sesión o si está vencida: una sesión expirada NO
 * autentica.
 *
 * Pura respecto al request (recibe db y hash; no toca cookies), así que se
 * testa directo contra una DB real. `session.ts` es la capa que lee la cookie,
 * hashea el token y llama aquí. Opcionalmente borra la fila vencida al
 * consultarla (lazy-delete): la sesión muerta deja de ocupar lugar sin
 * necesidad de un job periódico.
 *
 * @param tokenHash Hash SHA-256 hex del token de sesión (igual a `sessions.id`).
 */
export async function resolveSessionUser(
  db: Db,
  tokenHash: string,
): Promise<User | null> {
  const now = Date.now();
  const found = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.id, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);

  const user = found[0]?.user;
  if (user) {
    return user;
  }

  // No autentica: si el motivo es que la sesión existe pero está vencida,
  // borra la fila (lazy-delete). Si el hash no existe, el delete es no-op.
  await db
    .delete(sessions)
    .where(and(eq(sessions.id, tokenHash), lte(sessions.expiresAt, now)));

  return null;
}
