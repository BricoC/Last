import type { MigrationDatabase } from "../migrationPlan";

export async function migrateOfflineOutboxSchemaV50(db: MigrationDatabase): Promise<void> {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS offline_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      idempotency_key TEXT NOT NULL UNIQUE,
      entity TEXT NOT NULL,
      action TEXT NOT NULL,
      record_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      expected_updated_at TEXT,
      created_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      remote_snapshot_json TEXT,
      project_url TEXT
    );
  `);

  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_offline_outbox_status_id
    ON offline_outbox(status, id);
  `);

  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_offline_outbox_record
    ON offline_outbox(entity, record_id, status);
  `);
}
