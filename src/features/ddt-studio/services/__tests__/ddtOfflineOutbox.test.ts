import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { buildMigrationPlan } from "@/shared/data-layer/migrationPlan";
import { migrationTestDatabase } from "@/shared/data-layer/__tests__/migrationTestDatabase";

const { invoke, get, fetch } = vi.hoisted(() => ({
  invoke: vi.fn(),
  get: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-sql", () => ({ default: { get } }));
vi.mock("@/shared/services/supabaseSession", () => ({ supabaseFetch: fetch }));

import { getDatabase } from "@/shared/data-layer/database";
import {
  enqueueOutboxItem,
  getOutboxConflicts,
  getOutboxSummary,
  listPendingOutboxItems,
  markOutboxItemConflict,
  markOutboxItemSynced,
} from "@/shared/data-layer/offlineOutbox";
import { ddtRepository } from "../ddtRepository";
import { setCanIssueOfflineDdt } from "@/shared/services/stationOfflinePolicy";

const sqlite = new DatabaseSync(":memory:");
const bind = (params: unknown[] = []) =>
  Object.fromEntries(params.map((value, i) => [`$${i + 1}`, value as SQLInputValue]));
type Step = Awaited<ReturnType<typeof buildMigrationPlan>>[number];

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
  };
}

describe("DDT offline_outbox & station policy", () => {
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
      if (command === "load_supabase_config") {
        return { config: { projectUrl: "https://test.supabase.local", anonKey: "anon" } };
      }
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
      if (command === "save_ddt_transaction") {
        const p = payload.payload;
        sqlite.prepare(`
          INSERT INTO ddt_documents (
            id, doc_number, year, series, doc_date, status, updated_at, updated_by,
            client_name, transport_reason, account_or_balance, carriage_terms,
            total_taxable_subunits, total_vat_subunits, total_document_subunits,
            created_at, sync_status, project_url
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'pending',$17)
        `).run({
          $1: p.id, $2: p.doc_number, $3: p.year, $4: p.series, $5: p.doc_date,
          $6: p.status, $7: p.updated_at, $8: p.updated_by, $9: p.client_name,
          $10: p.transport_reason, $11: p.account_or_balance, $12: p.carriage_terms,
          $13: p.total_taxable_subunits, $14: p.total_vat_subunits, $15: p.total_document_subunits,
          $16: p.updated_at, $17: p.project_url,
        });
      }
    });

    await getDatabase();
  });

  beforeEach(() => {
    sqlite.exec("DELETE FROM offline_outbox; DELETE FROM ddt_documents;");
    vi.stubGlobal("window", {
      localStorage: createMemoryStorage(),
      dispatchEvent: vi.fn(),
    });
    vi.stubGlobal("navigator", { onLine: false });
    fetch.mockRejectedValue(new Error("NETWORK_OFFLINE"));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    sqlite.close();
  });

  it("blocks emitting a new DDT offline on non-Banco workstations", async () => {
    setCanIssueOfflineDdt(false);
    await expect(
      ddtRepository.emitDdt(
        { client_name: "ROSSI SRL", year: 2026, doc_date: "2026-12-04" },
        [{ description: "Tavola abete", quantity: "2", unit_price: undefined }]
      )
    ).rejects.toThrow("solo la postazione Banco");
  });

  it("allows Banco to emit a definitive DDT offline and queues it in offline_outbox", async () => {
    setCanIssueOfflineDdt(true);
    const saved = await ddtRepository.emitDdt(
      { client_name: "BIANCHI SRL", year: 2026, doc_date: "2026-12-04" },
      [{ description: "Tavola abete", quantity: "2", unit_price: undefined }]
    );

    expect(saved.doc_number).toBe(1);
    const pending = await listPendingOutboxItems("ddt");
    expect(pending).toHaveLength(1);
    expect(pending[0].record_id).toBe(saved.id);
    expect(pending[0].action).toBe("create");
  });

  it("tracks conflict snapshot and resolves back to synced", async () => {
    await enqueueOutboxItem({
      idempotencyKey: "ddt:doc-1:t1",
      entity: "ddt",
      action: "update",
      recordId: "doc-1",
      payload: { note: "Locale" },
      expectedUpdatedAt: "2026-12-04T08:00:00Z",
      projectUrl: "https://test.supabase.local",
    });

    const pending = await listPendingOutboxItems("ddt");
    expect(pending).toHaveLength(1);

    await markOutboxItemConflict(pending[0].id, [{ field: "note", localValue: "Locale", remoteValue: "Cloud" }]);
    const conflicts = await getOutboxConflicts("ddt");
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].remote_snapshot_json).toContain("Cloud");

    await markOutboxItemSynced(conflicts[0].id);
    expect(await getOutboxConflicts("ddt")).toHaveLength(0);
    expect(await listPendingOutboxItems("ddt")).toHaveLength(0);
  });

  it("isolates pending outbox items and summary by active project_url", async () => {
    await enqueueOutboxItem({
      idempotencyKey: "ddt:projA:1",
      entity: "ddt",
      action: "update",
      recordId: "doc-a",
      payload: { id: "doc-a" },
      projectUrl: "https://proj-a.supabase.local",
    });
    await enqueueOutboxItem({
      idempotencyKey: "ddt:projB:1",
      entity: "ddt",
      action: "update",
      recordId: "doc-b",
      payload: { id: "doc-b" },
      projectUrl: "https://proj-b.supabase.local",
    });

    const listA = await listPendingOutboxItems("ddt", "https://proj-a.supabase.local");
    expect(listA.map((item) => item.record_id)).toEqual(["doc-a"]);

    const summaryA = await getOutboxSummary("https://proj-a.supabase.local");
    expect(summaryA.totalPending).toBe(1);
    expect(summaryA.byEntity).toEqual([{ entity: "ddt", pending: 1, conflicts: 0 }]);
  });

  it("blocks createPlaceholderDdt and restoreDdt('new_number') offline on non-Banco workstations", async () => {
    setCanIssueOfflineDdt(false);
    await expect(ddtRepository.createPlaceholderDdt(2026, 99)).rejects.toThrow("solo la postazione Banco");

    sqlite.prepare(`
      INSERT INTO ddt_documents (
        id, doc_number, year, series, doc_date, status, updated_at, updated_by,
        client_name, transport_reason, account_or_balance, carriage_terms,
        total_taxable_subunits, total_vat_subunits, total_document_subunits,
        created_at, deleted_at, sync_status, project_url
      ) VALUES (
        'ddt-del-1', 5, 2026, '', '2026-12-04', 'confermato', '2026-12-04T09:00:00Z', 'Op',
        'ROSSI SRL', 'Vendita', 'A', 'Franco', 0, 0, 0, '2026-12-04T09:00:00Z', '2026-12-04T10:00:00Z', 'synced', 'https://test.supabase.local'
      )
    `).run();

    await expect(ddtRepository.restoreDdt("ddt-del-1", "new_number")).rejects.toThrow("solo la postazione Banco");
  });
});
