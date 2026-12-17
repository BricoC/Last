import { getDatabase } from "@/shared/data-layer/database";

const MAX_ROWS_PER_QUERY = 100;

const FORBIDDEN_SQL_KEYWORDS = [
  "INSERT",
  "UPDATE",
  "DELETE",
  "DROP",
  "ALTER",
  "CREATE",
  "REPLACE",
  "TRUNCATE",
  "ATTACH",
  "DETACH",
  "PRAGMA",
  "VACUUM",
  "REINDEX",
  "BEGIN",
  "COMMIT",
  "ROLLBACK",
  "SAVEPOINT",
  "RELEASE",
];

const FORBIDDEN_SENSITIVE_TABLES = [
  "app_users",
  "app_preferences",
  "sqlite_master",
  "sqlite_schema",
];

/**
 * Strips SQL comments and string literals so keyword validation cannot be bypassed
 * or triggered falsely by text inside single-quoted values.
 */
function stripCommentsAndLiterals(sql: string): string {
  return sql
    .replace(/--[^\r\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/"(?:""|[^"])*"/g, '""');
}

export interface SqlValidationResult {
  valid: boolean;
  cleanedSql: string;
  error?: string;
}

/**
 * Validates that a SQL query is a single read-only SELECT or WITH (CTE) statement.
 */
export function validateReadOnlySql(rawSql: string): SqlValidationResult {
  const trimmed = rawSql.trim().replace(/;+\s*$/, "");
  if (!trimmed) {
    return { valid: false, cleanedSql: "", error: "Query SQL vuota." };
  }

  const scrubbed = stripCommentsAndLiterals(trimmed).trim();
  if (!scrubbed) {
    return { valid: false, cleanedSql: "", error: "Query SQL non valida." };
  }

  if (scrubbed.includes(";")) {
    return {
      valid: false,
      cleanedSql: "",
      error: "È consentita una sola istruzione SELECT per volta.",
    };
  }

  if (!/^(SELECT|WITH)\b/i.test(scrubbed)) {
    return {
      valid: false,
      cleanedSql: "",
      error: "Sono consentite solo query di lettura (SELECT o WITH).",
    };
  }

  for (const kw of FORBIDDEN_SQL_KEYWORDS) {
    const pattern = new RegExp(`\\b${kw}\\b`, "i");
    if (pattern.test(scrubbed)) {
      return {
        valid: false,
        cleanedSql: "",
        error: `Operazione non consentita in sola lettura: ${kw}.`,
      };
    }
  }

  for (const tbl of FORBIDDEN_SENSITIVE_TABLES) {
    const tblPattern = new RegExp(`\\b${tbl}\\b`, "i");
    if (tblPattern.test(scrubbed)) {
      return {
        valid: false,
        cleanedSql: "",
        error: `Accesso negato alla tabella protetta: ${tbl}.`,
      };
    }
  }

  return { valid: true, cleanedSql: trimmed };
}

export interface TableSchemaInfo {
  name: string;
  sql: string;
}

/**
 * Reads all user tables and their CREATE TABLE definitions from SQLite sqlite_master.
 */
export async function getDatabaseSchema(): Promise<TableSchemaInfo[]> {
  const db = await getDatabase();
  const rows = await db.select<{ name: string; sql: string }[]>(
    "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL ORDER BY name"
  );
  return rows || [];
}

const INTERNAL_SYSTEM_TABLES = new Set([
  "ddt_pull_state",
  "ddt_pull_seen",
  "ddt_pull_deferred",
  "ddt_sync_snapshots",
  "price_list_pull_state",
  "order_queue_restore",
  "order_offline_queue",
  "pending_cloud_operations",
  "offline_outbox",
  "app_users",
  "app_preferences",
  "ai_chat_sessions",
  "ai_chat_messages",
  "ai_request_logs",
  "ai_usage_daily",
  "schema_migrations",
  "_sqlx_migrations",
  "sqlite_sequence",
]);

/**
 * Extracts column names from a CREATE TABLE SQL string for ultra-compact prompting.
 */
function extractColumnNames(createSql: string): string[] {
  const start = createSql.indexOf("(");
  const end = createSql.lastIndexOf(")");
  if (start === -1 || end === -1 || end <= start) return [];
  const inner = createSql.slice(start + 1, end);

  const cols: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of inner) {
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      cols.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) cols.push(current.trim());

  return cols
    .filter((part) => !/^(PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY|CONSTRAINT)\b/i.test(part))
    .map((part) => part.split(/\s+/)[0].replace(/["`[\]]/g, ""))
    .filter(Boolean);
}

/**
 * Formats the SQLite schema into a compact 1-line-per-table summary (~75% fewer tokens).
 */
export async function getDatabaseSchemaSummary(): Promise<string> {
  const tables = await getDatabaseSchema();
  if (tables.length === 0) {
    return "Nessuna tabella trovata nel database locale.";
  }
  return tables
    .filter((t) => !INTERNAL_SYSTEM_TABLES.has(t.name))
    .map((t) => {
      const cols = extractColumnNames(t.sql);
      return cols.length > 0 ? `- ${t.name}(${cols.join(", ")})` : `- ${t.name}`;
    })
    .join("\n");
}

export interface ReadOnlyQueryExecutionResult {
  success: boolean;
  rows?: Record<string, unknown>[];
  rowCount?: number;
  truncated?: boolean;
  error?: string;
}

/**
 * Executes a validated read-only SELECT query against the local SQLite database.
 */
export async function executeReadOnlySql(rawSql: string): Promise<ReadOnlyQueryExecutionResult> {
  const check = validateReadOnlySql(rawSql);
  if (!check.valid) {
    return { success: false, error: check.error };
  }

  try {
    const db = await getDatabase();
    const rows = await db.select<Record<string, unknown>[]>(check.cleanedSql);
    const total = Array.isArray(rows) ? rows.length : 0;
    const truncated = total > MAX_ROWS_PER_QUERY;
    const sliced = truncated ? rows.slice(0, MAX_ROWS_PER_QUERY) : rows || [];
    return {
      success: true,
      rows: sliced,
      rowCount: total,
      truncated,
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
