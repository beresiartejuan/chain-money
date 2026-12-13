import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/db/__tests__/helpers";
import { hashAccessToken } from "@/lib/crypto/token";
import { encodeEncryptionKeyForTests } from "@/server/auth/__tests__/helpers";
import { recoverAccount, revealRecoveryPhrase } from "@/server/auth/recovery";
import {
  loginUser,
  logoutSession,
  registerUser,
  resolveSessionUser,
} from "@/server/auth/service";
import { InvalidCredentialsError } from "@/server/errors";

/**
 * T087 — flujo de la vida de una cuenta contra DB real (Vitest, entorno node):
 * register → sesión → logout → login → reveal de la frase → recovery →
 * sesiones viejas muertas → login viejo falla → login nuevo ok.
 * Usa solo las funciones reales de servicio, sin inserts crudos.
 */

vi.mock("server-only", () => ({}));

const OLD_PASSWORD = "password-viejo-seguro";
const NEW_PASSWORD = "password-nuevo-seguro";

describe("flujo lifecycle de una cuenta (T087)", () => {
  const { db, migrateOnce } = createTestDb();
  const key = encodeEncryptionKeyForTests();

  const resolve = (token: string) =>
    resolveSessionUser(db, hashAccessToken(token));

  beforeAll(async () => {
    await migrateOnce();
  });

  it("register → logout → login → reveal → recovery → login nuevo", async () => {
    const email = "lifecycle@example.com";

    // 1. register: usuario, sesión activa y frase de 12 palabras.
    const registered = await registerUser(
      db,
      { email, password: OLD_PASSWORD, name: "Ana Lifecycle" },
      key,
    );
    expect(registered.user.email).toBe(email);
    expect(registered.recoveryPhrase.split("-")).toHaveLength(12);

    // 2. sesión activa resuelve al usuario.
    const active = await resolve(registered.sessionToken);
    expect(active?.id).toBe(registered.user.id);

    // 3. logout: la sesión deja de resolver.
    await logoutSession(db, hashAccessToken(registered.sessionToken));
    expect(await resolve(registered.sessionToken)).toBeNull();

    // 4. login: nueva sesión distinta y activa.
    const loggedIn = await loginUser(db, { email, password: OLD_PASSWORD });
    expect(loggedIn.user.id).toBe(registered.user.id);
    expect(loggedIn.sessionToken).not.toBe(registered.sessionToken);
    expect((await resolve(loggedIn.sessionToken))?.id).toBe(registered.user.id);

    // 5. reveal: la frase guardada coincide con la del registro.
    const revealed = await revealRecoveryPhrase(db, registered.user.id, key);
    expect(revealed.recoveryPhrase).toBe(registered.recoveryPhrase);

    // Una segunda sesión viva para comprobar que recovery las mata todas.
    const second = await loginUser(db, { email, password: OLD_PASSWORD });
    expect(await resolve(second.sessionToken)).not.toBeNull();

    // 6. recovery con la frase y password nueva.
    expect(
      await recoverAccount(db, {
        email,
        phrase: revealed.recoveryPhrase,
        newPassword: NEW_PASSWORD,
      }),
    ).toEqual({ ok: true });

    // 7. sesiones viejas muertas.
    expect(await resolve(loggedIn.sessionToken)).toBeNull();
    expect(await resolve(second.sessionToken)).toBeNull();

    // 8. password viejo falla con credenciales inválidas.
    await expect(
      loginUser(db, { email, password: OLD_PASSWORD }),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);

    // 9. password nuevo ok, con sesión nueva activa.
    const final = await loginUser(db, { email, password: NEW_PASSWORD });
    expect(final.user.id).toBe(registered.user.id);
    expect((await resolve(final.sessionToken))?.id).toBe(registered.user.id);
  });

  it("email case-insensitive: registrar Ana@X.com y loguear con ana@x.com", async () => {
    const registered = await registerUser(
      db,
      { email: "Ana@X.com", password: OLD_PASSWORD, name: "Ana Mayus" },
      key,
    );
    // Se guarda normalizado (trim + minúsculas).
    expect(registered.user.email).toBe("ana@x.com");

    const lower = await loginUser(db, {
      email: "ana@x.com",
      password: OLD_PASSWORD,
    });
    expect(lower.user.id).toBe(registered.user.id);

    const mixed = await loginUser(db, {
      email: "  ANA@x.COM ",
      password: OLD_PASSWORD,
    });
    expect(mixed.user.id).toBe(registered.user.id);
  });

  it("recovery con frase incorrecta falla y no cambia la contraseña", async () => {
    const email = "wrongphrase@example.com";
    const registered = await registerUser(
      db,
      { email, password: OLD_PASSWORD, name: "Frase Mala" },
      key,
    );
    const live = await loginUser(db, { email, password: OLD_PASSWORD });

    const wrongPhrase = registered.recoveryPhrase
      .split("-")
      .map((word, i) => (i === 0 ? "zzzzzzz" : word))
      .join("-");

    await expect(
      recoverAccount(db, {
        email,
        phrase: wrongPhrase,
        newPassword: NEW_PASSWORD,
      }),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);

    // La contraseña vieja sigue valiendo, la nueva no, y la sesión sigue viva.
    await expect(
      loginUser(db, { email, password: NEW_PASSWORD }),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
    const again = await loginUser(db, { email, password: OLD_PASSWORD });
    expect(again.user.id).toBe(registered.user.id);
    expect(await resolve(live.sessionToken)).not.toBeNull();
  });
});
