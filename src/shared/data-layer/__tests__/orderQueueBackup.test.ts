import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import type Database from "@tauri-apps/plugin-sql";
import {
  consumeRestoredOrderQueue,
  ORDER_QUEUE_KEY,
  readOrderQueueForBackup,
  readOrderQueueFromSqlite,
  writeOrderQueueToSqlite,
} from "../orderQueueBackup";

function createInMemoryQueueDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE order_offline_queue (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT UNIQUE NOT NULL,
      item_json TEXT NOT NULL
    );
    CREATE TABLE order_queue_restore (
      id INTEGER PRIMARY KEY CHECK(id=1),
      payload TEXT NOT NULL,
      merge_queue INTEGER NOT NULL
    );
  `);
  const toSqliteSql = (sql: string) => sql.replace(/\$(\d+)/g, "?$1");
  return {
    select: async <T,>(sql: string, params: unknown[] = []) =>
      sqlite.prepare(toSqliteSql(sql)).all(...(params as any[])) as T,
    execute: async (sql: string, params: unknown[] = []) =>
      sqlite.prepare(toSqliteSql(sql)).run(...(params as any[])),
  } as unknown as Database;
}

afterEach(() => vi.unstubAllGlobals());

it("ripristina su un profilo vuoto su SQLite e mantiene ordine, identificativi e progetto sui retry", async () => {
  const db = createInMemoryQueueDb();
  const op = {
    id: "first",
    targetId: "order",
    action: "insert" as const,
    timestamp: "2026-11-20",
    projectUrl: "https://project.test",
    payload: { item: 4 },
  };
  const other = { ...op, id: "second", action: "update" as const };

  await db.execute(
    "INSERT OR REPLACE INTO order_queue_restore(id,payload,merge_queue) VALUES(1,$1,$2)",
    [JSON.stringify([op, other]), 0]
  );
  await consumeRestoredOrderQueue(db);
  expect(await readOrderQueueForBackup(db)).toEqual([op, other]);

  // Retry con merge_queue = 1 non duplica operazioni già presenti
  await db.execute(
    "INSERT OR REPLACE INTO order_queue_restore(id,payload,merge_queue) VALUES(1,$1,$2)",
    [JSON.stringify([op, other]), 1]
  );
  await consumeRestoredOrderQueue(db);
  expect(await readOrderQueueForBackup(db)).toEqual([op, other]);

  // Payload corrotto in order_queue_restore fallisce esplicitamente senza svuotare la coda esistente
  await db.execute(
    "INSERT OR REPLACE INTO order_queue_restore(id,payload,merge_queue) VALUES(1,$1,$2)",
    ["broken", 1]
  );
  await expect(consumeRestoredOrderQueue(db)).rejects.toThrow();
  expect(await readOrderQueueFromSqlite(db)).toEqual([op, other]);
});

it("migra automaticamente una coda legacy da localStorage a SQLite e rimuove la chiave legacy", async () => {
  const db = createInMemoryQueueDb();
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  });

  const existing = {
    id: "sqlite-1",
    targetId: "ord_1",
    action: "insert" as const,
    timestamp: "2026-11-20",
    projectUrl: "https://project.test",
  };
  const legacyItem = {
    id: "legacy-2",
    targetId: "ord_2",
    action: "update" as const,
    timestamp: "2026-11-21",
    projectUrl: "https://project.test",
  };

  await writeOrderQueueToSqlite(db, [existing]);
  data.set(ORDER_QUEUE_KEY, JSON.stringify([existing, legacyItem]));

  expect(await readOrderQueueFromSqlite(db)).toEqual([existing, legacyItem]);
  expect(data.has(ORDER_QUEUE_KEY)).toBe(false);
  expect(await readOrderQueueFromSqlite(db)).toEqual([existing, legacyItem]);
});
