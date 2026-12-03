import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockInvoke, mockReadDdtChangePage, dbState } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockReadDdtChangePage: vi.fn(),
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

vi.mock("@/features/ddt-studio/services/ddtCloudPull", () => ({
  readDdtChangePage: mockReadDdtChangePage,
}));

vi.mock("@/shared/data-layer/database", () => ({
  getDatabase: vi.fn(async () => createSqliteAdapter(dbState.sqlite!)),
}));

describe("AUD-02: importAllReadableSupabaseDdts ddt_pull_state", () => {
  beforeEach(() => {
    dbState.sqlite = new DatabaseSync(":memory:");
    dbState.sqlite.exec(`
      CREATE TABLE ddt_pull_state (
        project_url TEXT PRIMARY KEY,
        revision TEXT NOT NULL,
        initialized INTEGER NOT NULL DEFAULT 1
      );
    `);

    mockReadDdtChangePage
      .mockResolvedValueOnce([
        {
          id: "ddt_10",
          revision: "42",
          document: {
            header: {
              id: "ddt_10",
              numero: 100,
              serie: "A",
              anno: 2026,
              data_documento: "2026-12-01",
              cliente: "Cliente Demo",
              causale: "Vendita",
              updated_at: "2026-12-01T10:00:00Z",
              created_at: "2026-12-01T10:00:00Z",
              last_sync_revision: 42,
            },
            lines: [],
          },
        },
      ])
      .mockResolvedValueOnce([]);

    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "import_supabase_ddt_into_local") {
        return {
          importedHeaders: 1,
          importedLines: 0,
          alreadyPresent: 0,
          conflicts: 0,
          duplicateCloudHeaders: 0,
          orphanLines: 0,
          lineIdConflicts: 0,
          backupPath: null,
        };
      }
      return null;
    });
  });

  afterEach(() => {
    dbState.sqlite?.close();
    dbState.sqlite = null;
    vi.restoreAllMocks();
  });

  it("writes ddt_pull_state without non-existent updated_at column", async () => {
    const { importAllReadableSupabaseDdts } = await import("../data-import/ddtReadOnlyPreviewService");
    const result = await importAllReadableSupabaseDdts("https://proj.supabase.co", "anon-key");
    expect(result.importedHeaders).toBe(1);

    const pullState = dbState.sqlite!
      .prepare("SELECT project_url, revision, initialized FROM ddt_pull_state")
      .get() as { project_url: string; revision: string; initialized: number };
    expect(pullState).toEqual({
      project_url: "https://proj.supabase.co",
      revision: "42",
      initialized: 1,
    });
  });
});
