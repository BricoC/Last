import { supabaseFetch } from "@/shared/services/supabaseSession";
import { invoke } from "@tauri-apps/api/core";
import { getDatabase } from "@/shared/data-layer/database";
import { matchesActiveSupabaseProject } from "@/shared/services/supabaseConfigCache";
import type {
  AttendanceEmployee,
  AttendanceEntry,
  AttendanceMonthState,
  AttendanceSettings,
} from "../types/attendance";

interface SupabaseConfig {
  projectUrl: string;
  anonKey: string;
}

interface ConfigStatus {
  config: SupabaseConfig | null;
  isValid: boolean;
}

export interface AttendanceSyncResult {
  success: boolean;
  pushed: number;
  pulled: number;
  error?: string;
}

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

export class AttendanceSyncService {
  private activeSync: Promise<AttendanceSyncResult> | null = null;

  private async getSupabaseCredentials(): Promise<SupabaseConfig | null> {
    try {
      const res = await invoke<ConfigStatus>("load_supabase_config").catch(() => null);
      if (res?.config?.projectUrl && res?.config?.anonKey) {
        return {
          projectUrl: res.config.projectUrl.replace(/\/$/, ""),
          anonKey: res.config.anonKey,
        };
      }
    } catch {
      // Offline o fuori da Tauri
    }
    return null;
  }

  public sync(): Promise<AttendanceSyncResult> {
    if (this.activeSync) return this.activeSync;
    this.activeSync = this.runSync().finally(() => {
      this.activeSync = null;
    });
    return this.activeSync;
  }

  private async runSync(): Promise<AttendanceSyncResult> {
    const creds = await this.getSupabaseCredentials();
    if (!creds) {
      return { success: false, pushed: 0, pulled: 0, error: "Supabase non configurato" };
    }

    const activeProjectUrl = normalizeUrl(creds.projectUrl);
    const db = await getDatabase();
    let pushed = 0;
    let pulled = 0;

    const upsertTable = async (
      table: string,
      conflictCol: string,
      rows: Record<string, unknown>[],
      onSynced: (row: Record<string, unknown>) => Promise<void>
    ) => {
      for (const row of rows) {
        const url = new URL(`/rest/v1/${table}?on_conflict=${conflictCol}`, creds.projectUrl);
        const res = await supabaseFetch(url.toString(), {
          method: "POST",
          headers: {
            apikey: creds.anonKey,
            "Content-Type": "application/json",
            Prefer: "resolution=merge-duplicates,return=minimal",
          },
          body: JSON.stringify(row),
        });
        if (!res.ok) {
          const text = await res.text().catch(() => res.statusText);
          throw new Error(`Sync ${table} HTTP ${res.status}: ${text}`);
        }
        await onSynced(row);
        pushed += 1;
      }
    };

    try {
      // 1. PUSH pending employees
      const pendingEmps = await db.select<AttendanceEmployee[]>(
        `SELECT * FROM attendance_employees WHERE sync_status = 'pending'`
      );
      await upsertTable(
        "attendance_employees",
        "id",
        pendingEmps
          .filter((e) => !e.project_url || matchesActiveSupabaseProject(e.project_url, activeProjectUrl))
          .map((e) => ({
            id: e.id,
            name: e.name,
            color: e.color,
            free_afternoon_weekday: e.free_afternoon_weekday,
            saturday_off_ref_date: e.saturday_off_ref_date,
            standard_day_hours: Number(e.standard_day_hours ?? 8),
            standard_overtime_hours: Number(e.standard_overtime_hours ?? 0.5),
            sort_order: Number(e.sort_order ?? 0),
            is_active: Boolean(e.is_active),
            created_at: e.created_at,
            updated_at: e.updated_at,
            updated_by: e.updated_by || "Operatore",
            deleted_at: e.deleted_at ?? null,
          })),
        async (row) => {
          await db.execute(
            `UPDATE attendance_employees SET sync_status = 'synced', project_url = $2 WHERE id = $1 AND updated_at = $3`,
            [row.id, activeProjectUrl, row.updated_at]
          );
        }
      );

      // 2. PUSH pending entries
      const pendingEntries = await db.select<AttendanceEntry[]>(
        `SELECT * FROM attendance_entries WHERE sync_status = 'pending'`
      );
      await upsertTable(
        "attendance_entries",
        "id",
        pendingEntries
          .filter((e) => !e.project_url || matchesActiveSupabaseProject(e.project_url, activeProjectUrl))
          .map((e) => ({
            id: e.id,
            employee_id: e.employee_id,
            work_date: e.work_date,
            entry_type: e.entry_type,
            hours: e.hours,
            certificate_code: e.certificate_code ?? null,
            note: e.note ?? null,
            created_at: e.created_at,
            updated_at: e.updated_at,
            updated_by: e.updated_by || "Operatore",
            deleted_at: e.deleted_at ?? null,
          })),
        async (row) => {
          await db.execute(
            `UPDATE attendance_entries SET sync_status = 'synced', project_url = $2 WHERE id = $1 AND updated_at = $3`,
            [row.id, activeProjectUrl, row.updated_at]
          );
        }
      );

      // 3. PUSH pending months
      const pendingMonths = await db.select<AttendanceMonthState[]>(
        `SELECT * FROM attendance_months WHERE sync_status = 'pending'`
      );
      await upsertTable(
        "attendance_months",
        "month_key",
        pendingMonths
          .filter((m) => !m.project_url || matchesActiveSupabaseProject(m.project_url, activeProjectUrl))
          .map((m) => ({
            month_key: m.month_key,
            status: m.status,
            sent_at: m.sent_at ?? null,
            sent_to: m.sent_to ?? null,
            email_snapshot: m.email_snapshot ?? null,
            created_at: m.created_at,
            updated_at: m.updated_at,
            updated_by: m.updated_by || "Operatore",
          })),
        async (row) => {
          await db.execute(
            `UPDATE attendance_months SET sync_status = 'synced', project_url = $2 WHERE month_key = $1 AND updated_at = $3`,
            [row.month_key, activeProjectUrl, row.updated_at]
          );
        }
      );

      // 4. PUSH pending settings
      const pendingSettings = await db.select<AttendanceSettings[]>(
        `SELECT * FROM attendance_settings WHERE sync_status = 'pending'`
      );
      await upsertTable(
        "attendance_settings",
        "id",
        pendingSettings
          .filter((s) => !s.project_url || matchesActiveSupabaseProject(s.project_url, activeProjectUrl))
          .map((s) => ({
            id: s.id,
            accountant_email: s.accountant_email,
            updated_at: s.updated_at,
            updated_by: s.updated_by || "Operatore",
          })),
        async (row) => {
          await db.execute(
            `UPDATE attendance_settings SET sync_status = 'synced', project_url = $2 WHERE id = $1 AND updated_at = $3`,
            [row.id, activeProjectUrl, row.updated_at]
          );
        }
      );

      // 5. PULL remote employees (last-write-wins via updated_at)
      const pullTable = async <T>(table: string): Promise<T[]> => {
        const url = new URL(`/rest/v1/${table}?select=*`, creds.projectUrl);
        const res = await supabaseFetch(url.toString(), {
          headers: { apikey: creds.anonKey },
        });
        if (!res.ok) return [];
        const data = await res.json().catch(() => []);
        return Array.isArray(data) ? (data as T[]) : [];
      };

      const remoteEmps = await pullTable<AttendanceEmployee>("attendance_employees");
      for (const r of remoteEmps) {
        const [local] = await db.select<{ updated_at: string; sync_status: string }[]>(
          `SELECT updated_at, sync_status FROM attendance_employees WHERE id = $1 LIMIT 1`,
          [r.id]
        );
        if (local && local.sync_status === "pending" && local.updated_at >= r.updated_at) continue;
        if (!local || r.updated_at > local.updated_at) {
          await db.execute(
            `INSERT INTO attendance_employees
              (id, name, color, free_afternoon_weekday, saturday_off_ref_date, standard_day_hours, standard_overtime_hours, sort_order, is_active, created_at, updated_at, updated_by, deleted_at, sync_status, project_url)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'synced', $14)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               color = excluded.color,
               free_afternoon_weekday = excluded.free_afternoon_weekday,
               saturday_off_ref_date = excluded.saturday_off_ref_date,
               standard_day_hours = excluded.standard_day_hours,
               standard_overtime_hours = excluded.standard_overtime_hours,
               sort_order = excluded.sort_order,
               is_active = excluded.is_active,
               updated_at = excluded.updated_at,
               updated_by = excluded.updated_by,
               deleted_at = excluded.deleted_at,
               sync_status = 'synced',
               project_url = excluded.project_url`,
            [
              r.id,
              r.name,
              r.color || "#38bdf8",
              r.free_afternoon_weekday ?? null,
              r.saturday_off_ref_date ?? null,
              Number(r.standard_day_hours ?? 8),
              Number(r.standard_overtime_hours ?? 0.5),
              Number(r.sort_order ?? 0),
              r.is_active ? 1 : 0,
              r.created_at,
              r.updated_at,
              r.updated_by || "Operatore",
              r.deleted_at ?? null,
              activeProjectUrl,
            ]
          );
          pulled += 1;
        }
      }

      const remoteEntries = await pullTable<AttendanceEntry>("attendance_entries");
      for (const r of remoteEntries) {
        const [local] = await db.select<{ updated_at: string; sync_status: string }[]>(
          `SELECT updated_at, sync_status FROM attendance_entries WHERE id = $1 LIMIT 1`,
          [r.id]
        );
        if (local && local.sync_status === "pending" && local.updated_at >= r.updated_at) continue;
        if (!local || r.updated_at > local.updated_at) {
          await db.execute(
            `INSERT INTO attendance_entries
              (id, employee_id, work_date, entry_type, hours, certificate_code, note, created_at, updated_at, updated_by, deleted_at, sync_status, project_url)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'synced', $12)
             ON CONFLICT(id) DO UPDATE SET
               employee_id = excluded.employee_id,
               work_date = excluded.work_date,
               entry_type = excluded.entry_type,
               hours = excluded.hours,
               certificate_code = excluded.certificate_code,
               note = excluded.note,
               updated_at = excluded.updated_at,
               updated_by = excluded.updated_by,
               deleted_at = excluded.deleted_at,
               sync_status = 'synced',
               project_url = excluded.project_url`,
            [
              r.id,
              r.employee_id,
              r.work_date,
              r.entry_type,
              r.hours ?? null,
              r.certificate_code ?? null,
              r.note ?? null,
              r.created_at,
              r.updated_at,
              r.updated_by || "Operatore",
              r.deleted_at ?? null,
              activeProjectUrl,
            ]
          );
          pulled += 1;
        }
      }

      const remoteMonths = await pullTable<AttendanceMonthState>("attendance_months");
      for (const r of remoteMonths) {
        const [local] = await db.select<{ updated_at: string; sync_status: string }[]>(
          `SELECT updated_at, sync_status FROM attendance_months WHERE month_key = $1 LIMIT 1`,
          [r.month_key]
        );
        if (local && local.sync_status === "pending" && local.updated_at >= r.updated_at) continue;
        if (!local || r.updated_at > local.updated_at) {
          await db.execute(
            `INSERT INTO attendance_months
              (month_key, status, sent_at, sent_to, email_snapshot, created_at, updated_at, updated_by, sync_status, project_url)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'synced', $9)
             ON CONFLICT(month_key) DO UPDATE SET
               status = excluded.status,
               sent_at = excluded.sent_at,
               sent_to = excluded.sent_to,
               email_snapshot = excluded.email_snapshot,
               updated_at = excluded.updated_at,
               updated_by = excluded.updated_by,
               sync_status = 'synced',
               project_url = excluded.project_url`,
            [
              r.month_key,
              r.status,
              r.sent_at ?? null,
              r.sent_to ?? null,
              r.email_snapshot ?? null,
              r.created_at,
              r.updated_at,
              r.updated_by || "Operatore",
              activeProjectUrl,
            ]
          );
          pulled += 1;
        }
      }

      const remoteSettings = await pullTable<AttendanceSettings>("attendance_settings");
      for (const r of remoteSettings) {
        const [local] = await db.select<{ updated_at: string; sync_status: string }[]>(
          `SELECT updated_at, sync_status FROM attendance_settings WHERE id = $1 LIMIT 1`,
          [r.id]
        );
        if (local && local.sync_status === "pending" && local.updated_at >= r.updated_at) continue;
        if (!local || r.updated_at > local.updated_at) {
          await db.execute(
            `INSERT INTO attendance_settings (id, accountant_email, updated_at, updated_by, sync_status, project_url)
             VALUES ($1, $2, $3, $4, 'synced', $5)
             ON CONFLICT(id) DO UPDATE SET
               accountant_email = excluded.accountant_email,
               updated_at = excluded.updated_at,
               updated_by = excluded.updated_by,
               sync_status = 'synced',
               project_url = excluded.project_url`,
            [r.id, r.accountant_email, r.updated_at, r.updated_by || "Operatore", activeProjectUrl]
          );
          pulled += 1;
        }
      }

      return { success: true, pushed, pulled };
    } catch (err) {
      return {
        success: false,
        pushed,
        pulled,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export const attendanceSyncService = new AttendanceSyncService();
