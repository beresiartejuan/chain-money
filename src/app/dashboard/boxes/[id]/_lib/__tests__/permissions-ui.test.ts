import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { EffectiveAccess } from "@/server/permissions/access";
import { ReadOnlyBanner } from "../../_components/read-only-banner";
import { type BoxViewState, boxViewState } from "../permissions-ui";

// `server-only` solo funciona dentro del bundler de Next; en Vitest (Node)
// se neutraliza para poder importar `@/server/permissions/access`.
vi.mock("server-only", () => ({}));

type Access = Pick<EffectiveAccess, "isOwner" | "permissions">;

/**
 * T079 — matriz de permisos de la vista de alcancía, verificada sin
 * navegador: `boxViewState` es la única fuente de qué se muestra.
 */

const OWNER: Access = { isOwner: true, permissions: [] };
const VIEW: Access = { isOwner: false, permissions: ["view:transactions"] };
const VIEW_CREATE: Access = {
  isOwner: false,
  permissions: ["view:transactions", "create:transactions"],
};
const ALL: Access = {
  isOwner: false,
  permissions: ["view:transactions", "create:transactions", "reset:box"],
};

type Row = [name: string, access: Access, expected: BoxViewState];

const MATRIX: Row[] = [
  [
    "owner (todo, sin filas de acceso)",
    OWNER,
    {
      showTransactionForm: true,
      showReadOnlyBanner: false,
      showReset: true,
      showHistory: true,
      showTokenPanel: true,
      showSharedBadge: false,
    },
  ],
  [
    "guest view: solo lectura",
    VIEW,
    {
      showTransactionForm: false,
      showReadOnlyBanner: true,
      showReset: false,
      showHistory: true,
      showTokenPanel: false,
      showSharedBadge: true,
    },
  ],
  [
    "guest view+create: formulario, sin reset",
    VIEW_CREATE,
    {
      showTransactionForm: true,
      showReadOnlyBanner: false,
      showReset: false,
      showHistory: true,
      showTokenPanel: false,
      showSharedBadge: true,
    },
  ],
  [
    "guest con todos los permisos: reset, pero nunca tokens",
    ALL,
    {
      showTransactionForm: true,
      showReadOnlyBanner: false,
      showReset: true,
      showHistory: true,
      showTokenPanel: false,
      showSharedBadge: true,
    },
  ],
];

describe("boxViewState: matriz de permisos (T079)", () => {
  it.each(MATRIX)("%s", (_name, access, expected) => {
    expect(boxViewState(access)).toEqual(expected);
  });

  it("sin view:transactions la vista degrada: sin historial ni sync", () => {
    const state = boxViewState({
      isOwner: false,
      permissions: ["create:transactions"],
    });
    expect(state.showHistory).toBe(false);
    // Sigue siendo coherente con el resto de sus permisos.
    expect(state.showTransactionForm).toBe(true);
    expect(state.showTokenPanel).toBe(false);
  });

  it("extraño sin permisos: nada accionable, solo lectura", () => {
    const state = boxViewState({ isOwner: false, permissions: [] });
    expect(state).toMatchObject({
      showTransactionForm: false,
      showReadOnlyBanner: true,
      showReset: false,
      showHistory: false,
      showTokenPanel: false,
    });
  });

  it("formulario y banner son excluyentes en cualquier perfil", () => {
    for (const [, access] of MATRIX) {
      const state = boxViewState(access);
      expect(state.showTransactionForm).not.toBe(state.showReadOnlyBanner);
    }
  });

  it("solo el owner ve el panel de tokens, aunque el guest tenga todo", () => {
    expect(boxViewState(OWNER).showTokenPanel).toBe(true);
    expect(boxViewState(ALL).showTokenPanel).toBe(false);
  });
});

describe("ReadOnlyBanner", () => {
  it("renderiza el aviso de solo lectura en el HTML del servidor", () => {
    const html = renderToStaticMarkup(createElement(ReadOnlyBanner));
    expect(html).toContain("Solo lectura");
    expect(html).toContain("no registrar nuevos");
  });
});
