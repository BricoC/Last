import { getDatabase } from "@/shared/data-layer/database";
import { flushAllPendingOutbox } from "@/shared/data-layer/unifiedOutboxRunner";

const FORCE_RESTORE_KEY = "last_pending_cloud_force_restore";

export interface CloudForceRestoreResult {
  ok: boolean;
  errors: string[];
}

export function markPendingCloudForceRestore(): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  window.localStorage.setItem(FORCE_RESTORE_KEY, "true");
}

export function hasPendingCloudForceRestore(): boolean {
  if (typeof window === "undefined" || !window.localStorage) return false;
  return window.localStorage.getItem(FORCE_RESTORE_KEY) === "true";
}

export function clearPendingCloudForceRestore(): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  window.localStorage.removeItem(FORCE_RESTORE_KEY);
}

/**
 * Riporta Supabase Master allo stato locale ripristinato per le sole aree selezionate
 * (o per tutte le aree se `categories` non è specificato).
 */
export async function forceRestoreCategoriesToCloud(categories?: string[]): Promise<CloudForceRestoreResult> {
  const db = await getDatabase();
  const has = (cat: string) => !categories || categories.includes(cat);
  const errors: string[] = [];

  if (has("ddt")) {
    await db.execute(
      `UPDATE ddt_documents
       SET sync_status = 'pending',
           cloud_restore_requested = 1
       WHERE deleted_at IS NULL
         AND doc_number IS NOT NULL
         AND status <> 'bozza'`
    ).catch((err) => {
      errors.push(`ddt: ${err instanceof Error ? err.message : String(err)}`);
    });
  }

  for (const [cat, table] of [
    ["clients", "clients"],
    ["quotes", "quotes"],
  ] as const) {
    if (has(cat)) {
      await db.execute(
        `UPDATE ${table} SET sync_status = 'pending' WHERE deleted_at IS NULL`
      ).catch((err) => {
        errors.push(`${cat}: ${err instanceof Error ? err.message : String(err)}`);
      });
    }
  }

  for (const [cat, table] of [
    ["notes", "notes"],
    ["offers", "offers"],
  ] as const) {
    if (has(cat)) {
      await db.execute(`UPDATE ${table} SET sync_status = 'pending'`).catch((err) => {
        errors.push(`${cat}: ${err instanceof Error ? err.message : String(err)}`);
      });
    }
  }

  if (has("orders")) {
    try {
      const { orderSupabaseService } = await import("@/features/orders/services/orderSupabaseService");
      await orderSupabaseService.forceQueueRestoredOrdersFromSqlite();
    } catch (err) {
      errors.push(`orders: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (has("price_lists")) {
    const restoreRev = `restore_${Date.now()}`;
    for (const table of ["listino_generale", "listini_clienti"]) {
      await db.execute(`UPDATE ${table} SET sync_revision = $1`, [restoreRev]).catch((err) => {
        errors.push(`${table}: ${err instanceof Error ? err.message : String(err)}`);
      });
    }
  }

  const flushRes = await flushAllPendingOutbox();
  const expectedEntities = [
    ...(has("ddt") ? ["ddt"] : []),
    ...(has("notes") ? ["note"] : []),
    ...(has("clients") ? ["client"] : []),
    ...(has("orders") ? ["order"] : []),
    ...(has("offers") ? ["offer"] : []),
    ...(has("quotes") ? ["quote"] : []),
  ];
  for (const entity of expectedEntities) {
    if (flushRes.results[entity] === "error") {
      errors.push(`${entity}: sincronizzazione cloud non riuscita`);
    }
  }

  if (has("orders")) {
    const { orderSupabaseService } = await import("@/features/orders/services/orderSupabaseService");
    const queueErr = orderSupabaseService.getLastQueueFailure();
    if (queueErr) errors.push(`orders: ${queueErr}`);
  }

  if (has("price_lists")) {
    try {
      const { priceListSyncService } = await import("@/features/price-lists/services/priceListSyncService");
      await priceListSyncService.retryPendingChanges();
    } catch (err) {
      errors.push(`price_lists: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("ddt-data-updated"));
    window.dispatchEvent(new CustomEvent("clients-data-updated"));
    window.dispatchEvent(new CustomEvent("cloud-sync-status-updated"));
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Eseguito all'avvio dopo un ripristino DB completo (.db):
 * spinge su Supabase Master tutte le aree ripristinate dal backup.
 */
export async function executePendingCloudForceRestore(): Promise<boolean> {
  if (!hasPendingCloudForceRestore()) return false;
  const res = await forceRestoreCategoriesToCloud();
  if (res.ok) {
    clearPendingCloudForceRestore();
  }
  return res.ok;
}
