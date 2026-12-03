import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockInvoke, mockSupabaseFetch, dbState } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockSupabaseFetch: vi.fn(),
  dbState: { sqlite: null as DatabaseSync | null },
}));

function toSqliteQuery(sql: string, params: unknown[]) {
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

describe("priceListSyncService tombstones (3a)", () => {
  beforeEach(() => {
    dbState.sqlite = new DatabaseSync(":memory:");
    dbState.sqlite.exec(`
      CREATE TABLE listino_generale (
        id TEXT PRIMARY KEY, source_table TEXT, cat TEXT, fornitore TEXT, codice_articolo TEXT,
        data_ref TEXT, descrizione TEXT, descrizione_rich TEXT, um TEXT, perc_pub REAL, prezzo_pubblico REAL,
        perc_prof REAL, prezzo_profess REAL, perc_fatt REAL, prezzo_fattura REAL, prezzo_acquisto REAL,
        aumento REAL, r1 REAL, maga REAL, r2 REAL, perc_iva REAL, note TEXT,
        created_at TEXT, updated_at TEXT, sync_revision TEXT, remote_sync_revision TEXT, cloud_write_key TEXT,
        sync_confirmed_at TEXT
      );
      CREATE TABLE listini_clienti (
        id TEXT PRIMARY KEY, cliente TEXT, fornitore TEXT, codice_articolo TEXT, data_ref TEXT,
        descrizione TEXT, descrizione_rich TEXT, um TEXT, perc_pub REAL, prezzo_pubblico REAL,
        perc_prof REAL, prezzo_profess REAL, perc_fatt REAL, prezzo_fattura REAL, prezzo_acquisto REAL,
        aumento REAL, r1 REAL, maga REAL, r2 REAL, perc_iva REAL, note TEXT,
        note1 TEXT, note2 TEXT, acquisto_eur REAL, perc_acquisto REAL, data_acquisto TEXT,
        acquisto_old REAL, ricarico TEXT, created_at TEXT, updated_at TEXT,
        sync_revision TEXT, remote_sync_revision TEXT, cloud_write_key TEXT, sync_confirmed_at TEXT
      );
      CREATE TABLE pending_cloud_operations (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT, record_id TEXT,
        action TEXT, payload TEXT, project_url TEXT, created_at TEXT
      );
      CREATE TABLE price_list_pull_state (
        project_url TEXT NOT NULL, table_name TEXT NOT NULL, revision TEXT NOT NULL,
        PRIMARY KEY (project_url, table_name)
      );
      INSERT INTO price_list_pull_state VALUES ('https://proj.supabase.co', 'listino_generale', '10');
      INSERT INTO price_list_pull_state VALUES ('https://proj.supabase.co', 'listini_vari', '10');
      INSERT INTO listino_generale (id, source_table, descrizione, sync_revision) VALUES ('gen_1', 'listino_generale', 'Vecchio 1', NULL);
      INSERT INTO listino_generale (id, source_table, descrizione, sync_revision) VALUES ('gen_2', 'listino_generale', 'Tenuto 2', NULL);
    `);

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

  it("removes locally deleted rows via listini_eliminazioni even when insert+delete keeps total count unchanged", async () => {
    mockSupabaseFetch.mockImplementation(async (url: RequestInfo | URL) => {
      const s = String(url);
      if (s.includes("/rest/v1/listino_generale?") && s.includes("last_sync_revision=gt.10")) {
        return new Response(JSON.stringify([{
          id: 3, last_sync_revision: 11, descrizione: "Nuovo 3", created_at: "2026-12-03T08:00:00Z", updated_at: "2026-12-03T08:00:00Z",
        }]), { status: 200 });
      }
      if (s.includes("/rest/v1/listino_generale?") || s.includes("/rest/v1/listini_vari?")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (s.includes("/rest/v1/listini_eliminazioni") && s.includes("table_name=eq.listino_generale")) {
        return new Response(JSON.stringify([{ revision: 12, row_id: 1 }]), {
          status: 200,
          headers: { "content-range": "0-0/1" },
        });
      }
      if (s.includes("/rest/v1/listini_eliminazioni") && s.includes("table_name=eq.listini_vari")) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-range": "*/0" },
        });
      }
      throw new Error(`Unexpected fetch ${s}`);
    });

    const { priceListSyncService } = await import("../priceListSyncService");
    const res = await priceListSyncService.syncIncrementalGeneralFromSupabase();
    expect(res.error).toBeUndefined();

    const ids = (dbState.sqlite!.prepare("SELECT id FROM listino_generale ORDER BY id").all() as Array<{ id: string }>).map((r) => r.id);
    expect(ids).toEqual(["gen_2", "gen_3"]);

    const rev = dbState.sqlite!.prepare("SELECT revision FROM price_list_pull_state WHERE table_name='listino_generale'").get() as { revision: string };
    expect(rev.revision).toBe("12");
  });

  it("falls back to count reconciliation when listini_eliminazioni is not yet deployed (HTTP 404)", async () => {
    const calledUrls: string[] = [];
    mockSupabaseFetch.mockImplementation(async (url: RequestInfo | URL) => {
      const s = String(url);
      calledUrls.push(s);
      if (s.includes("last_sync_revision=gt.")) return new Response(JSON.stringify([]), { status: 200 });
      if (s.includes("/rest/v1/listini_eliminazioni")) return new Response("Not Found", { status: 404 });
      if (s.includes("select=id&limit=1")) {
        return new Response(JSON.stringify([{ id: 2 }]), { status: 200, headers: { "content-range": "0-0/1" } });
      }
      if (s.includes("select=id&order=id.asc")) {
        return new Response(JSON.stringify([{ id: 2 }]), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    const { priceListSyncService } = await import("../priceListSyncService");
    const res = await priceListSyncService.syncIncrementalGeneralFromSupabase();
    expect(res.error).toBeUndefined();
    const ids = (dbState.sqlite!.prepare("SELECT id FROM listino_generale ORDER BY id").all() as Array<{ id: string }>).map((r) => r.id);
    expect(ids).toEqual(["gen_2"]);
    expect(calledUrls.some((u) => u.includes("select=id&order=id.asc"))).toBe(true);
  });
});
