import { describe, it, expect, vi, beforeEach } from "vitest";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

let memSqlite: DatabaseSync;

function createSqliteAdapter(sqlite: DatabaseSync) {
  return {
    async select<T>(sql: string, params: unknown[] = []): Promise<T> {
      const stmt = sqlite.prepare(sql);
      if (!params.length) return stmt.all() as T;
      const bound = Object.fromEntries(
        params.map((v, i) => [`$${i + 1}`, (v === undefined ? null : v) as SQLInputValue])
      );
      return stmt.all(bound) as T;
    },
    async execute(sql: string, params: unknown[] = []) {
      const stmt = sqlite.prepare(sql);
      if (!params.length) {
        const res = stmt.run();
        return { rowsAffected: Number(res.changes), lastInsertId: Number(res.lastInsertRowid) };
      }
      const bound = Object.fromEntries(
        params.map((v, i) => [`$${i + 1}`, (v === undefined ? null : v) as SQLInputValue])
      );
      const res = stmt.run(bound);
      return { rowsAffected: Number(res.changes), lastInsertId: Number(res.lastInsertRowid) };
    },
  };
}

const mockFlushAllPendingOutbox = vi.fn();
const mockForceQueueOrders = vi.fn();
const mockGetLastOrderFailure = vi.fn();
const mockPriceListRetry = vi.fn();

vi.mock("@/shared/data-layer/database", () => ({
  getDatabase: async () => createSqliteAdapter(memSqlite),
}));

vi.mock("@/shared/data-layer/unifiedOutboxRunner", () => ({
  flushAllPendingOutbox: (...args: unknown[]) => mockFlushAllPendingOutbox(...args),
}));

vi.mock("@/features/orders/services/orderSupabaseService", () => ({
  orderSupabaseService: {
    forceQueueRestoredOrdersFromSqlite: (...args: unknown[]) => mockForceQueueOrders(...args),
    getLastQueueFailure: (...args: unknown[]) => mockGetLastOrderFailure(...args),
  },
}));

vi.mock("@/features/price-lists/services/priceListSyncService", () => ({
  priceListSyncService: {
    retryPendingChanges: (...args: unknown[]) => mockPriceListRetry(...args),
  },
}));

beforeEach(() => {
  memSqlite = new DatabaseSync(":memory:");
  mockFlushAllPendingOutbox.mockReset();
  mockForceQueueOrders.mockReset();
  mockGetLastOrderFailure.mockReset();
  mockPriceListRetry.mockReset();

  memSqlite.exec(`
    CREATE TABLE ddt_documents (id TEXT PRIMARY KEY, doc_number INTEGER, status TEXT, deleted_at TEXT, sync_status TEXT, cloud_restore_requested INTEGER DEFAULT 0);
    CREATE TABLE clients (id TEXT PRIMARY KEY, deleted_at TEXT, sync_status TEXT);
    CREATE TABLE quotes (id TEXT PRIMARY KEY, deleted_at TEXT, sync_status TEXT);
    CREATE TABLE notes (id TEXT PRIMARY KEY, sync_status TEXT);
    CREATE TABLE offers (id TEXT PRIMARY KEY, sync_status TEXT);
    CREATE TABLE listino_generale (id TEXT PRIMARY KEY, sync_revision TEXT);
    CREATE TABLE listini_clienti (id TEXT PRIMARY KEY, sync_revision TEXT);

    INSERT INTO ddt_documents VALUES ('d1', 1, 'confermato', NULL, 'synced', 0);
    INSERT INTO clients VALUES ('c1', NULL, 'synced');
    INSERT INTO quotes VALUES ('q1', NULL, 'synced');
    INSERT INTO notes VALUES ('n1', 'synced');
    INSERT INTO offers VALUES ('o1', 'synced');
    INSERT INTO listino_generale VALUES ('g1', NULL);
    INSERT INTO listini_clienti VALUES ('lc1', NULL);
  `);
});

describe("cloudForceRestoreService", () => {
  it("marks all restored categories pending (including notes, offers, orders, price_lists) and reports errors honestly", async () => {
    mockFlushAllPendingOutbox.mockResolvedValue({
      summaryBefore: { totalPending: 0, totalConflicts: 0, byEntity: [] },
      summaryAfter: { totalPending: 0, totalConflicts: 0, byEntity: [] },
      results: { ddt: "ok", note: "ok", client: "ok", order: "ok", offer: "ok", quote: "ok" },
    });
    mockForceQueueOrders.mockResolvedValue(1);
    mockGetLastOrderFailure.mockReturnValue(null);
    mockPriceListRetry.mockResolvedValue(undefined);

    const { forceRestoreCategoriesToCloud } = await import("../cloudForceRestoreService");
    const okRes = await forceRestoreCategoriesToCloud();

    expect(okRes).toEqual({ ok: true, errors: [] });
    expect((memSqlite.prepare("SELECT sync_status, cloud_restore_requested FROM ddt_documents WHERE id='d1'").get() as any)).toEqual({ sync_status: "pending", cloud_restore_requested: 1 });
    expect((memSqlite.prepare("SELECT sync_status FROM notes WHERE id='n1'").get() as any).sync_status).toBe("pending");
    expect((memSqlite.prepare("SELECT sync_status FROM offers WHERE id='o1'").get() as any).sync_status).toBe("pending");
    expect((memSqlite.prepare("SELECT sync_revision FROM listino_generale WHERE id='g1'").get() as any).sync_revision).toMatch(/^restore_/);
    expect((memSqlite.prepare("SELECT sync_revision FROM listini_clienti WHERE id='lc1'").get() as any).sync_revision).toMatch(/^restore_/);
    expect(mockForceQueueOrders).toHaveBeenCalledTimes(1);
    expect(mockPriceListRetry).toHaveBeenCalledTimes(1);

    // When a cloud push fails, ok must be false and errors must be populated
    mockFlushAllPendingOutbox.mockResolvedValue({
      summaryBefore: { totalPending: 0, totalConflicts: 0, byEntity: [] },
      summaryAfter: { totalPending: 0, totalConflicts: 0, byEntity: [] },
      results: { ddt: "error", note: "ok", client: "ok", order: "ok", offer: "ok", quote: "ok" },
    });
    mockGetLastOrderFailure.mockReturnValue("Ordini offline");
    const errRes = await forceRestoreCategoriesToCloud();
    expect(errRes.ok).toBe(false);
    expect(errRes.errors.length).toBeGreaterThanOrEqual(2);
  });
});
