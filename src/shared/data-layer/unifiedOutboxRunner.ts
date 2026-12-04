import { ddtCloudPushService } from "@/features/ddt-studio/services/ddtCloudPushService";
import { notesSyncService } from "@/features/notes/services/notesSyncService";
import { clientSyncService } from "@/features/clients/services/clientSyncService";
import { orderSupabaseService } from "@/features/orders/services/orderSupabaseService";
import { offersSyncService } from "@/features/offers/services/offersSyncService";
import { QuoteSyncService } from "@/features/quotes/services/quoteSyncService";
import {
  getOutboxSummary,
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
        const res = await notesSyncService.sync();
        if (!res.success) throw new Error(res.error || "Errore sync note");
        await markOutboxEntitySynced("note");
      },
    },
    {
      entity: "client",
      run: async () => {
        await clientSyncService.syncPendingClientsToSupabase();
        await markOutboxEntitySynced("client");
      },
    },
    {
      entity: "order",
      run: async () => {
        await orderSupabaseService.processOfflineQueue();
        await markOutboxEntitySynced("order");
      },
    },
    {
      entity: "offer",
      run: async () => {
        const res = await offersSyncService.sync();
        if (!res.success) throw new Error(res.error || "Errore sync offerte");
        await markOutboxEntitySynced("offer");
      },
    },
    {
      entity: "quote",
      run: async () => {
        await QuoteSyncService.retryPendingChanges();
        await markOutboxEntitySynced("quote");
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
