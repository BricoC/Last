import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockInvoke, mockSupabaseFetch, dbState } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockSupabaseFetch: vi.fn(),
  dbState: { sqlite: null as DatabaseSync | null },
}));

function toSqliteQuery(sql: string, params: unknown[]) {
  if (!/\$\d+/.test(sql)) {
    return {
      converted: sql,
      expandedParams: params.map((v) => (v === undefined ? null : v)),
    };
  }
  const expandedParams: unknown[] = [];
  const converted = sql.replace(/\$(\d+)/g, (_m, idxText: string) => {
    const val = params[Number(idxText) - 1];
    expandedParams.push(val === undefined ? null : val);
    return "?";
  });
  return { converted, expandedParams };
}

function createSqliteAdapter(sqlite: DatabaseSync) {
  return {
    async select<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> {
      const { converted, expandedParams } = toSqliteQuery(sql, params);
      return sqlite.prepare(converted).all(...(expandedParams as never[])) as T;
    },
    async execute(sql: string, params: unknown[] = []) {
      const { converted, expandedParams } = toSqliteQuery(sql, params);
      const info = sqlite.prepare(converted).run(...(expandedParams as never[]));
      return { rowsAffected: Number(info.changes), lastInsertId: Number(info.lastInsertRowid) };
    },
  };
}

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mockInvoke,
  isTauri: () => true,
}));

vi.mock("@tauri-apps/plugin-updater", () => ({
  check: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-process", () => ({
  relaunch: vi.fn(),
}));

vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn(async () => "0.5.0"),
}));

vi.mock("@/shared/services/supabaseSession", () => ({
  supabaseFetch: mockSupabaseFetch,
}));

vi.mock("@/shared/data-layer/database", () => ({
  getDatabase: vi.fn(async () => createSqliteAdapter(dbState.sqlite!)),
}));

vi.mock("@/shared/data-layer/localDatabaseBatch", () => ({
  applyLocalDatabaseBatch: vi.fn(async (writes: Array<{ sql: string; params: unknown[] }>) => {
    const sqlite = dbState.sqlite!;
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      const adapter = createSqliteAdapter(sqlite);
      for (const w of writes) {
        await adapter.execute(w.sql, w.params ?? []);
      }
      sqlite.exec("COMMIT");
    } catch (err) {
      sqlite.exec("ROLLBACK");
      throw err;
    }
  }),
}));

describe("Audit High Fixes (AUD-17..AUD-23)", () => {
  beforeEach(() => {
    dbState.sqlite = new DatabaseSync(":memory:");
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "load_supabase_config") {
        return { config: { projectUrl: "https://proj.supabase.co", anonKey: "anon" } };
      }
      return null;
    });
  });

  afterEach(() => {
    dbState.sqlite?.close();
    dbState.sqlite = null;
    vi.restoreAllMocks();
  });

  it("AUD-17: excludes status='annullato' DDTs from monthly report counts", async () => {
    dbState.sqlite!.exec(`
      CREATE TABLE ddt_documents (
        id TEXT PRIMARY KEY,
        year INTEGER,
        doc_number INTEGER,
        doc_date TEXT,
        status TEXT,
        deleted_at TEXT
      );
      INSERT INTO ddt_documents VALUES ('d1', 2026, 1, '2026-03-10', 'confermato', NULL);
      INSERT INTO ddt_documents VALUES ('d2', 2026, 2, '2026-03-11', 'annullato', NULL);
      INSERT INTO ddt_documents VALUES ('d3', 2026, 3, '2026-03-12', 'bozza', NULL);
    `);

    const { getDdtMonthlyCounts } = await import("@/features/ddt-studio/services/ddtMonthlyReportDataService");
    const counts = await getDdtMonthlyCounts(2026);
    const march = counts.find((c) => c.month === 3);
    expect(march?.count).toBe(1);
  });

  it("AUD-18: mergeClients preserves UUID sync_revision on listini_clienti and updates quotes_trash.data_json", async () => {
    dbState.sqlite!.exec(`
      CREATE TABLE clients (
        id TEXT PRIMARY KEY, code TEXT, business_name TEXT, address TEXT, city TEXT,
        postal_code TEXT, province TEXT, vat_number TEXT, fiscal_code TEXT, sdi_code TEXT,
        pec TEXT, email TEXT, payment_method TEXT, destination_name TEXT, destination_address TEXT,
        destination_city TEXT, destinations_json TEXT, price_lists_json TEXT, phones_json TEXT,
        notes TEXT, is_active INTEGER, created_at TEXT, updated_at TEXT, deleted_at TEXT,
        sync_status TEXT, project_url TEXT, pending_previous_name TEXT, updated_by TEXT
      );
      CREATE TABLE ddt_documents (id TEXT PRIMARY KEY, client_name TEXT, client_id TEXT, sync_status TEXT, updated_at TEXT, deleted_at TEXT, project_url TEXT);
      CREATE TABLE quotes (id TEXT PRIMARY KEY, client_name TEXT, client_id TEXT, sync_status TEXT, updated_at TEXT, deleted_at TEXT, project_url TEXT);
      CREATE TABLE quotes_trash (id TEXT PRIMARY KEY, client_name TEXT, data_json TEXT, project_url TEXT);
      CREATE TABLE listini_clienti (id TEXT PRIMARY KEY, cliente TEXT, updated_at TEXT, sync_revision TEXT);
      CREATE TABLE listini_clienti_cestino (id TEXT PRIMARY KEY, cliente TEXT);
      CREATE TABLE offers (id TEXT PRIMARY KEY, requester TEXT, updated_at TEXT, sync_status TEXT, project_url TEXT);
      CREATE TABLE offers_trash (id TEXT PRIMARY KEY, requester TEXT, project_url TEXT);

      INSERT INTO clients (id, business_name, is_active, updated_at, project_url)
        VALUES ('c_target', 'ACME SRL', 1, '2026-01-01T00:00:00Z', 'https://proj.supabase.co');
      INSERT INTO clients (id, business_name, is_active, updated_at, project_url)
        VALUES ('c_dup', 'ACME S.R.L.', 1, '2026-01-01T00:00:00Z', 'https://proj.supabase.co');
      INSERT INTO listini_clienti VALUES ('cli_1', 'ACME S.R.L.', '2026-01-01T00:00:00Z', '550e8400-e29b-41d4-a716-446655440000');
      INSERT INTO quotes_trash VALUES ('qt_1', 'ACME S.R.L.', '{"id":"qt_1","client_name":"ACME S.R.L.","client_id":"c_dup"}', 'https://proj.supabase.co');
    `);

    const { clientRepository } = await import("@/features/clients/services/clientRepository");
    await clientRepository.mergeClients("c_target", ["c_dup"]);

    const listino = dbState.sqlite!.prepare("SELECT cliente, sync_revision FROM listini_clienti WHERE id = 'cli_1'").get() as {
      cliente: string;
      sync_revision: string;
    };
    expect(listino.cliente).toBe("ACME SRL");
    expect(listino.sync_revision).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/i);

    const trash = dbState.sqlite!.prepare("SELECT client_name, data_json FROM quotes_trash WHERE id = 'qt_1'").get() as {
      client_name: string;
      data_json: string;
    };
    expect(trash.client_name).toBe("ACME SRL");
    expect(JSON.parse(trash.data_json)).toMatchObject({
      client_name: "ACME SRL",
      client_id: "c_target",
    });
  });

  it("AUD-19: offersSyncService uses keyset pagination and skips deletion when remote total changes mid-pull", async () => {
    dbState.sqlite!.exec(`
      CREATE TABLE offers (
        id TEXT PRIMARY KEY, supabase_id INTEGER, offer_date TEXT, requester TEXT, contact TEXT,
        items_text TEXT, status TEXT, is_urgent INTEGER, is_archived INTEGER,
        created_by TEXT, updated_by TEXT, created_at TEXT, updated_at TEXT,
        sync_status TEXT, project_url TEXT
      );
      CREATE TABLE pending_cloud_operations (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT, record_id TEXT,
        action TEXT, payload TEXT, project_url TEXT, created_at TEXT
      );
      INSERT INTO offers (id, supabase_id, offer_date, requester, items_text, status, sync_status, project_url)
        VALUES ('off_local', 500, '2026-12-01', 'Cliente', 'Art', 'Da preparare', 'synced', 'https://proj.supabase.co');
    `);

    mockSupabaseFetch.mockImplementation(async (url: RequestInfo | URL) => {
      const s = String(url);
      if (s.includes("/rest/v1/offerte")) {
        // Total changes from 2 to 1 (or 1 != 0) -> unstable total, must NOT delete off_local
        return new Response(JSON.stringify([{ id: 1, local_id: "off_1", offer_date: "2026-12-01", requester: "A", items_text: "X", status: "Da preparare" }]), {
          status: 200,
          headers: { "content-range": "0-0/2" },
        });
      }
      throw new Error(`Unexpected fetch ${s}`);
    });

    const { offersSyncService } = await import("@/features/offers/services/offersSyncService");
    const res = await offersSyncService.sync();
    expect(res.success).toBe(true);

    const kept = dbState.sqlite!.prepare("SELECT id FROM offers WHERE id = 'off_local'").get();
    expect(kept).toEqual({ id: "off_local" });
  });

  it("AUD-21: useAppUpdaterStore does not relaunch on install failure and preserves ready state on silent check", async () => {
    const { relaunch } = await import("@tauri-apps/plugin-process");
    const { useAppUpdaterStore } = await import("@/shared/stores/useAppUpdaterStore");
    const fakeUpdate = {
      available: true,
      version: "0.5.1",
      install: vi.fn(async () => {
        throw new Error("Installer blocked");
      }),
      close: vi.fn(async () => {}),
    };
    useAppUpdaterStore.setState({
      status: "ready",
      newVersion: "0.5.1",
      pendingUpdate: fakeUpdate as any,
      errorMessage: null,
    });

    await useAppUpdaterStore.getState().checkForUpdates(true);
    expect(useAppUpdaterStore.getState().status).toBe("ready");

    await useAppUpdaterStore.getState().restartApp();
    expect(relaunch).not.toHaveBeenCalled();
    expect(useAppUpdaterStore.getState().status).toBe("error");
    expect(useAppUpdaterStore.getState().errorMessage).toContain("Installer blocked");
  });

  it("AUD-23: mapHeaderForLocal preserves 'emesso' status and mapLineForLocal maps sconto_pct=0 to empty string", async () => {
    const { mapHeaderForLocal, mapLineForLocal } = await import("../data-import/ddtReadOnlyPreviewService");
    const header = mapHeaderForLocal({
      id: "h1", numero: 1, anno: 2026, data: "2026-12-01", stato: "emesso", cliente: "Test",
    } as any);
    expect(header.status).toBe("emesso");

    const line = mapLineForLocal({
      id: "l1", descrizione: "Art", um: "NR", quantita: 1, prezzo: 10, sconto_pct: 0, importo: 10, iva_pct: 22, prezzo_acquisto: 5,
    } as any, "h1", 1);
    expect(line.discountPct).toBe("");
  });
});
