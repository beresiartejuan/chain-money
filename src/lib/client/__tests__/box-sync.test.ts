import { describe, expect, it, vi } from "vitest";
import { emptyBalanceState } from "@/lib/client/balance-cache";
import {
  createBrowserBoxSync,
  createFetchPage,
  createLocalStorageSyncStorage,
  type KeyValueStorage,
  SyncRequestError,
} from "@/lib/client/box-sync";
import { InvalidCursorError } from "@/lib/client/sync";
import { makeCursor } from "@/lib/cursor";

function memoryStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe("createLocalStorageSyncStorage", () => {
  it("guarda y lee el estado por boxId, y clear lo borra", () => {
    const s = createLocalStorageSyncStorage(memoryStorage());
    const state = { ...emptyBalanceState(), balanceMinor: 500 };
    expect(s.get("a")).toBeNull();
    s.set("a", state);
    expect(s.get("a")).toEqual(state);
    expect(s.get("b")).toBeNull();
    s.clear?.("a");
    expect(s.get("a")).toBeNull();
  });

  it("lee null ante JSON corrupto o shape inválido", () => {
    const mem = memoryStorage();
    const s = createLocalStorageSyncStorage(mem);
    mem.data.set("chain-money:balance:a", "{no json");
    expect(s.get("a")).toBeNull();
    mem.data.set(
      "chain-money:balance:a",
      JSON.stringify({ balanceMinor: "x" }),
    );
    expect(s.get("a")).toBeNull();
  });

  it("degrada sin lanzar si el storage no existe o falla", () => {
    const none = createLocalStorageSyncStorage(null);
    none.set("a", emptyBalanceState());
    none.clear?.("a");
    expect(none.get("a")).toBeNull();

    const broken = createLocalStorageSyncStorage({
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    });
    broken.set("a", emptyBalanceState());
    broken.clear?.("a");
    expect(broken.get("a")).toBeNull();
  });
});

describe("createFetchPage", () => {
  it("arma la URL con los params y devuelve la página", async () => {
    const page = { transactions: [], nextCursor: null, hasMore: false };
    const f = vi.fn().mockResolvedValue(json(page));
    const result = await createFetchPage(f)("box/1", {
      sinceDate: 10,
      sinceTransactionId: "t1",
      limit: 50,
    });
    expect(result).toEqual(page);
    expect(f.mock.calls[0][0]).toBe(
      "/api/boxes/box%2F1/transactions?sinceDate=10&sinceTransactionId=t1&limit=50",
    );
  });

  it("sin params no agrega query string y soporta cursor", async () => {
    const f = vi
      .fn()
      .mockImplementation(async () =>
        json({ transactions: [], nextCursor: null, hasMore: false }),
      );
    await createFetchPage(f)("b", {});
    expect(f.mock.calls[0][0]).toBe("/api/boxes/b/transactions");
    await createFetchPage(f)("b", { cursor: "abc" });
    expect(f.mock.calls[1][0]).toBe("/api/boxes/b/transactions?cursor=abc");
  });

  it("400 con fieldErrors de cursor y 404 con ancla → InvalidCursorError", async () => {
    const bad = vi
      .fn()
      .mockResolvedValue(
        json(
          { error: { code: "validation", fieldErrors: { cursor: ["x"] } } },
          400,
        ),
      );
    await expect(createFetchPage(bad)("b", {})).rejects.toBeInstanceOf(
      InvalidCursorError,
    );
    const nf = vi
      .fn()
      .mockResolvedValue(json({ error: { code: "not_found" } }, 404));
    await expect(
      createFetchPage(nf)("b", { sinceTransactionId: "t" }),
    ).rejects.toBeInstanceOf(InvalidCursorError);
  });

  it("otros fallos → SyncRequestError con el status", async () => {
    for (const [status, body] of [
      [404, {}],
      [401, {}],
      [400, { error: { fieldErrors: { limit: ["x"] } } }],
    ] as const) {
      const f = vi.fn().mockResolvedValue(json(body, status));
      const err = await createFetchPage(f)("b", {}).catch((e) => e);
      expect(err).toBeInstanceOf(SyncRequestError);
      expect(err.status).toBe(status);
    }
    const garbage = vi
      .fn()
      .mockResolvedValue(new Response("nope", { status: 400 }));
    await expect(createFetchPage(garbage)("b", {})).rejects.toBeInstanceOf(
      SyncRequestError,
    );
  });
});

describe("createBrowserBoxSync (integración)", () => {
  it("la segunda sync pide solo el delta desde el cursor guardado", async () => {
    const storage = createLocalStorageSyncStorage(memoryStorage());
    const txs = [
      { id: "a", type: "deposit", amountMinor: 1000, createdAt: 1 },
      { id: "b", type: "withdraw", amountMinor: 300, createdAt: 2 },
    ];
    const f = vi.fn().mockImplementation(async (url: string) => {
      const since = Number(
        new URL(url, "http://x").searchParams.get("sinceDate") ?? 0,
      );
      return json({
        transactions: txs.filter((t) => t.createdAt > since),
        nextCursor: null,
        hasMore: false,
      });
    });
    const sync = createBrowserBoxSync({
      storage,
      fetchPage: createFetchPage(f),
    });

    const first = await sync.syncBox("box");
    expect(first.balanceMinor).toBe(700);
    expect(first.transactionsDownloaded).toBe(2);
    expect(first.cursor).toBe(makeCursor(2, "b"));

    txs.push({ id: "c", type: "deposit", amountMinor: 50, createdAt: 3 });
    const second = await sync.syncBox("box");
    expect(second.balanceMinor).toBe(750);
    expect(second.transactionsDownloaded).toBe(1);
    expect(f.mock.calls[1][0]).toContain("sinceDate=2&sinceTransactionId=b");
  });
});
