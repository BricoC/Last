import { getDatabase } from "@/shared/data-layer/database";
import { flushAllPendingOutbox } from "@/shared/data-layer/unifiedOutboxRunner";

const FORCE_RESTORE_KEY = "last_pending_cloud_force_restore";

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
export async function forceRestoreCategoriesToCloud(categories?: string[]): Promise<void> {
  const db = await getDatabase();
  const has = (cat: string) => !categories || categories.includes(cat);

  if (has("ddt")) {
    await db.execute(
      `UPDATE ddt_documents
       SET sync_status = 'pending',
           cloud_restore_requested = 1
       WHERE deleted_at IS NULL
         AND doc_number IS NOT NULL
         AND status <> 'bozza'`
    ).catch(() => {});
  }

  const simpleMap: Array<[string, string]> = [
    ["clients", "clients"],
    ["notes", "notes"],
    ["offers", "offers"],
    ["quotes", "quotes"],
  ];
  for (const [cat, table] of simpleMap) {
    if (has(cat)) {
      await db.execute(
        `UPDATE ${table} SET sync_status = 'pending' WHERE deleted_at IS NULL`
      ).catch(() => {});
    }
  }

  if (has("orders")) {
    await db.execute(
      `UPDATE orders SET sync_status = 'pending' WHERE is_deleted = 0`
    ).catch(() => {});
  }

  if (has("price_lists")) {
    for (const table of ["listino_generale", "listini_vari", "listini_clienti"]) {
      await db.execute(`UPDATE ${table} SET sync_status = 'pending'`).catch(() => {});
    }
  }

  await flushAllPendingOutbox();

  if (has("price_lists")) {
    await import("@/features/price-lists/services/priceListSyncService")
      .then(({ priceListSyncService }) => priceListSyncService.retryPendingChanges())
      .catch(() => {});
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("ddt-data-updated"));
    window.dispatchEvent(new CustomEvent("clients-data-updated"));
    window.dispatchEvent(new CustomEvent("cloud-sync-status-updated"));
  }
}

/**
 * Eseguito all'avvio dopo un ripristino DB completo (.db):
 * spinge su Supabase Master tutte le aree ripristinate dal backup.
 */
export async function executePendingCloudForceRestore(): Promise<boolean> {
  if (!hasPendingCloudForceRestore()) return false;
  await forceRestoreCategoriesToCloud();
  clearPendingCloudForceRestore();
  return true;
}
