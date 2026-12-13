import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb } from "@/db/__tests__/helpers";
import { users } from "@/db/schema";
import { newId } from "@/lib/ids";
import { NotFoundError, ValidationError } from "@/server/errors";
import { updateAvatar } from "@/server/users/service";

/** Avatar DiceBear del usuario contra DB real (migraciones de `drizzle/`). */
const { client, db, migrateOnce } = createTestDb();

beforeAll(async () => {
  await migrateOnce();
});

afterAll(() => {
  client.close();
});

async function seedUser(name = "Ana"): Promise<string> {
  const id = newId();
  await db.insert(users).values({
    id,
    email: `ana-${id}@example.com`,
    passwordHash: "scrypt$16384$8$1$seedSalt$seedHash",
    name,
  });
  return id;
}

async function readAvatar(id: string) {
  const [row] = await db
    .select({ style: users.avatarStyle, seed: users.avatarSeed })
    .from(users)
    .where(eq(users.id, id));
  return row;
}

describe("updateAvatar", () => {
  it("un usuario nuevo no tiene avatar elegido (NULL = por defecto)", async () => {
    const id = await seedUser();
    expect(await readAvatar(id)).toEqual({ style: null, seed: null });
  });

  it("guarda estilo y seed (recortado) y los devuelve", async () => {
    const id = await seedUser();
    const result = await updateAvatar(db, id, {
      style: "lorelei",
      seed: "  mi gato  ",
    });
    expect(result).toEqual({ avatarStyle: "lorelei", avatarSeed: "mi gato" });
    expect(await readAvatar(id)).toEqual({ style: "lorelei", seed: "mi gato" });
  });

  it("solo modifica al usuario indicado", async () => {
    const a = await seedUser("A");
    const b = await seedUser("B");
    await updateAvatar(db, a, { style: "rings", seed: "x" });
    expect(await readAvatar(b)).toEqual({ style: null, seed: null });
  });

  it("estilo fuera de la lista → ValidationError y no escribe", async () => {
    const id = await seedUser();
    const error = await updateAvatar(db, id, {
      style: "adventurer",
      seed: "ok",
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toHaveProperty("style");
    expect(await readAvatar(id)).toEqual({ style: null, seed: null });
  });

  it("seed vacío o demasiado largo → ValidationError", async () => {
    const id = await seedUser();
    for (const seed of ["", "   ", "a".repeat(61)]) {
      const error = await updateAvatar(db, id, { style: "thumbs", seed }).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).fieldErrors).toHaveProperty("seed");
    }
  });

  it("reporta ambos campos inválidos a la vez", async () => {
    const id = await seedUser();
    const error = await updateAvatar(db, id, { style: 1, seed: null }).catch(
      (e: unknown) => e,
    );
    expect((error as ValidationError).fieldErrors).toHaveProperty("style");
    expect((error as ValidationError).fieldErrors).toHaveProperty("seed");
  });

  it("input que no es objeto (null, string, número) → ValidationError, no TypeError", async () => {
    const id = await seedUser();
    for (const input of [null, undefined, "x", 42]) {
      await expect(updateAvatar(db, id, input)).rejects.toBeInstanceOf(
        ValidationError,
      );
    }
  });

  it("usuario inexistente → NotFoundError", async () => {
    await expect(
      updateAvatar(db, newId(), { style: "thumbs", seed: "x" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
