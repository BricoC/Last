import { getDatabase } from "@/shared/data-layer/database";
import type {
  AttendanceEmployee,
  AttendanceEntry,
  AttendanceEntryType,
  AttendanceMonthState,
  AttendanceSettings,
} from "../types/attendance";

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function ensureDefaultEmployees(updatedBy = "Sistema"): Promise<void> {
  const db = await getDatabase();
  const rows = await db.select<{ cnt: number }[]>(
    `SELECT COUNT(*) as cnt FROM attendance_employees WHERE deleted_at IS NULL`
  );
  const count = Number(rows[0]?.cnt ?? 0);
  if (count > 0) return;

  const now = new Date().toISOString();
  const defaults: Array<Omit<AttendanceEmployee, "created_at" | "updated_at" | "updated_by">> = [
    {
      id: "emp_nicola",
      name: "Nicola",
      color: "#38bdf8",
      free_afternoon_weekday: 2, // Martedì pomeriggio
      saturday_off_ref_date: "2026-11-07", // Sabato 07.11.2026 = 4 hr ferie
      standard_day_hours: 8,
      standard_overtime_hours: 0.5,
      sort_order: 1,
      is_active: 1,
    },
    {
      id: "emp_samuele",
      name: "Samuele",
      color: "#34d399",
      free_afternoon_weekday: 3, // Mercoledì pomeriggio
      saturday_off_ref_date: "2026-11-14", // Sabato 14.11.2026 = 4 hr ferie
      standard_day_hours: 8,
      standard_overtime_hours: 0.5,
      sort_order: 2,
      is_active: 1,
    },
  ];

  for (const emp of defaults) {
    await db.execute(
      `INSERT OR IGNORE INTO attendance_employees
        (id, name, color, free_afternoon_weekday, saturday_off_ref_date, standard_day_hours, standard_overtime_hours, sort_order, is_active, created_at, updated_at, updated_by, sync_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11, 'pending')`,
      [
        emp.id,
        emp.name,
        emp.color,
        emp.free_afternoon_weekday,
        emp.saturday_off_ref_date,
        emp.standard_day_hours,
        emp.standard_overtime_hours,
        emp.sort_order,
        emp.is_active ? 1 : 0,
        now,
        updatedBy,
      ]
    );
  }
}

export const attendanceRepository = {
  async listEmployees(includeInactive = false): Promise<AttendanceEmployee[]> {
    await ensureDefaultEmployees();
    const db = await getDatabase();
    const sql = includeInactive
      ? `SELECT * FROM attendance_employees WHERE deleted_at IS NULL ORDER BY is_active DESC, sort_order ASC, name ASC`
      : `SELECT * FROM attendance_employees WHERE deleted_at IS NULL AND is_active = 1 ORDER BY sort_order ASC, name ASC`;
    const rows = await db.select<AttendanceEmployee[]>(sql);
    return rows.map((r) => ({
      ...r,
      free_afternoon_weekday:
        r.free_afternoon_weekday === null || r.free_afternoon_weekday === undefined
          ? null
          : Number(r.free_afternoon_weekday),
      standard_day_hours: Number(r.standard_day_hours ?? 8),
      standard_overtime_hours: Number(r.standard_overtime_hours ?? 0.5),
      sort_order: Number(r.sort_order ?? 0),
      is_active: Boolean(r.is_active),
    }));
  },

  async saveEmployee(
    emp: Partial<AttendanceEmployee> & { name: string },
    updatedBy = "Operatore"
  ): Promise<AttendanceEmployee> {
    const db = await getDatabase();
    const now = new Date().toISOString();
    const id = emp.id || makeId("emp");
    const existing = await db.select<AttendanceEmployee[]>(
      `SELECT * FROM attendance_employees WHERE id = $1 LIMIT 1`,
      [id]
    );

    if (existing.length > 0) {
      await db.execute(
        `UPDATE attendance_employees
         SET name = $2,
             color = $3,
             free_afternoon_weekday = $4,
             saturday_off_ref_date = $5,
             standard_day_hours = $6,
             standard_overtime_hours = $7,
             sort_order = $8,
             is_active = $9,
             updated_at = $10,
             updated_by = $11,
             deleted_at = NULL,
             sync_status = 'pending'
         WHERE id = $1`,
        [
          id,
          emp.name.trim(),
          emp.color || existing[0].color || "#38bdf8",
          emp.free_afternoon_weekday === undefined
            ? existing[0].free_afternoon_weekday
            : emp.free_afternoon_weekday,
          emp.saturday_off_ref_date === undefined
            ? existing[0].saturday_off_ref_date
            : emp.saturday_off_ref_date,
          emp.standard_day_hours ?? existing[0].standard_day_hours ?? 8,
          emp.standard_overtime_hours ?? existing[0].standard_overtime_hours ?? 0.5,
          emp.sort_order ?? existing[0].sort_order ?? 0,
          emp.is_active === undefined ? (existing[0].is_active ? 1 : 0) : emp.is_active ? 1 : 0,
          now,
          updatedBy,
        ]
      );
    } else {
      const [maxRow] = await db.select<{ m: number }[]>(
        `SELECT COALESCE(MAX(sort_order), 0) as m FROM attendance_employees`
      );
      const nextSort = emp.sort_order ?? Number(maxRow?.m ?? 0) + 1;
      await db.execute(
        `INSERT INTO attendance_employees
          (id, name, color, free_afternoon_weekday, saturday_off_ref_date, standard_day_hours, standard_overtime_hours, sort_order, is_active, created_at, updated_at, updated_by, sync_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11, 'pending')`,
        [
          id,
          emp.name.trim(),
          emp.color || "#a78bfa",
          emp.free_afternoon_weekday ?? null,
          emp.saturday_off_ref_date ?? null,
          emp.standard_day_hours ?? 8,
          emp.standard_overtime_hours ?? 0.5,
          nextSort,
          emp.is_active === false ? 0 : 1,
          now,
          updatedBy,
        ]
      );
    }

    const [saved] = await db.select<AttendanceEmployee[]>(
      `SELECT * FROM attendance_employees WHERE id = $1 LIMIT 1`,
      [id]
    );
    return {
      ...saved,
      is_active: Boolean(saved.is_active),
    };
  },

  async setEmployeeActive(id: string, isActive: boolean, updatedBy = "Operatore"): Promise<void> {
    const db = await getDatabase();
    const now = new Date().toISOString();
    await db.execute(
      `UPDATE attendance_employees SET is_active = $2, updated_at = $3, updated_by = $4, sync_status = 'pending' WHERE id = $1`,
      [id, isActive ? 1 : 0, now, updatedBy]
    );
  },

  async listEntriesForRange(startDate: string, endDate: string): Promise<AttendanceEntry[]> {
    const db = await getDatabase();
    const rows = await db.select<AttendanceEntry[]>(
      `SELECT * FROM attendance_entries
       WHERE deleted_at IS NULL AND work_date >= $1 AND work_date <= $2
       ORDER BY work_date ASC`,
      [startDate, endDate]
    );
    return rows.map((r) => ({
      ...r,
      hours: r.hours === null || r.hours === undefined ? null : Number(r.hours),
    }));
  },

  async upsertEntry(
    payload: {
      employee_id: string;
      work_date: string;
      entry_type: AttendanceEntryType;
      hours: number | null;
      certificate_code?: string | null;
      note?: string | null;
    },
    updatedBy = "Operatore"
  ): Promise<AttendanceEntry> {
    const db = await getDatabase();
    const now = new Date().toISOString();
    const existing = await db.select<AttendanceEntry[]>(
      `SELECT * FROM attendance_entries
       WHERE employee_id = $1 AND work_date = $2 AND deleted_at IS NULL
       LIMIT 1`,
      [payload.employee_id, payload.work_date]
    );

    let id: string;
    if (existing.length > 0) {
      id = existing[0].id;
      await db.execute(
        `UPDATE attendance_entries
         SET entry_type = $2,
             hours = $3,
             certificate_code = $4,
             note = $5,
             updated_at = $6,
             updated_by = $7,
             sync_status = 'pending'
         WHERE id = $1`,
        [
          id,
          payload.entry_type,
          payload.hours,
          payload.certificate_code?.trim() || null,
          payload.note?.trim() || null,
          now,
          updatedBy,
        ]
      );
    } else {
      id = makeId("att");
      await db.execute(
        `INSERT INTO attendance_entries
          (id, employee_id, work_date, entry_type, hours, certificate_code, note, created_at, updated_at, updated_by, sync_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, 'pending')`,
        [
          id,
          payload.employee_id,
          payload.work_date,
          payload.entry_type,
          payload.hours,
          payload.certificate_code?.trim() || null,
          payload.note?.trim() || null,
          now,
          updatedBy,
        ]
      );
    }

    const [saved] = await db.select<AttendanceEntry[]>(
      `SELECT * FROM attendance_entries WHERE id = $1 LIMIT 1`,
      [id]
    );
    return {
      ...saved,
      hours: saved.hours === null || saved.hours === undefined ? null : Number(saved.hours),
    };
  },

  /** Soft-delete dell'eccezione per ripristinare la regola automatica del giorno */
  async clearEntry(employeeId: string, workDate: string, updatedBy = "Operatore"): Promise<void> {
    const db = await getDatabase();
    const now = new Date().toISOString();
    await db.execute(
      `UPDATE attendance_entries
       SET deleted_at = $3, updated_at = $3, updated_by = $4, sync_status = 'pending'
       WHERE employee_id = $1 AND work_date = $2 AND deleted_at IS NULL`,
      [employeeId, workDate, now, updatedBy]
    );
  },

  async getMonthState(monthKey: string): Promise<AttendanceMonthState | null> {
    const db = await getDatabase();
    const rows = await db.select<AttendanceMonthState[]>(
      `SELECT * FROM attendance_months WHERE month_key = $1 LIMIT 1`,
      [monthKey]
    );
    return rows[0] ?? null;
  },

  async markMonthSent(
    monthKey: string,
    sentTo: string,
    emailSnapshot: string,
    updatedBy = "Operatore"
  ): Promise<AttendanceMonthState> {
    const db = await getDatabase();
    const now = new Date().toISOString();
    const existing = await this.getMonthState(monthKey);
    if (existing) {
      await db.execute(
        `UPDATE attendance_months
         SET status = 'inviato', sent_at = $2, sent_to = $3, email_snapshot = $4, updated_at = $2, updated_by = $5, sync_status = 'pending'
         WHERE month_key = $1`,
        [monthKey, now, sentTo.trim(), emailSnapshot, updatedBy]
      );
    } else {
      await db.execute(
        `INSERT INTO attendance_months (month_key, status, sent_at, sent_to, email_snapshot, created_at, updated_at, updated_by, sync_status)
         VALUES ($1, 'inviato', $2, $3, $4, $2, $2, $5, 'pending')`,
        [monthKey, now, sentTo.trim(), emailSnapshot, updatedBy]
      );
    }
    return (await this.getMonthState(monthKey))!;
  },

  async reopenMonthDraft(monthKey: string, updatedBy = "Operatore"): Promise<AttendanceMonthState> {
    const db = await getDatabase();
    const now = new Date().toISOString();
    const existing = await this.getMonthState(monthKey);
    if (existing) {
      await db.execute(
        `UPDATE attendance_months
         SET status = 'bozza', updated_at = $2, updated_by = $3, sync_status = 'pending'
         WHERE month_key = $1`,
        [monthKey, now, updatedBy]
      );
    } else {
      await db.execute(
        `INSERT INTO attendance_months (month_key, status, created_at, updated_at, updated_by, sync_status)
         VALUES ($1, 'bozza', $2, $2, $3, 'pending')`,
        [monthKey, now, updatedBy]
      );
    }
    return (await this.getMonthState(monthKey))!;
  },

  async getSettings(): Promise<AttendanceSettings> {
    const db = await getDatabase();
    const rows = await db.select<AttendanceSettings[]>(
      `SELECT * FROM attendance_settings WHERE id = 'default' LIMIT 1`
    );
    if (rows[0]) return rows[0];
    const now = new Date().toISOString();
    await db.execute(
      `INSERT OR IGNORE INTO attendance_settings (id, accountant_email, updated_at, updated_by, sync_status)
       VALUES ('default', '', $1, 'Sistema', 'pending')`,
      [now]
    );
    return {
      id: "default",
      accountant_email: "",
      updated_at: now,
      updated_by: "Sistema",
    };
  },

  async saveAccountantEmail(email: string, updatedBy = "Operatore"): Promise<void> {
    const db = await getDatabase();
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO attendance_settings (id, accountant_email, updated_at, updated_by, sync_status)
       VALUES ('default', $1, $2, $3, 'pending')
       ON CONFLICT(id) DO UPDATE SET
         accountant_email = excluded.accountant_email,
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by,
         sync_status = 'pending'`,
      [email.trim(), now, updatedBy]
    );
  },
};
