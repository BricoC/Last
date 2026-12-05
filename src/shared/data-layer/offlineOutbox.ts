import { getDatabase } from "./database";
import {
  getLastKnownSupabaseProjectUrl,
  matchesActiveSupabaseProject,
  normalizeSupabaseProjectUrl,
} from "@/shared/services/supabaseConfigCache";

export type OutboxStatus = "pending" | "synced" | "conflict" | "error";

export interface OfflineOutboxItem {
  id: number;
  idempotency_key: string;
  entity: string;
  action: "create" | "update" | "delete" | string;
  record_id: string;
  payload_json: string;
  expected_updated_at: string | null;
  created_at: string;
  status: OutboxStatus;
  attempts: number;
  last_error: string | null;
  remote_snapshot_json: string | null;
  project_url: string | null;
}

export interface EnqueueOutboxParams {
  idempotencyKey: string;
  entity: string;
  action: "create" | "update" | "delete" | string;
  recordId: string;
  payload: unknown;
  expectedUpdatedAt?: string | null;
  projectUrl?: string | null;
}

export async function enqueueOutboxItem(params: EnqueueOutboxParams): Promise<void> {
  const db = await getDatabase();
  const projectUrl = normalizeSupabaseProjectUrl(
    params.projectUrl !== undefined ? params.projectUrl : getLastKnownSupabaseProjectUrl()
  );

  await db.execute(
    `INSERT INTO offline_outbox (
       idempotency_key, entity, action, record_id, payload_json,
       expected_updated_at, created_at, status, project_url
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8)
     ON CONFLICT(idempotency_key) DO UPDATE SET
       payload_json = excluded.payload_json,
       expected_updated_at = COALESCE(excluded.expected_updated_at, offline_outbox.expected_updated_at),
       status = 'pending',
       last_error = NULL`,
    [
      params.idempotencyKey,
      params.entity,
      params.action,
      params.recordId,
      JSON.stringify(params.payload),
      params.expectedUpdatedAt ?? null,
      new Date().toISOString(),
      projectUrl,
    ]
  );
}

function resolveProjectScope(activeProjectUrl?: string | null): string | null {
  return activeProjectUrl !== undefined
    ? normalizeSupabaseProjectUrl(activeProjectUrl)
    : getLastKnownSupabaseProjectUrl();
}

function matchesProjectScope(
  recordProjectUrl: string | null | undefined,
  activeProjectUrl: string | null,
): boolean {
  if (!activeProjectUrl || !recordProjectUrl) return true;
  return matchesActiveSupabaseProject(recordProjectUrl, activeProjectUrl);
}

export async function listPendingOutboxItems(
  entity?: string,
  activeProjectUrl?: string | null,
): Promise<OfflineOutboxItem[]> {
  const db = await getDatabase();
  const rows = entity
    ? await db.select<OfflineOutboxItem[]>(
        `SELECT * FROM offline_outbox WHERE status = 'pending' AND entity = $1 ORDER BY id ASC`,
        [entity]
      )
    : await db.select<OfflineOutboxItem[]>(
        `SELECT * FROM offline_outbox WHERE status = 'pending' ORDER BY id ASC`
      );
  if (!Array.isArray(rows)) return [];
  const scope = resolveProjectScope(activeProjectUrl);
  return rows.filter((row) => matchesProjectScope(row.project_url, scope));
}

export async function getOutboxConflicts(
  entity?: string,
  activeProjectUrl?: string | null,
): Promise<OfflineOutboxItem[]> {
  const db = await getDatabase();
  const rows = entity
    ? await db.select<OfflineOutboxItem[]>(
        `SELECT * FROM offline_outbox WHERE status = 'conflict' AND entity = $1 ORDER BY id ASC`,
        [entity]
      )
    : await db.select<OfflineOutboxItem[]>(
        `SELECT * FROM offline_outbox WHERE status = 'conflict' ORDER BY id ASC`
      );
  if (!Array.isArray(rows)) return [];
  const scope = resolveProjectScope(activeProjectUrl);
  return rows.filter((row) => matchesProjectScope(row.project_url, scope));
}

export async function getPendingOutboxMaxId(entity: string): Promise<number | undefined> {
  try {
    const db = await getDatabase();
    const rows = await db.select<Array<{ max_id: number | null }>>(
      `SELECT MAX(id) AS max_id FROM offline_outbox WHERE entity = $1 AND status = 'pending'`,
      [entity]
    );
    const maxId = Array.isArray(rows) ? rows[0]?.max_id : null;
    return typeof maxId === "number" && Number.isFinite(maxId) ? maxId : undefined;
  } catch {
    return undefined;
  }
}

export async function markOutboxItemSynced(id: number): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    `UPDATE offline_outbox SET status = 'synced', last_error = NULL, remote_snapshot_json = NULL WHERE id = $1`,
    [id]
  );
}

export async function markOutboxItemConflict(
  id: number,
  remoteSnapshot: unknown,
  message = "Modificato su Supabase mentre la postazione era offline"
): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    `UPDATE offline_outbox
     SET status = 'conflict',
         attempts = attempts + 1,
         remote_snapshot_json = $1,
         last_error = $2
     WHERE id = $3`,
    [JSON.stringify(remoteSnapshot), message, id]
  );
}

export async function markOutboxItemRetryError(id: number, errorMessage: string): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    `UPDATE offline_outbox
     SET attempts = attempts + 1,
         last_error = $1
     WHERE id = $2`,
    [errorMessage, id]
  );
}

/**
 * Helper non-bloccante per registrare una scrittura locale nella coda unica offline_outbox.
 */
export function recordOutboxChange(
  entity: string,
  action: "create" | "update" | "delete" | string,
  recordId: string,
  payload: unknown,
  expectedUpdatedAt?: string | null,
  projectUrl?: string | null
): void {
  const stamp = new Date().toISOString();
  void enqueueOutboxItem({
    idempotencyKey: `${entity}:${action}:${recordId}:${stamp}`,
    entity,
    action,
    recordId,
    payload,
    expectedUpdatedAt: expectedUpdatedAt ?? null,
    projectUrl,
  }).catch(() => {});
}

export async function markOutboxEntitySynced(
  entity: string,
  recordId?: string,
  maxId?: number,
  activeProjectUrl?: string | null,
): Promise<void> {
  try {
    const db = await getDatabase();
    const scope = resolveProjectScope(activeProjectUrl);
    if (recordId) {
      const params: unknown[] = [entity, recordId];
      let sql = `UPDATE offline_outbox SET status = 'synced', last_error = NULL, remote_snapshot_json = NULL
         WHERE entity = $1 AND record_id = $2 AND status IN ('pending', 'conflict')`;
      if (maxId !== undefined) {
        params.push(maxId);
        sql += ` AND id <= $${params.length}`;
      }
      if (scope) {
        params.push(scope);
        sql += ` AND (project_url IS NULL OR LOWER(RTRIM(TRIM(project_url), '/')) = $${params.length})`;
      }
      await db.execute(sql, params);
    } else {
      const params: unknown[] = [entity];
      let sql = `UPDATE offline_outbox SET status = 'synced', last_error = NULL, remote_snapshot_json = NULL
         WHERE entity = $1 AND status = 'pending'`;
      if (maxId !== undefined) {
        params.push(maxId);
        sql += ` AND id <= $${params.length}`;
      }
      if (scope) {
        params.push(scope);
        sql += ` AND (project_url IS NULL OR LOWER(RTRIM(TRIM(project_url), '/')) = $${params.length})`;
      }
      await db.execute(sql, params);
    }
  } catch {
    // Non-blocking in test mocks without offline_outbox table
  }
}

export interface OutboxEntitySummary {
  entity: string;
  pending: number;
  conflicts: number;
}

export interface OutboxSummary {
  totalPending: number;
  totalConflicts: number;
  byEntity: OutboxEntitySummary[];
}

export async function getOutboxSummary(activeProjectUrl?: string | null): Promise<OutboxSummary> {
  try {
    const db = await getDatabase();
    const rows = await db.select<Array<{ entity: string; status: string; project_url?: string | null; cnt?: number }>>(
      `SELECT entity, status, project_url
       FROM offline_outbox
       WHERE status IN ('pending', 'conflict')`
    );
    if (!Array.isArray(rows)) {
      return { totalPending: 0, totalConflicts: 0, byEntity: [] };
    }
    const scope = resolveProjectScope(activeProjectUrl);
    const map = new Map<string, OutboxEntitySummary>();
    let totalPending = 0;
    let totalConflicts = 0;
    for (const row of rows) {
      if (!matchesProjectScope(row.project_url, scope)) continue;
      const entry = map.get(row.entity) ?? { entity: row.entity, pending: 0, conflicts: 0 };
      const count = row.cnt !== undefined ? Number(row.cnt) || 0 : 1;
      if (row.status === "pending") {
        entry.pending += count;
        totalPending += count;
      } else if (row.status === "conflict") {
        entry.conflicts += count;
        totalConflicts += count;
      }
      map.set(row.entity, entry);
    }
    return {
      totalPending,
      totalConflicts,
      byEntity: Array.from(map.values()).sort((a, b) => a.entity.localeCompare(b.entity)),
    };
  } catch {
    return { totalPending: 0, totalConflicts: 0, byEntity: [] };
  }
}
