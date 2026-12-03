import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderItem } from "../../types/order";
import { setLastKnownSupabaseProjectUrl } from "@/shared/services/supabaseConfigCache";

const sqliteRef = vi.hoisted(() => ({ db: null as DatabaseSync | null }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@/shared/data-layer/database", () => ({
  getDatabase: vi.fn(async () => {
    const sqlite = sqliteRef.db!;
    const toSqliteSql = (sql: string) => sql.replace(/\$(\d+)/g, "?$1");
    return {
      select: async <T,>(sql: string, params: unknown[] = []) =>
        sqlite.prepare(toSqliteSql(sql)).all(...(params as any[])) as T,
      execute: async (sql: string, params: unknown[] = []) =>
        sqlite.prepare(toSqliteSql(sql)).run(...(params as any[])),
    };
  }),
}));

import { OrderSupabaseService } from "../orderSupabaseService";

describe("OrderSupabaseService - SQLite order_offline_queue persistence", () => {
  const originalNavigator = globalThis.navigator;
  const originalLocalStorage = globalThis.localStorage;
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(`
      CREATE TABLE orders (
        id TEXT PRIMARY KEY,
        supabase_id TEXT,
        order_date TEXT,
        supplier_name TEXT,
        article_code TEXT,
        description TEXT,
        quantity TEXT,
        price TEXT,
        ordered_date TEXT,
        notes TEXT,
        user_name TEXT,
        is_archived INTEGER NOT NULL DEFAULT 0,
        is_deleted INTEGER NOT NULL DEFAULT 0,
        highlights TEXT DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        sync_status TEXT NOT NULL DEFAULT 'synced',
        project_url TEXT
      );
      CREATE TABLE order_offline_queue (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT UNIQUE NOT NULL,
        item_json TEXT NOT NULL
      );
    `);
    sqliteRef.db = sqlite;
    setLastKnownSupabaseProjectUrl("https://example.test");

    const store = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
    if (typeof globalThis.window === "undefined") {
      (globalThis as any).window = { dispatchEvent: vi.fn() };
    }
    if (typeof globalThis.CustomEvent === "undefined") {
      (globalThis as any).CustomEvent = class CustomEvent {
        constructor(public type: string, public detail?: unknown) {}
      };
    }
  });

  afterEach(() => {
    sqliteRef.db?.close();
    sqliteRef.db = null;
    Object.defineProperty(globalThis, "navigator", {
      value: originalNavigator,
      configurable: true,
    });
    (globalThis as any).localStorage = originalLocalStorage;
    globalThis.window = originalWindow;
  });

  it("persiste la coda su SQLite tra riavvii e la svuota dopo la sincronizzazione", async () => {
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: false },
      configurable: true,
    });

    const firstSession = new OrderSupabaseService();
    const draft = {
      id: "ord_draft_sqlite_1",
      description: "Articolo offline",
      supplier_name: "Fornitore Test",
    } as unknown as OrderItem;

    await firstSession.saveOrder(draft, true);
    await firstSession.hydrateOfflineQueue();

    const persistedRows = sqliteRef.db!
      .prepare("SELECT item_json FROM order_offline_queue ORDER BY sequence ASC")
      .all() as { item_json: string }[];
    expect(persistedRows).toHaveLength(1);
    expect(JSON.parse(persistedRows[0].item_json)).toMatchObject({
      targetId: "ord_draft_sqlite_1",
      action: "insert",
      projectUrl: "https://example.test",
    });
    expect(localStorage.getItem("last_order_offline_queue")).toBeNull();

    // Simula riavvio con una nuova istanza del servizio
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: true },
      configurable: true,
    });
    const restartedSession = new OrderSupabaseService();
    vi.spyOn(restartedSession, "getClient").mockResolvedValue({
      from: () => ({
        upsert: (rows: Array<{ id: string }>) => ({
          select: async () => ({
            data: [{ created_at: "2026-12-03T08:00:00Z", ...rows[0] }],
            error: null,
          }),
        }),
      }),
    } as any);

    const processed = await restartedSession.processOfflineQueue();
    expect(processed).toBe(1);
    expect(restartedSession.getOfflineQueue()).toEqual([]);

    const remainingRows = sqliteRef.db!
      .prepare("SELECT item_json FROM order_offline_queue")
      .all();
    expect(remainingRows).toEqual([]);
  });

  it("preserva la coda SQLite esistente su cold start offline (AUD-03)", async () => {
    const firstSession = new OrderSupabaseService();
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: false },
      configurable: true,
    });
    await firstSession.saveOrder({
      id: "ord_existing_1",
      description: "Primo ordine",
      supplier_name: "Fornitore 1",
    } as unknown as OrderItem, true);

    // Nuova istanza senza chiamare esplicitamente hydrateOfflineQueue()
    const coldSession = new OrderSupabaseService();
    await coldSession.saveOrder({
      id: "ord_new_2",
      description: "Secondo ordine",
      supplier_name: "Fornitore 2",
    } as unknown as OrderItem, true);

    const persistedRows = sqliteRef.db!
      .prepare("SELECT item_json FROM order_offline_queue ORDER BY sequence ASC")
      .all() as { item_json: string }[];
    expect(persistedRows).toHaveLength(2);
    expect(persistedRows.map((r) => JSON.parse(r.item_json).targetId)).toEqual([
      "ord_existing_1",
      "ord_new_2",
    ]);
  });
});
