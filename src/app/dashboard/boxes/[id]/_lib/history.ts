/**
 * Contrato compartido entre la page de detalle (server, T072) y el
 * componente de historial (cliente, T074). Módulo plano sin directivas:
 * ambos lados lo importan, así que no puede vivir dentro del archivo
 * `"use client"` (una page RSC no puede consumir exports de un módulo
 * cliente, solo referencias de componente).
 *
 * El tamaño de página no vive acá: lo decide el server
 * (`TRANSACTION_HISTORY_PAGE_SIZE` en `@/server/transactions/history`),
 * tanto para la primera página como para "Cargar anteriores".
 */

/**
 * Shape serializable de una transacción en el historial: el mismo que
 * produce el service (`SyncTransaction` en `@/server/transactions/sync`),
 * pero declarado acá para que la UI no dependa de un módulo `server-only`.
 */
export type HistoryTransaction = {
  id: string;
  type: "deposit" | "withdraw" | "reset";
  amountMinor: number;
  counterparty: string | null;
  note: string;
  createdBy: string;
  createdAt: number;
};
