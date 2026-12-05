import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { buildMigrationPlan } from "../data-layer/migrationPlan";
import { migrationTestDatabase } from "../data-layer/__tests__/migrationTestDatabase";

const PROJECT_A = "https://project-a.supabase.co";
const PROJECT_B = "https://project-b.supabase.co";
let activeProject = PROJECT_A;

const sqlite = new DatabaseSync(":memory:");
const bind = (params: unknown[] = []) =>
  Object.fromEntries(params.map((v, i) => [`$${i + 1}`, (v === undefined ? null : v) as SQLInputValue]));

const { mockFetch, mockInvoke, dispatchedEvents } = vi.hoisted(() => ({
  mockFetch: vi.fn(),
  mockInvoke: vi.fn(),
  dispatchedEvents: [] as string[],
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async () => () => {},
  once: async () => () => {},
  emit: async () => {},
}));

vi.mock("@tauri-apps/plugin-sql", () => ({
  default: {
    get: () => ({
      select: async (sql: string, params?: unknown[]) => sqlite.prepare(sql).all(bind(params)),
      execute: async (sql: string, params?: unknown[]) => {
        const res = sqlite.prepare(sql).run(bind(params));
        return { rowsAffected: res.changes, lastInsertId: Number(res.lastInsertRowid ?? 0) };
      },
    }),
  },
}));

vi.mock("@/shared/services/supabaseSession", () => ({
  SUPABASE_SESSION_UPDATED: "supabase-session-updated",
  supabaseFetch: (...args: unknown[]) => mockFetch(...args),
  isSupabaseRealtimeConnected: () => false,
  hasSupabaseSession: () => true,
  ensureSupabaseSession: async () => true,
  getSupabaseSessionEmail: () => "audit@example.test",
  subscribeSupabaseSession: () => () => {},
}));

vi.mock("@/shared/services/supabaseRealtimeSubscription", () => ({
  createSupabaseRealtimeSubscription: () => () => {},
}));

import { getDatabase } from "../data-layer/database";
import { invalidateSupabaseConfigCache } from "../services/supabaseConfigCache";
import { ElectronicInvoicesService } from "@/features/invoices/services/electronicInvoicesService";
import { QuoteSyncService } from "@/features/quotes/services/quoteSyncService";
import { clientSyncService } from "@/features/clients/services/clientSyncService";
import { ddtCloudPushService } from "@/features/ddt-studio/services/ddtCloudPushService";
import { buildSnapshotFromLocal } from "@/features/ddt-studio/services/ddtSnapshotBuilders";
import { buildSupabaseDdtPayloads } from "@/features/ddt-studio/services/ddtCloudPayload";
import { flushAllPendingOutbox } from "../data-layer/unifiedOutboxRunner";
import {
  enqueueOutboxItem,
  markOutboxEntitySynced,
} from "../data-layer/offlineOutbox";
import { forceRestoreCategoriesToCloud } from "@/features/settings/services/cloudForceRestoreService";
import { migrateInvoiceIssuerV39 } from "../data-layer/migrations/invoiceIssuerSchema";
import { restorePartialDatabaseAreas } from "@/features/settings/services/backupService";

type Step = Awaited<ReturnType<typeof buildMigrationPlan>>[number];

function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("Audit v0.5.5 Regression Suite (AUD55-01 .. AUD55-11)", () => {
  const originalWindow = globalThis.window;
  const originalCustomEvent = globalThis.CustomEvent;

  beforeAll(async () => {
    (globalThis as any).window = {
      dispatchEvent(ev: { type?: string }) {
        if (ev?.type) dispatchedEvents.push(ev.type);
        return true;
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as any).CustomEvent = class CustomEvent {
      type: string;
      detail: unknown;
      constructor(type: string, opts?: { detail?: unknown }) {
        this.type = type;
        this.detail = opts?.detail;
      }
    };

    sqlite.exec("PRAGMA foreign_keys = ON");
    const migDb = migrationTestDatabase(sqlite);
    mockInvoke.mockImplementation(async (cmd: string, payload?: any) => {
      if (cmd === "initialize_local_database") return;
      if (cmd === "load_supabase_config") {
        return { config: { projectUrl: activeProject, anonKey: "anon-test" } };
      }
      if (cmd === "run_local_migrations") {
        for (const m of payload.migrations) {
          for (const step of m.steps as Step[]) {
            if (step.kind === "write") await migDb.execute(step.write.sql, step.write.params);
            else if (step.kind === "addColumn")
              await migDb.addColumnIfMissing(step.table, step.column, step.definition, step.backfill);
            else await migDb.requireEmpty(step.sql, step.message);
          }
        }
        return;
      }
      if (cmd === "apply_local_database_batch") {
        sqlite.exec("BEGIN IMMEDIATE");
        try {
          for (const w of payload.writes) {
            const r = sqlite.prepare(w.sql).run(bind(w.params));
            if (w.expectedRows != null && r.changes !== w.expectedRows) {
              throw new Error("Riga cambiata");
            }
          }
          sqlite.exec("COMMIT");
        } catch (e) {
          sqlite.exec("ROLLBACK");
          throw e;
        }
        return;
      }
      if (cmd === "restore_partial_sqlite_tables") {
        return 12;
      }
      throw new Error(`Unhandled invoke: ${cmd}`);
    });
    await getDatabase();
  });

  beforeEach(() => {
    activeProject = PROJECT_A;
    invalidateSupabaseConfigCache();
    dispatchedEvents.length = 0;
    mockFetch.mockReset();
    for (const tbl of [
      "supplier_invoice_items",
      "supplier_invoices",
      "app_preferences",
      "offline_outbox",
      "quote_items",
      "quotes",
      "clients",
      "ddt_items",
      "ddt_sync_snapshots",
      "ddt_documents",
      "pending_cloud_operations",
    ]) {
      sqlite.exec(`DELETE FROM ${tbl}`);
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(() => {
    (globalThis as any).window = originalWindow;
    (globalThis as any).CustomEvent = originalCustomEvent;
    sqlite.close();
  });

  it("AUD55-01: incremental invoice sync terminates on a full 1000-row page with unresolved rows without looping", async () => {
    const svc = new ElectronicInvoicesService();
    await (svc as any).saveIncrementalCursor(PROJECT_A, 1, 10);

    let righePages = 0;
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes("/rest/v1/fatture_elettroniche_testate")) {
        return jsonRes([]);
      }
      if (url.includes("/rest/v1/fatture_elettroniche_righe")) {
        righePages++;
        if (righePages === 1) {
          // 1000 rows without invoice_id and without matching local header
          return jsonRes(
            Array.from({ length: 1000 }, (_, i) => ({
              id: 11 + i,
              invoice_id: null,
              fornitore: "Fornitore Mancante",
              numero_documento: "DOC-404",
              data_documento: "2026-01-10",
              anno: 2026,
              numero_linea: i + 1,
              descrizione: `Articolo ${i + 1}`,
              quantita: 1,
              prezzo_unitario: 10,
              prezzo_totale: 10,
            }))
          );
        }
        return jsonRes([]);
      }
      return jsonRes([]);
    });

    const res = await svc.syncIncrementalFromSupabase();
    expect(righePages).toBe(2);
    expect(res).toEqual({ newTestate: 0, newRighe: 0 });
    const cursor = await (svc as any).loadIncrementalCursor(PROJECT_A);
    expect(cursor.lastRigaId).toBe(10);
  });

  it("AUD55-02: incremental invoice sync updates replaced invoices, preserves duplicate-desc lines, and isolates homonymous suppliers", async () => {
    sqlite.exec(`
      INSERT INTO supplier_invoices (id, supplier_name, vat_number, doc_number, doc_date, year, total_amount, taxable_amount, vat_amount, project_url, issuer_key, cloud_upload_pending)
      VALUES
        (1, 'Alpha Srl', '01111111111', 'FT-1', '2026-02-01', 2026, 100, 81.97, 18.03, '${PROJECT_A}', 'vat:01111111111', 0),
        (2, 'Alpha Srl', '02222222222', 'FT-1', '2026-02-01', 2026, 50,  40.98, 9.02,  '${PROJECT_A}', 'vat:02222222222', 0);
      INSERT INTO supplier_invoice_items (invoice_id, supplier_name, doc_number, doc_date, year, line_number, description, quantity, unit_price, total_price, vat_rate)
      VALUES
        (1, 'Alpha Srl', 'FT-1', '2026-02-01', 2026, 1, 'Vite M6', 10, 1.0, 10.0, 22),
        (1, 'Alpha Srl', 'FT-1', '2026-02-01', 2026, 2, 'Bullone vecchio', 5, 2.0, 10.0, 22);
    `);
    const svc = new ElectronicInvoicesService();
    await (svc as any).saveIncrementalCursor(PROJECT_A, 2, 10);

    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes("/rest/v1/fatture_elettroniche_testate?select=*&id=gt.2")) {
        return jsonRes([]);
      }
      if (url.includes("/rest/v1/fatture_elettroniche_righe?select=*&id=gt.10")) {
        return jsonRes([
          { id: 11, invoice_id: 1, fornitore: "Alpha Srl", numero_documento: "FT-1", data_documento: "2026-02-01", anno: 2026, numero_linea: 1, descrizione: "Vite M6", quantita: 10, prezzo_unitario: 9.99, prezzo_totale: 99.9 },
          { id: 12, invoice_id: 1, fornitore: "Alpha Srl", numero_documento: "FT-1", data_documento: "2026-02-01", anno: 2026, numero_linea: 2, descrizione: "Bullone nuovo", quantita: 5, prezzo_unitario: 3.0, prezzo_totale: 15.0 },
          { id: 13, invoice_id: 1, fornitore: "Alpha Srl", numero_documento: "FT-1", data_documento: "2026-02-01", anno: 2026, numero_linea: null, descrizione: "Spese", quantita: 1, prezzo_unitario: 5.0, prezzo_totale: 5.0 },
          { id: 14, invoice_id: 1, fornitore: "Alpha Srl", numero_documento: "FT-1", data_documento: "2026-02-01", anno: 2026, numero_linea: null, descrizione: "Spese", quantita: 1, prezzo_unitario: 7.0, prezzo_totale: 7.0 },
          { id: 15, invoice_id: 2, fornitore: "Alpha Srl", numero_documento: "FT-1", data_documento: "2026-02-01", anno: 2026, numero_linea: 9, descrizione: "Riga di VAT 02222", quantita: 1, prezzo_unitario: 50.0, prezzo_totale: 50.0 },
        ]);
      }
      if (url.includes("/rest/v1/fatture_elettroniche_testate?select=*&id=in.")) {
        return jsonRes([
          { id: 1, fornitore: "Alpha Srl", partita_iva: "01111111111", numero_documento: "FT-1", data_documento: "2026-02-01", anno: 2026, totale_documento: 126.9, imponibile: 104.0, imposta: 22.9 },
          { id: 2, fornitore: "Alpha Srl", partita_iva: "02222222222", numero_documento: "FT-1", data_documento: "2026-02-01", anno: 2026, totale_documento: 50.0, imponibile: 40.98, imposta: 9.02 },
        ]);
      }
      if (url.includes("/rest/v1/fatture_elettroniche_righe?select=*&invoice_id=in.")) {
        return jsonRes([
          { id: 11, invoice_id: 1, fornitore: "Alpha Srl", numero_documento: "FT-1", data_documento: "2026-02-01", anno: 2026, numero_linea: 1, descrizione: "Vite M6", quantita: 10, prezzo_unitario: 9.99, prezzo_totale: 99.9 },
          { id: 12, invoice_id: 1, fornitore: "Alpha Srl", numero_documento: "FT-1", data_documento: "2026-02-01", anno: 2026, numero_linea: 2, descrizione: "Bullone nuovo", quantita: 5, prezzo_unitario: 3.0, prezzo_totale: 15.0 },
          { id: 13, invoice_id: 1, fornitore: "Alpha Srl", numero_documento: "FT-1", data_documento: "2026-02-01", anno: 2026, numero_linea: null, descrizione: "Spese", quantita: 1, prezzo_unitario: 5.0, prezzo_totale: 5.0 },
          { id: 14, invoice_id: 1, fornitore: "Alpha Srl", numero_documento: "FT-1", data_documento: "2026-02-01", anno: 2026, numero_linea: null, descrizione: "Spese", quantita: 1, prezzo_unitario: 7.0, prezzo_totale: 7.0 },
          { id: 15, invoice_id: 2, fornitore: "Alpha Srl", numero_documento: "FT-1", data_documento: "2026-02-01", anno: 2026, numero_linea: 9, descrizione: "Riga di VAT 02222", quantita: 1, prezzo_unitario: 50.0, prezzo_totale: 50.0 },
        ]);
      }
      return jsonRes([]);
    });

    await svc.syncIncrementalFromSupabase();

    const inv1 = sqlite.prepare("SELECT total_amount FROM supplier_invoices WHERE id = 1").get() as any;
    const inv1Items = sqlite.prepare("SELECT description, unit_price FROM supplier_invoice_items WHERE invoice_id = 1 ORDER BY id").all() as any[];
    const inv2Items = sqlite.prepare("SELECT description, unit_price FROM supplier_invoice_items WHERE invoice_id = 2 ORDER BY id").all() as any[];

    expect(inv1.total_amount).toBe(126.9);
    expect(inv1Items.find((r) => r.description === "Vite M6")?.unit_price).toBe(9.99);
    expect(inv1Items.some((r) => r.description === "Bullone vecchio")).toBe(false);
    expect(inv1Items.some((r) => r.description === "Bullone nuovo")).toBe(true);
    expect(inv1Items.filter((r) => r.description === "Spese").length).toBe(2);
    expect(inv2Items.map((r) => r.description)).toEqual(["Riga di VAT 02222"]);
  });

  it("AUD55-03: unifiedOutboxRunner & cloudForceRestoreService propagate QuoteSyncService failures and keep outbox pending", async () => {
    sqlite.exec(`
      INSERT INTO quotes (id, quote_number, year, quote_date, client_name, status, sync_status, project_url, created_at, updated_at, updated_by)
      VALUES ('q-1', 1, 2026, '2026-03-01', 'Cliente Test', 'emesso', 'pending', '${PROJECT_A}', '2026-03-01T10:00:00Z', '2026-03-01T10:00:00Z', 'tester');
    `);
    await enqueueOutboxItem({
      idempotencyKey: "quote:update:q-1:1",
      entity: "quote",
      action: "update",
      recordId: "q-1",
      payload: { id: "q-1" },
      projectUrl: PROJECT_A,
    });

    mockFetch.mockImplementation(async () => jsonRes({ message: "Service Unavailable" }, 503));

    const flushRes = await flushAllPendingOutbox();
    expect(QuoteSyncService.getLastRetryError()).toBeTruthy();
    expect(flushRes.results.quote).toBe("error");
    const outboxRow = sqlite.prepare("SELECT status FROM offline_outbox WHERE entity = 'quote' AND record_id = 'q-1'").get() as any;
    expect(outboxRow.status).toBe("pending");

    const restoreRes = await forceRestoreCategoriesToCloud(["quotes"]);
    expect(restoreRes.ok).toBe(false);
    expect(restoreRes.errors.some((e) => e.startsWith("quote:"))).toBe(true);
  });

  it("AUD55-04: forceRestoreCategoriesToCloud(['ddt']) forces backup state to cloud without snapshot or inverse auto-merge", async () => {
    sqlite.exec(`
      INSERT INTO ddt_documents (id, doc_number, year, doc_date, client_name, internal_notes, status, sync_status, project_url, created_at, updated_at, updated_by)
      VALUES
        ('ddt-no-snap', 10, 2026, '2026-03-01', 'Cliente Backup', 'Orig1', 'emesso', 'synced', '${PROJECT_A}', '2026-03-01T08:00:00Z', '2026-03-01T08:00:00Z', 'tester'),
        ('ddt-with-snap', 11, 2026, '2026-03-01', 'Cliente A', 'Orig2', 'emesso', 'synced', '${PROJECT_A}', '2026-03-01T08:00:00Z', '2026-03-01T08:00:00Z', 'tester');
    `);
    const doc2 = sqlite.prepare("SELECT * FROM ddt_documents WHERE id = 'ddt-with-snap'").get() as any;
    const baseSnap = buildSnapshotFromLocal(doc2, []);
    sqlite.prepare(
      "INSERT INTO ddt_sync_snapshots (ddt_id, remote_ultima_modifica, snapshot_json, updated_at) VALUES (?, ?, ?, ?)"
    ).run("ddt-with-snap", "2026-03-01T08:00:00Z", JSON.stringify(baseSnap), "2026-03-01T08:00:00Z");

    const pushedNotes: Record<string, string | null> = {};
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes("/rest/v1/rpc/last_ddt_snapshot")) {
        const body = JSON.parse(String(init?.body || "{}"));
        const header = buildSupabaseDdtPayloads({ ...(doc2), id: body.p_id, internal_notes: "POST_BACKUP_CLOUD_EDIT" }, []).headerPayload;
        return jsonRes({ revision: "rev-9", deletedAt: null, header: { ...header, ultima_modifica: "2026-03-02T12:00:00Z" }, lines: [] });
      }
      if (url.includes("/rest/v1/rpc/last_write_ddt")) {
        const body = JSON.parse(String(init?.body || "{}"));
        pushedNotes[body.p_header.id] = body.p_header.note;
        expect(body.p_restore).toBe(true);
        return jsonRes({ updatedAt: "2026-03-03T10:00:00Z", revision: "rev-10" });
      }
      return jsonRes([]);
    });

    const res = await forceRestoreCategoriesToCloud(["ddt"]);
    expect(res.ok).toBe(true);
    expect(pushedNotes["ddt-no-snap"]).toBe("Orig1");
    expect(pushedNotes["ddt-with-snap"]).toBe("Orig2");
    const localAfter = sqlite.prepare("SELECT internal_notes, cloud_restore_requested, sync_status FROM ddt_documents WHERE id = 'ddt-with-snap'").get() as any;
    expect(localAfter.internal_notes).toBe("Orig2");
    expect(localAfter.cloud_restore_requested).toBe(0);
    expect(localAfter.sync_status).toBe("synced");
  });

  it("AUD55-05: clientSyncService.syncAllFromSupabase() dispatches clients-data-updated when changes are applied", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes("/rest/v1/clienti")) {
        return jsonRes(
          [{ id: 1, cliente: "NUOVO CLIENTE REMOTO SRL", indirizzo: "Via Roma 1", localita: "Milano (MI)", piva: "01234567890" }],
          200,
          { "content-range": "0-0/1" }
        );
      }
      return jsonRes([]);
    });

    const result = await clientSyncService.syncAllFromSupabase();
    expect(result.imported).toBe(1);
    expect(dispatchedEvents).toContain("clients-data-updated");
  });

  it("AUD55-06 & AUD55-07: outbox avoids premature mark when maxId is undefined, does not block DDT B on DDT A failure, and isolates markOutboxEntitySynced by project_url", async () => {
    // 1) Empty outbox at flush start + mid-sync enqueue must NOT mark new item synced
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes("/rest/v1/note") && (!init?.method || init.method === "GET")) {
        await enqueueOutboxItem({
          idempotencyKey: "note:create:mid-sync:1",
          entity: "note",
          action: "create",
          recordId: "mid-sync",
          payload: {},
          projectUrl: PROJECT_A,
        });
        return jsonRes([]);
      }
      return jsonRes([]);
    });
    await flushAllPendingOutbox();
    const midRow = sqlite.prepare("SELECT status FROM offline_outbox WHERE record_id = 'mid-sync'").get() as any;
    expect(midRow.status).toBe("pending");

    // 2) DDT A fails while DDT B succeeds -> DDT B outbox item is marked synced
    sqlite.exec(`
      INSERT INTO ddt_documents (id, doc_number, year, doc_date, client_name, status, sync_status, project_url, created_at, updated_at, updated_by)
      VALUES
        ('ddt-a', 1, 2026, '2026-03-01', 'Cliente A', 'emesso', 'pending', '${PROJECT_A}', '2026-03-01T08:00:00Z', '2026-03-01T08:00:00Z', 'tester'),
        ('ddt-b', 2, 2026, '2026-03-01', 'Cliente B', 'emesso', 'pending', '${PROJECT_A}', '2026-03-01T08:01:00Z', '2026-03-01T08:01:00Z', 'tester');
    `);
    await enqueueOutboxItem({ idempotencyKey: "ddt:u:a:1", entity: "ddt", action: "update", recordId: "ddt-a", payload: {}, projectUrl: PROJECT_A });
    await enqueueOutboxItem({ idempotencyKey: "ddt:u:b:2", entity: "ddt", action: "update", recordId: "ddt-b", payload: {}, projectUrl: PROJECT_A });

    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes("/rest/v1/rpc/last_ddt_snapshot")) return jsonRes(null);
      if (url.includes("/rest/v1/rpc/last_write_ddt")) {
        const body = JSON.parse(String(init?.body || "{}"));
        if (body.p_header?.id === "ddt-a") return jsonRes({ message: "503" }, 503);
        return jsonRes({ updatedAt: "2026-03-01T08:02:00Z", revision: "rev-1" });
      }
      return jsonRes([]);
    });

    const pushRes = await ddtCloudPushService.pushPendingDdts();
    expect(pushRes).toEqual({ pushed: 1, deleted: 0, errors: 1 });
    const outboxB = sqlite.prepare("SELECT status FROM offline_outbox WHERE record_id = 'ddt-b'").get() as any;
    expect(outboxB.status).toBe("synced");

    // 3) markOutboxEntitySynced(entity, recordId) respects activeProjectUrl
    await enqueueOutboxItem({ idempotencyKey: "ddt:u:shared:1", entity: "ddt", action: "update", recordId: "shared-id", payload: {}, projectUrl: PROJECT_A });
    await markOutboxEntitySynced("ddt", "shared-id", undefined, PROJECT_B);
    const sharedRow = sqlite.prepare("SELECT status FROM offline_outbox WHERE record_id = 'shared-id'").get() as any;
    expect(sharedRow.status).toBe("pending");
  });

  it("AUD55-08: migrateInvoiceIssuerV39 normalizes Italian accented names consistently with PG16/JS", async () => {
    const legacyDb = new DatabaseSync(":memory:");
    legacyDb.exec(`
      CREATE TABLE listino_generale (id TEXT);
      CREATE TABLE listini_clienti (id TEXT);
      CREATE TABLE listini_clienti_cestino (id TEXT);
      CREATE TABLE supplier_invoices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        supplier_name TEXT NOT NULL,
        vat_number TEXT,
        fiscal_code TEXT,
        doc_number TEXT NOT NULL,
        doc_date TEXT NOT NULL,
        year INTEGER NOT NULL,
        total_amount REAL DEFAULT 0,
        taxable_amount REAL DEFAULT 0,
        vat_amount REAL DEFAULT 0,
        payment_method TEXT,
        due_date TEXT,
        iban TEXT,
        bank_name TEXT,
        file_name TEXT,
        notes TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        project_url TEXT,
        UNIQUE(supplier_name, doc_number, doc_date)
      );
      CREATE TABLE supplier_invoice_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_id INTEGER,
        supplier_name TEXT NOT NULL,
        doc_number TEXT NOT NULL,
        doc_date TEXT NOT NULL,
        year INTEGER NOT NULL,
        line_number INTEGER,
        article_code TEXT,
        description TEXT NOT NULL,
        quantity REAL DEFAULT 0,
        unit TEXT,
        unit_price REAL DEFAULT 0,
        discount_1 REAL DEFAULT 0,
        discount_2 REAL DEFAULT 0,
        discount_3 REAL DEFAULT 0,
        discounted_price REAL DEFAULT 0,
        total_price REAL DEFAULT 0,
        vat_rate REAL DEFAULT 22,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO supplier_invoices (supplier_name, doc_number, doc_date, year, project_url)
      VALUES ('Caffè Rossi', 'F-10', '2026-01-01', 2026, '${PROJECT_A}');
    `);
    await migrateInvoiceIssuerV39(migrationTestDatabase(legacyDb));
    const row = legacyDb.prepare("SELECT issuer_key FROM supplier_invoices").get() as any;
    expect(row.issuer_key).toBe("name:CAFFÈ ROSSI");
    legacyDb.close();
  });

  it("AUD55-11: restorePartialDatabaseAreas clears ddt_pull_state and price_list_pull_state", async () => {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS ddt_pull_state (project_url TEXT PRIMARY KEY, revision TEXT NOT NULL, initialized INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS price_list_pull_state (project_url TEXT NOT NULL, table_name TEXT NOT NULL, revision TEXT NOT NULL, PRIMARY KEY (project_url, table_name));
      INSERT OR REPLACE INTO ddt_pull_state (project_url, revision, initialized) VALUES ('${PROJECT_A}', '99', 1);
      INSERT OR REPLACE INTO price_list_pull_state (project_url, table_name, revision) VALUES ('${PROJECT_A}', 'listino_generale', '88');
    `);

    const res = await restorePartialDatabaseAreas("C:\\Backups\\partial.db", ["ddt", "price_lists"]);
    expect(res.success).toBe(true);
    expect(sqlite.prepare("SELECT COUNT(*) AS cnt FROM ddt_pull_state").get()).toEqual({ cnt: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) AS cnt FROM price_list_pull_state").get()).toEqual({ cnt: 0 });
  });
});
