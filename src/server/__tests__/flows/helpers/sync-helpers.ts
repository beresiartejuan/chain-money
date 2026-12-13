import type { BalanceState } from "@/lib/client/balance-cache";
import { createFetchPage } from "@/lib/client/box-sync";
import { createBoxSync, type SyncStorage } from "@/lib/client/sync";

/** `SyncStorage` en memoria con contador de escrituras. */
export type MemoryStorage = SyncStorage & {
  states: Map<string, BalanceState>;
  writes: number;
};

export function createMemoryStorage(): MemoryStorage {
  const states = new Map<string, BalanceState>();
  const storage: MemoryStorage = {
    states,
    writes: 0,
    get(boxId) {
      return states.get(boxId) ?? null;
    },
    set(boxId, state) {
      storage.writes += 1;
      states.set(boxId, state);
    },
    clear(boxId) {
      states.delete(boxId);
    },
  };
  return storage;
}

type RouteGet = (
  request: Request,
  ctx: { params: Promise<{ boxId: string }> },
) => Promise<Response>;

/**
 * Cliente real de sync conectado al Route Handler real: el `fetchImpl`
 * traduce la URL relativa que arma `createFetchPage` en una llamada directa
 * al handler `GET`. Registra cada pedido en `requests`.
 */
export function createWiredSync(get: RouteGet, storage: SyncStorage) {
  const requests: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const raw = String(input);
    requests.push(raw);
    const url = new URL(raw, "http://localhost:3000");
    const match = /^\/api\/boxes\/([^/]+)\/transactions$/.exec(url.pathname);
    if (match?.[1] === undefined) {
      throw new Error(`URL inesperada: ${raw}`);
    }
    return get(new Request(url), {
      params: Promise.resolve({ boxId: decodeURIComponent(match[1]) }),
    });
  }) as typeof fetch;
  const sync = createBoxSync({
    storage,
    fetchPage: createFetchPage(fetchImpl),
  });
  return { ...sync, requests };
}
