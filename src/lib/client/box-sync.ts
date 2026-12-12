/**
 * Adapters reales de la caché incremental (T080): conectan `createBoxSync`
 * (`./sync.ts`) con `localStorage` y con `GET /api/boxes/[boxId]/transactions`.
 *
 * Cliente-safe: no importa nada de server. Las dependencias del entorno
 * (`fetch`, `Storage`) se inyectan para testear sin navegador; por defecto
 * usan los globales y, si `localStorage` no está disponible (modo privado,
 * SSR, cuota), el storage degrada a "sin caché" sin lanzar: cada sync
 * arranca entonces con un resync completo, que es siempre correcto.
 */
import type { BalanceState } from "@/lib/client/balance-cache";
import {
  type BoxSync,
  createBoxSync,
  type FetchPage,
  InvalidCursorError,
  type SyncPage,
  type SyncPageParams,
  type SyncStorage,
} from "@/lib/client/sync";

/** Prefijo de las claves de localStorage (una por alcancía). */
const STORAGE_PREFIX = "chain-money:balance:";

/** Subconjunto de `Storage` que usa el adapter (facilita los fakes). */
export type KeyValueStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

function isBalanceState(value: unknown): value is BalanceState {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const v = value as Record<string, unknown>;
  return (
    (v.cursor === null || typeof v.cursor === "string") &&
    typeof v.balanceMinor === "number" &&
    Number.isFinite(v.balanceMinor) &&
    typeof v.transactionCount === "number" &&
    typeof v.updatedAt === "number"
  );
}

/** Devuelve `localStorage` o `null` si el entorno no lo permite. */
function defaultStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * `SyncStorage` sobre `localStorage`: serializa el `BalanceState` a JSON.
 * Un valor ausente, corrupto o con shape inesperado se lee como `null`
 * (→ resync completo); los fallos de escritura se ignoran (solo se pierde
 * la caché).
 */
export function createLocalStorageSyncStorage(
  storage: KeyValueStorage | null = defaultStorage(),
): SyncStorage {
  const key = (boxId: string) => `${STORAGE_PREFIX}${boxId}`;

  return {
    get(boxId) {
      if (storage === null) {
        return null;
      }
      try {
        const raw = storage.getItem(key(boxId));
        if (raw === null) {
          return null;
        }
        const parsed: unknown = JSON.parse(raw);
        return isBalanceState(parsed) ? parsed : null;
      } catch {
        return null;
      }
    },
    set(boxId, state) {
      try {
        storage?.setItem(key(boxId), JSON.stringify(state));
      } catch {
        // Cuota llena o storage bloqueado: sin caché, no es un error.
      }
    },
    clear(boxId) {
      try {
        storage?.removeItem(key(boxId));
      } catch {
        // Idem `set`.
      }
    },
  };
}

/** Error de red/HTTP genérico del adapter (el UI muestra un mensaje fijo). */
export class SyncRequestError extends Error {
  constructor(readonly status: number) {
    super(`Fallo al sincronizar la alcancía (HTTP ${status}).`);
    this.name = "SyncRequestError";
  }
}

/** Campos de query cuyo rechazo (400/404) significa "cursor inválido". */
const CURSOR_FIELDS = ["cursor", "sinceDate", "sinceTransactionId"];

async function rejectsCursor(
  response: Response,
  params: SyncPageParams,
): Promise<boolean> {
  // Ancla inexistente en esta alcancía: el server responde 404 not_found.
  if (response.status === 404) {
    return params.sinceTransactionId !== undefined;
  }
  if (response.status !== 400) {
    return false;
  }
  try {
    const body = (await response.json()) as {
      error?: { fieldErrors?: Record<string, unknown> };
    };
    const fields = Object.keys(body.error?.fieldErrors ?? {});
    return fields.some((field) => CURSOR_FIELDS.includes(field));
  } catch {
    return false;
  }
}

/**
 * `FetchPage` real: llama al endpoint incremental con los params que emite
 * `syncBox`. Cursor rechazado → `InvalidCursorError` (resync T068); otro
 * fallo → `SyncRequestError`/error de red, que propaga sin reintentos.
 */
export function createFetchPage(
  fetchImpl: typeof fetch = (...args) => fetch(...args),
): FetchPage {
  return async (boxId, params) => {
    const query = new URLSearchParams();
    if (params.sinceDate !== undefined) {
      query.set("sinceDate", String(params.sinceDate));
    }
    if (params.sinceTransactionId !== undefined) {
      query.set("sinceTransactionId", params.sinceTransactionId);
    }
    if (params.cursor !== undefined) {
      query.set("cursor", params.cursor);
    }
    if (params.limit !== undefined) {
      query.set("limit", String(params.limit));
    }
    const qs = query.toString();
    const url = `/api/boxes/${encodeURIComponent(boxId)}/transactions${qs === "" ? "" : `?${qs}`}`;

    const response = await fetchImpl(url, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      if (await rejectsCursor(response, params)) {
        throw new InvalidCursorError();
      }
      throw new SyncRequestError(response.status);
    }
    return (await response.json()) as SyncPage;
  };
}

/** Orquestador con los adapters reales (localStorage + fetch). */
export function createBrowserBoxSync(
  deps: { storage?: SyncStorage; fetchPage?: FetchPage } = {},
): BoxSync & { storage: SyncStorage } {
  const storage = deps.storage ?? createLocalStorageSyncStorage();
  const fetchPage = deps.fetchPage ?? createFetchPage();
  return { ...createBoxSync({ storage, fetchPage }), storage };
}
