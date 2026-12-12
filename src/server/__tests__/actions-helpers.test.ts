import { beforeEach, describe, expect, it, vi } from "vitest";
import { withCurrentUser } from "@/server/actions-helpers";
import { AppError, UnauthorizedError } from "@/server/errors";

/**
 * `withCurrentUser`: resuelve la sesión una sola vez para las actions. Sin
 * sesión devuelve `unauthorized` sin ejecutar la lógica; otros errores de la
 * sesión se re-lanzan; los errores de la lógica pasan sin tocar.
 */

vi.mock("server-only", () => ({}));

const session = vi.hoisted(() => ({
  requireCurrentUser: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({
  requireCurrentUser: session.requireCurrentUser,
}));

describe("withCurrentUser", () => {
  beforeEach(() => {
    session.requireCurrentUser.mockReset();
  });

  it("con sesión: ejecuta run con el id del usuario y devuelve su resultado", async () => {
    session.requireCurrentUser.mockResolvedValue({ id: "user-1", name: "Ana" });
    const run = vi.fn(async (userId: string) => ({
      ok: true as const,
      userId,
    }));

    const result = await withCurrentUser(run);

    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("user-1");
    expect(result).toEqual({ ok: true, userId: "user-1" });
  });

  it("sin sesión (UnauthorizedError): devuelve unauthorized sin lanzar y sin ejecutar run", async () => {
    session.requireCurrentUser.mockRejectedValue(new UnauthorizedError());
    const run = vi.fn(async () => ({ ok: true as const }));

    const result = await withCurrentUser(run);

    expect(result).toEqual({ ok: false, error: { code: "unauthorized" } });
    expect(run).not.toHaveBeenCalled();
  });

  it("error inesperado al resolver la sesión: se re-lanza y no ejecuta run", async () => {
    const boom = new Error("db caída");
    session.requireCurrentUser.mockRejectedValue(boom);
    const run = vi.fn(async () => ({ ok: true as const }));

    await expect(withCurrentUser(run)).rejects.toBe(boom);
    expect(run).not.toHaveBeenCalled();
  });

  it("error de dominio lanzado por run: no se captura, lo maneja la action", async () => {
    session.requireCurrentUser.mockResolvedValue({ id: "user-1" });
    const domainError = new AppError("not_found", "no existe");

    await expect(
      withCurrentUser(async () => {
        throw domainError;
      }),
    ).rejects.toBe(domainError);
  });

  it("un UnauthorizedError lanzado por run tampoco se convierte: solo cuenta el de la sesión", async () => {
    session.requireCurrentUser.mockResolvedValue({ id: "user-1" });
    const inner = new UnauthorizedError("otro origen");

    await expect(
      withCurrentUser(async () => {
        throw inner;
      }),
    ).rejects.toBe(inner);
  });
});
