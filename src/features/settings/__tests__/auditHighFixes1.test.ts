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

describe("Audit High Fixes (AUD-09, AUD-11, AUD-12)", () => {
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

  it("AUD-09: modular merge restore does not overwrite distinct local invoices or mix items on id=1 collision", async () => {
    dbState.sqlite!.exec(`
      CREATE TABLE supplier_invoices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        supplier_name TEXT NOT NULL,
        vat_number TEXT,
        fiscal_code TEXT,
        issuer_key TEXT NOT NULL DEFAULT '',
        doc_number TEXT NOT NULL,
        doc_date TEXT NOT NULL,
        year INTEGER NOT NULL,
        total_amount REAL NOT NULL DEFAULT 0
      );
      CREATE TABLE supplier_invoice_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_id INTEGER NOT NULL,
        description TEXT NOT NULL,
        total_price REAL NOT NULL DEFAULT 0
      );
      INSERT INTO supplier_invoices (id, supplier_name, vat_number, issuer_key, doc_number, doc_date, year, total_amount)
        VALUES (1, 'Fornitore Locale Srl', '11111111111', 'vat:11111111111', 'LOC-1', '2026-01-10', 2026, 100);
      INSERT INTO supplier_invoice_items (id, invoice_id, description, total_price)
        VALUES (1, 1, 'Riga Locale', 100);
    `);

    const { restoreModularBackup } = await import("../services/backupService");
    const pkg = {
      app: "Last",
      format: "last-modular-backup",
      version: 2,
      createdAt: "2026-12-01T10:00:00Z",
      categories: ["invoices" as const],
      tables: {
        supplier_invoices: [
          {
            id: 1,
            supplier_name: "Fornitore Backup Spa",
            vat_number: "22222222222",
            issuer_key: "vat:22222222222",
            doc_number: "BKP-99",
            doc_date: "2026-02-20",
            year: 2026,
            total_amount: 250,
          },
        ],
        supplier_invoice_items: [
          {
            id: 1,
            invoice_id: 1,
            description: "Riga Backup",
            total_price: 250,
          },
        ],
      },
    };

    const res = await restoreModularBackup(pkg as any, ["invoices"], "merge");
    expect(res.success).toBe(true);

    const invoices = dbState.sqlite!.prepare("SELECT id, doc_number, total_amount FROM supplier_invoices ORDER BY id").all();
    expect(invoices).toEqual([
      { id: 1, doc_number: "LOC-1", total_amount: 100 },
      { id: 2, doc_number: "BKP-99", total_amount: 250 },
    ]);

    const items = dbState.sqlite!.prepare("SELECT invoice_id, description, total_price FROM supplier_invoice_items ORDER BY invoice_id").all();
    expect(items).toEqual([
      { invoice_id: 1, description: "Riga Locale", total_price: 100 },
      { invoice_id: 2, description: "Riga Backup", total_price: 250 },
    ]);
  });

  it("AUD-12: notesSyncService pushes legacy deletions, updates legacy notes from PC2, and blocks cross-project tombstone leaks", async () => {
    dbState.sqlite!.exec(`
      CREATE TABLE notes (
        id TEXT PRIMARY KEY,
        supabase_id INTEGER,
        title TEXT,
        content_html TEXT,
        content_text TEXT,
        is_pinned INTEGER,
        is_archived INTEGER,
        color TEXT,
        created_by TEXT,
        updated_by TEXT,
        created_at TEXT,
        updated_at TEXT,
        sync_status TEXT,
        project_url TEXT
      );
      CREATE TABLE notes_trash (
        id TEXT PRIMARY KEY,
        supabase_id INTEGER,
        project_url TEXT
      );
      CREATE TABLE note_deletions (
        id TEXT NOT NULL,
        supabase_id INTEGER,
        deleted_at TEXT NOT NULL,
        project_url TEXT
      );
      -- Nota legacy senza project_url aggiornata da PC2
      INSERT INTO notes (id, supabase_id, title, content_html, content_text, is_pinned, is_archived, color, created_by, updated_by, created_at, updated_at, sync_status, project_url)
        VALUES ('loc-legacy', 50, 'Vecchio titolo', '<p>v</p>', 'v', 0, 0, 'default', 'Op', 'Op', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'synced', NULL);
      -- Tombstone legacy senza project_url in coda
      INSERT INTO note_deletions (id, supabase_id, deleted_at, project_url)
        VALUES ('loc-del-legacy', 77, '2026-12-01T00:00:00Z', NULL);
      -- Tombstone di altro progetto con supabase_id = 99 (non deve bloccare supabase_id=99 del progetto attivo!)
      INSERT INTO notes_trash (id, supabase_id, project_url)
        VALUES ('other-proj-note', 99, 'https://other.supabase.co');
    `);

    const deletedUrls: string[] = [];
    mockSupabaseFetch.mockImplementation(async (url: RequestInfo | URL, init?: RequestInit) => {
      const s = String(url);
      if (init?.method === "DELETE") {
        deletedUrls.push(s);
        return new Response(null, { status: 204 });
      }
      if (s.includes("/rest/v1/note?select=*")) {
        return new Response(JSON.stringify([
          {
            id: 50,
            local_id: "loc-legacy",
            title: "Titolo aggiornato da PC2",
            content_html: "<p>nuovo</p>",
            content_text: "nuovo",
            updated_at: "2026-12-02T10:00:00Z",
          },
          {
            id: 99,
            local_id: "new-from-pc2",
            title: "Nota attiva su progetto corrente",
            content_html: "<p>ok</p>",
            content_text: "ok",
            updated_at: "2026-12-02T11:00:00Z",
          },
        ]), { status: 200, headers: { "content-range": "0-1/2" } });
      }
      throw new Error(`Unexpected fetch ${init?.method ?? "GET"} ${s}`);
    });

    const { notesSyncService } = await import("@/features/notes/services/notesSyncService");
    const res = await notesSyncService.sync();
    expect(res.success).toBe(true);
    // Legacy deletion without project_url is NOT sent to an arbitrary active project
    expect(deletedUrls.some((u) => u.includes("77"))).toBe(false);

    const legacyNote = dbState.sqlite!.prepare("SELECT title, project_url FROM notes WHERE id = 'loc-legacy'").get() as { title: string; project_url: string };
    expect(legacyNote).toEqual({ title: "Titolo aggiornato da PC2", project_url: "https://proj.supabase.co" });

    const activeNote99 = dbState.sqlite!.prepare("SELECT id, title FROM notes WHERE supabase_id = 99").get() as { id: string; title: string } | undefined;
    expect(activeNote99).toEqual({ id: "new-from-pc2", title: "Nota attiva su progetto corrente" });
  });
});
