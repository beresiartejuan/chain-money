import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { db } from "@/db";
import { currencyExponent } from "@/lib/currency";
import { formatSignedMinorUnits } from "@/lib/money";
import { getCurrentUser } from "@/server/auth/session";
import { getBox } from "@/server/boxes/service";
import { NotFoundError } from "@/server/errors";
import { hasPermission } from "@/server/permissions/access";
import { listTokens } from "@/server/tokens/service";
import {
  getTransactionHistoryPage,
  resolveAuthorNames,
  TRANSACTION_HISTORY_PAGE_SIZE,
} from "@/server/transactions/history";
import { ResetBox } from "./_components/reset-box";
import { type TokenListItem, TokenPanel } from "./_components/token-panel";
import { TransactionForm } from "./_components/transaction-form";
import { TransactionHistory } from "./_components/transaction-history";
import type { HistoryTransaction } from "./_lib/history";

/**
 * T072 — Vista detalle de una alcancía (`/dashboard/boxes/[id]`): header
 * con nombre/moneda/balance + form (T073), historial (T074), reset (T075)
 * y panel "Compartir" de tokens (T076/T077, solo owner).
 *
 * Server Component: resuelve sesión y llama `getBox` (service directo, sin
 * la action: no estamos en la capa de clientes). `NotFoundError` →
 * `notFound()` (404 real: owner/guest ven la vista; extraño sin relación y
 * box inexistente comparten el 404, no se filtra la existencia).
 *
 * Los permisos efectivos (`permissions`) ya gatéan la UI acá: el form solo
 * se renderiza con `create:transactions` y el reset con `reset:box`
 * (adelanto natural de T079, que verificará estos gates).
 */

/**
 * `getBox` memoizado por request con `cache()` de React: `generateMetadata`
 * y la page lo piden con los mismos argumentos y comparten una sola ida a
 * la DB (patrón recomendado por Next para datos de metadata + page).
 * Los args son primitivos, así que `cache` los compara por valor.
 */
const getBoxForRequest = cache((userId: string, boxId: string) =>
  getBox(db, userId, boxId),
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const user = await getCurrentUser();
  if (user !== null) {
    try {
      const { box } = await getBoxForRequest(user.id, id);
      return { title: box.name };
    } catch {
      // Sin título personalizado para extraños/404 (evita filtrar nombre).
    }
  }
  return { title: "Alcancía" };
}

export default async function BoxDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const user = await getCurrentUser();
  if (user === null) {
    // El proxy ya redirige sin cookie; esto cubre sesión expirada entre el
    // proxy y acá (mismo patrón que la page del dashboard).
    return (
      <main className="flex flex-1 items-center justify-center p-4">
        <p className="text-sm text-muted">
          Tu sesión expiró. Recargá la página para iniciar sesión.
        </p>
      </main>
    );
  }

  // Owner/guest → acceso; extraño o box inexistente → NotFoundError → 404.
  let access: Awaited<ReturnType<typeof getBoxForRequest>>;
  try {
    access = await getBoxForRequest(user.id, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      notFound();
    }
    throw error;
  }
  const { box, isOwner, permissions, balanceMinor } = access;

  const canCreate = hasPermission(
    { isOwner, permissions },
    "create:transactions",
  );
  const canReset = hasPermission({ isOwner, permissions }, "reset:box");
  const canViewHistory = hasPermission(
    { isOwner, permissions },
    "view:transactions",
  );

  // Primera página del historial, server-side (T074), la más nueva primero;
  // las anteriores las pide el cliente con `loadTransactionHistoryAction`
  // ("Cargar anteriores"). Owner y guests con view pasan; un guest sin
  // `view:transactions` ve la sección con el aviso.
  let initialTransactions: HistoryTransaction[] = [];
  let initialNextCursor: string | null = null;
  let authorNames: Record<string, string> = {};
  if (canViewHistory) {
    const page = await getTransactionHistoryPage(db, user.id, id, {
      limit: TRANSACTION_HISTORY_PAGE_SIZE,
    });
    initialTransactions = page.transactions;
    initialNextCursor = page.nextCursor;
    authorNames = await resolveAuthorNames(
      db,
      page.transactions.map((tx) => tx.createdBy),
      user.id,
    );
  }

  // Tokens compartidos para el panel "Compartir" (T076): solo el owner los
  // ve, así que la lista se resuelve server-side solo en ese caso, con el
  // service directo (mismo patrón que `getBox`, sin re-resolver sesión).
  // El shape `TokenSummary` del service ya es serializable y coincide con
  // el prop `TokenListItem` del panel.
  let initialTokens: TokenListItem[] = [];
  if (isOwner) {
    try {
      initialTokens = await listTokens(db, user.id, id);
    } catch (error) {
      // El owner ya pasó `getBox`; un fallo acá no debería tirar abajo la
      // vista entera: el panel arranca vacío.
      if (!(error instanceof NotFoundError)) {
        throw error;
      }
      initialTokens = [];
    }
  }

  // Con signo: el balance puede ser negativo si se habilita el descubierto
  // (`ALLOW_NEGATIVE_BALANCE`) y la page no debe romperse por eso.
  const formattedBalance = formatSignedMinorUnits(
    balanceMinor,
    currencyExponent(box.currency),
  );

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10">
      <div className="flex flex-col gap-8">
        <header className="flex flex-col gap-3">
          <Link
            className="text-sm font-medium text-muted underline-offset-2 hover:text-accent hover:underline"
            href="/dashboard"
          >
            ← Volver al dashboard
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-fg">
              {box.name}
            </h1>
            {!isOwner && (
              <span className="rounded-full border border-line bg-elevated px-2 py-0.5 text-xs font-medium text-muted">
                Compartida
              </span>
            )}
          </div>
          <div className="flex items-baseline justify-between gap-2 rounded-xl border border-line bg-surface p-5 shadow-[0_0_24px_rgba(46,225,155,0.06)]">
            <p className="font-mono text-3xl font-semibold tabular-nums text-fg">
              {formattedBalance}
            </p>
            <p className="text-sm font-medium uppercase tracking-wide text-faint">
              {box.currency}
            </p>
          </div>
        </header>

        {canCreate && (
          <TransactionForm boxId={box.id} currency={box.currency} />
        )}

        {canReset && (
          <div className="flex justify-end">
            <ResetBox
              balanceMinor={balanceMinor}
              boxId={box.id}
              currency={box.currency}
            />
          </div>
        )}

        {canViewHistory ? (
          <TransactionHistory
            authorNames={authorNames}
            boxId={box.id}
            currency={box.currency}
            initialNextCursor={initialNextCursor}
            initialTransactions={initialTransactions}
          />
        ) : (
          <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5">
            <h2 className="text-lg font-semibold text-fg">Historial</h2>
            <p className="text-sm text-muted">
              No tenés permiso para ver el historial de esta alcancía.
            </p>
          </section>
        )}

        {isOwner && <TokenPanel boxId={box.id} initialTokens={initialTokens} />}
      </div>
    </main>
  );
}
