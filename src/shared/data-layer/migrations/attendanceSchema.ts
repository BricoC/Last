import type { MigrationDatabase } from "../migrationPlan";

/**
 * Migrazione v54: Modulo Presenze Dipendenti (calendario, regole turni, eccezioni, stato mensile)
 * Nessun DELETE fisico: tutte le tabelle usano soft delete (deleted_at) per archivio permanente.
 */
export async function migrateAttendanceSchemaV54(db: MigrationDatabase): Promise<void> {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS attendance_employees (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#38bdf8',
      free_afternoon_weekday INTEGER,
      saturday_off_ref_date TEXT,
      standard_day_hours REAL NOT NULL DEFAULT 8,
      standard_overtime_hours REAL NOT NULL DEFAULT 0.5,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT 'Operatore',
      deleted_at TEXT,
      sync_status TEXT NOT NULL DEFAULT 'pending',
      project_url TEXT
    );
  `);

  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_attendance_employees_active
    ON attendance_employees(is_active, sort_order)
    WHERE deleted_at IS NULL;
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS attendance_entries (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      work_date TEXT NOT NULL,
      entry_type TEXT NOT NULL,
      hours REAL,
      certificate_code TEXT,
      note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT 'Operatore',
      deleted_at TEXT,
      sync_status TEXT NOT NULL DEFAULT 'pending',
      project_url TEXT
    );
  `);

  await db.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_entries_emp_date_active
    ON attendance_entries(employee_id, work_date)
    WHERE deleted_at IS NULL;
  `);

  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_attendance_entries_date
    ON attendance_entries(work_date)
    WHERE deleted_at IS NULL;
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS attendance_months (
      month_key TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'bozza',
      sent_at TEXT,
      sent_to TEXT,
      email_snapshot TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT 'Operatore',
      sync_status TEXT NOT NULL DEFAULT 'pending',
      project_url TEXT
    );
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS attendance_settings (
      id TEXT PRIMARY KEY,
      accountant_email TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT 'Operatore',
      sync_status TEXT NOT NULL DEFAULT 'pending',
      project_url TEXT
    );
  `);

  const now = new Date().toISOString();

  await db.execute(
    `INSERT OR IGNORE INTO attendance_settings (id, accountant_email, updated_at, updated_by, sync_status)
     VALUES ('default', '', $1, 'Sistema', 'pending')`,
    [now]
  );
}
