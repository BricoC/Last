import type Database from "@tauri-apps/plugin-sql";
import type { OfflineQueueItem } from "@/features/orders/services/orderSupabaseService";
import { getDatabase } from "./database";
import { applyLocalDatabaseBatch, type SqliteWrite } from "./localDatabaseBatch";

export const ORDER_QUEUE_KEY = "last_order_offline_queue";

export function parseOrderQueue(value: unknown): OfflineQueueItem[] {
  if (!Array.isArray(value) || value.some(item => !item || typeof item.id !== "string" ||
    typeof item.targetId !== "string" || typeof item.action !== "string" || typeof item.timestamp !== "string")) {
    throw new Error("Coda ordini non valida nel backup");
  }
  return value;
}

export function readLegacyLocalStorageOrderQueue(): OfflineQueueItem[] {
  if (typeof localStorage === "undefined" || typeof localStorage.getItem !== "function") {
    return [];
  }
  const raw = localStorage.getItem(ORDER_QUEUE_KEY);
  if (!raw) return [];
  try {
    return parseOrderQueue(JSON.parse(raw));
  } catch {
    return [];
  }
}

function clearLegacyLocalStorageOrderQueue(): void {
  if (typeof localStorage !== "undefined" && typeof localStorage.removeItem === "function") {
    localStorage.removeItem(ORDER_QUEUE_KEY);
  }
}

export async function writeOrderQueueToSqlite(db: Database, queue: OfflineQueueItem[]): Promise<void> {
  try {
    await db.select<{ id: string }[]>("SELECT id FROM order_offline_queue LIMIT 1");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes("no such table")) throw err;
    await db.execute(`CREATE TABLE IF NOT EXISTS order_offline_queue (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT UNIQUE NOT NULL,
      item_json TEXT NOT NULL
    )`);
  }
  const writes: SqliteWrite[] = [
    { sql: "DELETE FROM order_offline_queue", params: [] },
    ...queue.map((item) => ({
      sql: "INSERT INTO order_offline_queue (id, item_json) VALUES ($1, $2)",
      params: [item.id, JSON.stringify(item)],
    })),
  ];
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    await applyLocalDatabaseBatch(writes);
  } else {
    for (const w of writes) {
      await db.execute(w.sql, w.params);
    }
  }
  clearLegacyLocalStorageOrderQueue();
}

export async function readOrderQueueFromSqlite(db: Database): Promise<OfflineQueueItem[]> {
  let rows: { item_json: string }[];
  try {
    rows = await db.select<{ item_json: string }[]>(
      "SELECT item_json FROM order_offline_queue ORDER BY sequence ASC"
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("no such table")) {
      return readLegacyLocalStorageOrderQueue();
    }
    throw err;
  }

  const sqliteItems = parseOrderQueue(
    rows
      .filter((row) => typeof row?.item_json === "string")
      .map((row) => JSON.parse(row.item_json))
  );
  const legacyItems = readLegacyLocalStorageOrderQueue();
  if (legacyItems.length > 0) {
    const ids = new Set(sqliteItems.map((item) => item.id));
    const merged = [...sqliteItems, ...legacyItems.filter((item) => !ids.has(item.id))];
    try {
      await writeOrderQueueToSqlite(db, merged);
    } catch {
      // Non-fatal in read-only or mocked DB contexts
    }
    return merged;
  }
  return sqliteItems;
}

export async function readOrderQueueForBackup(db?: Database): Promise<OfflineQueueItem[]> {
  const targetDb = db ?? await getDatabase();
  return readOrderQueueFromSqlite(targetDb);
}

// This table is populated only by a restore or inside a physical backup snapshot.
export async function consumeRestoredOrderQueue(db: Database): Promise<void> {
  const [row] = await db.select<{ payload: string; merge_queue: number }[]>(
    "SELECT payload, merge_queue FROM order_queue_restore WHERE id=1"
  );
  if (!row) return;
  const imported = parseOrderQueue(JSON.parse(row.payload));
  const current = row.merge_queue ? await readOrderQueueFromSqlite(db) : [];
  const ids = new Set(current.map(item => item.id));
  const combined = [...current, ...imported.filter(item => !ids.has(item.id))];
  await writeOrderQueueToSqlite(db, combined);
  await db.execute("DELETE FROM order_queue_restore WHERE id=1 AND payload=$1 AND merge_queue=$2", [row.payload, row.merge_queue]);
}
