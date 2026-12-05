import { ddtCloudPushService } from "@/features/ddt-studio/services/ddtCloudPushService";
import { notesSyncService } from "@/features/notes/services/notesSyncService";
import { clientSyncService } from "@/features/clients/services/clientSyncService";
import { orderSupabaseService } from "@/features/orders/services/orderSupabaseService";
import { offersSyncService } from "@/features/offers/services/offersSyncService";
import { QuoteSyncService } from "@/features/quotes/services/quoteSyncService";
import {
  getOutboxSummary,
  getPendingOutboxMaxId,
  markOutboxEntitySynced,
  type OutboxSummary,
} from "./offlineOutbox";

export interface UnifiedOutboxFlushResult {
  summaryBefore: OutboxSummary;
  summaryAfter: OutboxSummary;
  results: Record<string, "ok" | "error">;
}

/**
 * Svuota in modo coordinato tutte le modifiche pendenti in `offline_outbox`
 * verso Supabase Master per DDT, Note, Clienti, Ordini, Offerte e Preventivi.
 * I Listini restano in replica pull-only per minimizzare il traffico Egress.
 */
export async function flushAllPendingOutbox(): Promise<UnifiedOutboxFlushResult> {
  const summaryBefore = await getOutboxSummary();
  const results: Record<string, "ok" | "error"> = {};

  const steps: Array<{ entity: string; run: () => Promise<void> }> = [
    {
      entity: "ddt",
      run: async () => {
        const res = await ddtCloudPushService.pushPendingDdts();
        if (res.errors > 0) throw new Error(`${res.errors} errori DDT`);
      },
    },
    {
      entity: "note",
      run: async () => {
        const maxId = await getPendingOutboxMaxId("note");
        const res = await notesSyncService.sync();
        if (!res.success) throw new Error(res.error || "Errore sync note");
        if (maxId !== undefined) await markOutboxEntitySynced("note", undefined, maxId);
      },
    },
    {
      entity: "client",
      run: async () => {
        const maxId = await getPendingOutboxMaxId("client");
        await clientSyncService.syncPendingClientsToSupabase();
        if (maxId !== undefined) await markOutboxEntitySynced("client", undefined, maxId);
      },
    },
    {
      entity: "order",
      run: async () => {
        const maxId = await getPendingOutboxMaxId("order");
        await orderSupabaseService.processOfflineQueue(true);
        const failure = orderSupabaseService.getLastQueueFailure();
        if (failure) throw new Error(failure);
        if (maxId !== undefined) await markOutboxEntitySynced("order", undefined, maxId);
      },
    },
    {
      entity: "offer",
      run: async () => {
        const maxId = await getPendingOutboxMaxId("offer");
        const res = await offersSyncService.sync();
        if (!res.success) throw new Error(res.error || "Errore sync offerte");
        if (maxId !== undefined) await markOutboxEntitySynced("offer", undefined, maxId);
      },
    },
    {
      entity: "quote",
      run: async () => {
        const maxId = await getPendingOutboxMaxId("quote");
        await QuoteSyncService.retryPendingChanges();
        const quoteErr = QuoteSyncService.getLastRetryError?.();
        if (quoteErr) throw new Error(quoteErr);
        if (maxId !== undefined) await markOutboxEntitySynced("quote", undefined, maxId);
      },
    },
  ];

  for (const step of steps) {
    try {
      await step.run();
      results[step.entity] = "ok";
    } catch {
      results[step.entity] = "error";
    }
  }

  const summaryAfter = await getOutboxSummary();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("outbox-status-updated", { detail: summaryAfter }));
  }

  return { summaryBefore, summaryAfter, results };
}
