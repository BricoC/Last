import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { buildMigrationPlan } from "../migrationPlan";
import { migrationTestDatabase } from "./migrationTestDatabase";

const { invoke, get, pushPendingDdts, syncNotes, syncClients, processOrders, getLastOrderFailure, syncOffers, retryQuotes } =
  vi.hoisted(() => ({
    invoke: vi.fn(),
    get: vi.fn(),
    pushPendingDdts: vi.fn(),
    syncNotes: vi.fn(),
    syncClients: vi.fn(),
    processOrders: vi.fn(),
    getLastOrderFailure: vi.fn(),
    syncOffers: vi.fn(),
    retryQuotes: vi.fn(),
  }));

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-sql", () => ({ default: { get } }));
vi.mock("@/features/ddt-studio/services/ddtCloudPushService", () => ({
  ddtCloudPushService: { pushPendingDdts },
}));
vi.mock("@/features/notes/services/notesSyncService", () => ({
  notesSyncService: { sync: syncNotes },
}));
vi.mock("@/features/clients/services/clientSyncService", () => ({
  clientSyncService: { syncPendingClientsToSupabase: syncClients },
}));
vi.mock("@/features/orders/services/orderSupabaseService", () => ({
  orderSupabaseService: {
    processOfflineQueue: processOrders,
    getLastQueueFailure: getLastOrderFailure,
  },
}));
vi.mock("@/features/offers/services/offersSyncService", () => ({
  offersSyncService: { sync: syncOffers },
}));
vi.mock("@/features/quotes/services/quoteSyncService", () => ({
  QuoteSyncService: { retryPendingChanges: retryQuotes },
}));

import { getDatabase } from "../database";
import { enqueueOutboxItem, getOutboxSummary } from "../offlineOutbox";
import { flushAllPendingOutbox } from "../unifiedOutboxRunner";

const sqlite = new DatabaseSync(":memory:");
const bind = (params: unknown[] = []) =>
  Object.fromEntries(params.map((value, i) => [`$${i + 1}`, value as SQLInputValue]));
type Step = Awaited<ReturnType<typeof buildMigrationPlan>>[number];

describe("unifiedOutboxRunner", () => {
  beforeAll(async () => {
    sqlite.exec("PRAGMA foreign_keys = ON");
    const migrations = migrationTestDatabase(sqlite);
    get.mockReturnValue({
      select: async (sql: string, params?: unknown[]) => sqlite.prepare(sql).all(bind(params)),
      execute: async (sql: string, params?: unknown[]) => ({
        rowsAffected: sqlite.prepare(sql).run(bind(params)).changes,
      }),
    });
    invoke.mockImplementation(async (command: string, payload: any) => {
      if (command === "run_local_migrations") {
        for (const migration of payload.migrations) {
          for (const step of migration.steps as Step[]) {
            if (step.kind === "write") await migrations.execute(step.write.sql, step.write.params);
            else if (step.kind === "addColumn")
              await migrations.addColumnIfMissing(step.table, step.column, step.definition, step.backfill);
            else await migrations.requireEmpty(step.sql, step.message);
          }
        }
      }
    });
    await getDatabase();
  });

  beforeEach(() => {
    sqlite.exec("DELETE FROM offline_outbox;");
    pushPendingDdts.mockResolvedValue({ pushed: 1, deleted: 0, errors: 0 });
    syncNotes.mockResolvedValue({ success: true });
    syncClients.mockResolvedValue({ pushed: 1, deleted: 0 });
    processOrders.mockResolvedValue(1);
    getLastOrderFailure.mockReturnValue(null);
    syncOffers.mockResolvedValue({ success: true });
    retryQuotes.mockResolvedValue(undefined);
  });

  afterAll(() => {
    sqlite.close();
  });

  it("flushes pending outbox items across all entities and clears pending summary", async () => {
    for (const entity of ["note", "client", "order", "offer", "quote"]) {
      await enqueueOutboxItem({
        idempotencyKey: `${entity}:test:1`,
        entity,
        action: "create",
        recordId: `${entity}-1`,
        payload: { id: `${entity}-1` },
        projectUrl: "https://test.supabase.local",
      });
    }

    const before = await getOutboxSummary();
    expect(before.totalPending).toBe(5);
    expect(before.byEntity).toHaveLength(5);

    const flush = await flushAllPendingOutbox();
    expect(flush.summaryBefore.totalPending).toBe(5);
    expect(flush.summaryAfter.totalPending).toBe(0);
    expect(flush.results).toEqual({
      ddt: "ok",
      note: "ok",
      client: "ok",
      order: "ok",
      offer: "ok",
      quote: "ok",
    });
  });

  it("keeps failed entity items pending while confirming healthy ones", async () => {
    await enqueueOutboxItem({
      idempotencyKey: "note:ok:1",
      entity: "note",
      action: "update",
      recordId: "n-1",
      payload: { id: "n-1" },
      projectUrl: "https://test.supabase.local",
    });
    await enqueueOutboxItem({
      idempotencyKey: "offer:fail:1",
      entity: "offer",
      action: "update",
      recordId: "o-1",
      payload: { id: "o-1" },
      projectUrl: "https://test.supabase.local",
    });
    syncOffers.mockResolvedValue({ success: false, error: "503" });

    const flush = await flushAllPendingOutbox();
    expect(flush.results.note).toBe("ok");
    expect(flush.results.offer).toBe("error");
    expect(flush.summaryAfter.totalPending).toBe(1);
    expect(flush.summaryAfter.byEntity[0].entity).toBe("offer");
  });

  it("keeps order outbox items pending when processOfflineQueue records a failure without throwing", async () => {
    await enqueueOutboxItem({
      idempotencyKey: "order:fail:1",
      entity: "order",
      action: "update",
      recordId: "ord-1",
      payload: { id: "ord-1" },
      projectUrl: "https://test.supabase.local",
    });
    processOrders.mockResolvedValue(0);
    getLastOrderFailure.mockReturnValue("2 operazioni ordini non confermate su Supabase");

    const flush = await flushAllPendingOutbox();
    expect(flush.results.order).toBe("error");
    expect(flush.summaryAfter.totalPending).toBe(1);
    expect(flush.summaryAfter.byEntity[0].entity).toBe("order");
  });
});
