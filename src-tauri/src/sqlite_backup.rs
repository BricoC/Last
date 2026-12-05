use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{Connection, Row, SqliteConnection, TypeInfo, ValueRef};
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

static NEXT_SNAPSHOT: AtomicU64 = AtomicU64::new(0);

pub(crate) fn snapshot_suffix() -> String {
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let sequence = NEXT_SNAPSHOT.fetch_add(1, Ordering::Relaxed);
    format!("{time}-{}-{sequence}", std::process::id())
}

fn sidecar_paths(path: &Path) -> impl Iterator<Item = PathBuf> + '_ {
    ["-wal", "-shm", "-journal"].into_iter().map(move |suffix| {
        let mut sidecar = OsString::from(path.as_os_str());
        sidecar.push(suffix);
        PathBuf::from(sidecar)
    })
}

pub(crate) fn has_sidecars(path: &Path) -> Result<bool, String> {
    for sidecar in sidecar_paths(path) {
        if sidecar.try_exists().map_err(|error| error.to_string())? {
            return Ok(true);
        }
    }
    Ok(false)
}

async fn database_is_corrupt(path: &Path) -> Result<bool, String> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .read_only(true)
        .busy_timeout(Duration::from_secs(30));
    let check = async {
        let mut connection = SqliteConnection::connect_with(&options).await?;
        let result: String = sqlx::query_scalar("PRAGMA quick_check(1)")
            .fetch_one(&mut connection)
            .await?;
        connection.close().await?;
        Ok::<_, sqlx::Error>(result)
    }
    .await;

    match check {
        Ok(result) => Ok(result != "ok"),
        // SQLite extended result codes retain the primary code in the low byte.
        Err(sqlx::Error::Database(error))
            if error
                .code()
                .and_then(|code| code.parse::<i32>().ok())
                .is_some_and(|code| matches!(code & 0xff, 11 | 26)) =>
        {
            Ok(true)
        }
        Err(error) => Err(format!("Verifica del database attivo fallita: {error}")),
    }
}

pub(crate) fn check_different_paths(source: &Path, target: &Path) -> Result<(), String> {
    let source = fs::canonicalize(source).map_err(|error| format!("Origine SQLite: {error}"))?;
    if target.try_exists().map_err(|error| error.to_string())? {
        let target =
            fs::canonicalize(target).map_err(|error| format!("Destinazione SQLite: {error}"))?;
        if source == target {
            return Err("Origine e destinazione del backup coincidono".into());
        }
    }
    Ok(())
}

pub(crate) async fn open_database(
    path: &Path,
    read_only: bool,
) -> Result<SqliteConnection, String> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .read_only(read_only)
        .busy_timeout(Duration::from_secs(30));
    SqliteConnection::connect_with(&options)
        .await
        .map_err(|error| format!("Impossibile aprire il database SQLite: {error}"))
}

pub(crate) async fn checkpoint(connection: &mut SqliteConnection) -> Result<(), String> {
    let (busy, frames, written): (i64, i64, i64) =
        sqlx::query_as("PRAGMA wal_checkpoint(TRUNCATE)")
            .fetch_one(connection)
            .await
            .map_err(|error| format!("Checkpoint SQLite fallito: {error}"))?;
    if busy != 0 || frames != written {
        return Err(format!(
            "Checkpoint SQLite incompleto (busy={busy}, WAL={frames}, scritti={written})"
        ));
    }
    Ok(())
}

pub(crate) struct StagedSnapshot {
    directory: PathBuf,
    path: PathBuf,
}

impl StagedSnapshot {
    pub(crate) fn path(&self) -> &Path {
        &self.path
    }

    pub(crate) fn new(target: &Path) -> Result<Self, String> {
        let parent = target
            .parent()
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or(Path::new("."));
        fs::create_dir_all(parent).map_err(|error| format!("Cartella backup: {error}"))?;
        let directory = parent.join(format!(".last-snapshot-{}", snapshot_suffix()));
        fs::create_dir(&directory)
            .map_err(|error| format!("Cartella temporanea backup: {error}"))?;
        let path = directory.join("snapshot.db");
        Ok(Self { directory, path })
    }

    pub(crate) async fn capture(&self, source: &mut SqliteConnection) -> Result<(), String> {
        let path = self.path.to_str().ok_or("Percorso backup non valido")?;
        sqlx::query("VACUUM INTO $1")
            .bind(path)
            .execute(source)
            .await
            .map_err(|error| format!("Impossibile creare lo snapshot SQLite: {error}"))?;
        fs::OpenOptions::new()
            .write(true)
            .open(&self.path)
            .and_then(|file| file.sync_all())
            .map_err(|error| format!("Impossibile consolidare lo snapshot SQLite: {error}"))?;
        Ok(())
    }

    pub(crate) async fn store_order_queue(&self, payload: &str) -> Result<(), String> {
        let mut connection = open_database(&self.path, false).await?;
        sqlx::query(
            "INSERT OR REPLACE INTO order_queue_restore(id,payload,merge_queue) VALUES(1,$1,0)",
        )
        .bind(payload)
        .execute(&mut connection)
        .await
        .map_err(|error| format!("Coda ordini nel backup: {error}"))?;
        connection
            .close()
            .await
            .map_err(|error| error.to_string())?;
        fs::OpenOptions::new()
            .write(true)
            .open(&self.path)
            .and_then(|file| file.sync_all())
            .map_err(|error| format!("Impossibile consolidare la coda ordini nel backup: {error}"))
    }

    /// Rimuove dallo snapshot di backup le tabelle di sola cache rigenerabile
    /// (es. indice listini fornitori e vecchie tabelle di sicurezza migrazione)
    /// e compatta il file con VACUUM per mantenere backup uniformi e leggeri tra tutte le postazioni.
    pub(crate) async fn strip_rebuildable_caches(&self) -> Result<(), String> {
        let mut connection = open_database(&self.path, false).await?;
        let mut deleted_any = false;
        for table in [
            "supplier_price_list_items",
            "supplier_price_list_files",
            "listini_clienti_migration_safety_backup",
        ] {
            let exists: Option<i64> = sqlx::query_scalar(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = $1 LIMIT 1",
            )
            .bind(table)
            .fetch_optional(&mut connection)
            .await
            .map_err(|error| format!("Verifica tabella {table}: {error}"))?;
            if exists.is_some() {
                let delete_sql = match table {
                    "supplier_price_list_items" => "DELETE FROM supplier_price_list_items",
                    "supplier_price_list_files" => "DELETE FROM supplier_price_list_files",
                    "listini_clienti_migration_safety_backup" => {
                        "DELETE FROM listini_clienti_migration_safety_backup"
                    }
                    _ => continue,
                };
                let res = sqlx::query(delete_sql)
                    .execute(&mut connection)
                    .await
                    .map_err(|error| format!("Pulizia cache {table}: {error}"))?;
                if res.rows_affected() > 0 {
                    deleted_any = true;
                }
            }
        }
        if deleted_any {
            sqlx::query("VACUUM")
                .execute(&mut connection)
                .await
                .map_err(|error| format!("Compattazione backup fallita: {error}"))?;
        }
        connection
            .close()
            .await
            .map_err(|error| error.to_string())?;
        fs::OpenOptions::new()
            .write(true)
            .open(&self.path)
            .and_then(|file| file.sync_all())
            .map_err(|error| format!("Impossibile consolidare il backup compattato: {error}"))
    }

    pub(crate) async fn clear_offline_queues(&self) -> Result<(), String> {
        let mut connection = open_database(&self.path, false).await?;
        for (table, delete_sql) in [
            (
                "pending_cloud_operations",
                "DELETE FROM pending_cloud_operations",
            ),
            ("note_deletions", "DELETE FROM note_deletions"),
            ("order_queue_restore", "DELETE FROM order_queue_restore"),
            ("order_offline_queue", "DELETE FROM order_offline_queue"),
            ("ddt_pull_deferred", "DELETE FROM ddt_pull_deferred"),
            ("ddt_pull_seen", "DELETE FROM ddt_pull_seen"),
            ("ddt_pull_state", "DELETE FROM ddt_pull_state"),
            ("price_list_pull_state", "DELETE FROM price_list_pull_state"),
            (
                "app_preferences",
                "DELETE FROM app_preferences WHERE key LIKE 'invoices_incremental_cursor:%'",
            ),
            ("offline_outbox", "DELETE FROM offline_outbox"),
        ] {
            let exists: Option<i64> = sqlx::query_scalar(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = $1 LIMIT 1",
            )
            .bind(table)
            .fetch_optional(&mut connection)
            .await
            .map_err(|error| format!("Verifica tabella {table}: {error}"))?;
            if exists.is_some() {
                sqlx::query(delete_sql)
                    .execute(&mut connection)
                    .await
                    .map_err(|error| format!("Pulizia coda {table}: {error}"))?;
            }
        }
        connection
            .close()
            .await
            .map_err(|error| error.to_string())?;
        fs::OpenOptions::new()
            .write(true)
            .open(&self.path)
            .and_then(|file| file.sync_all())
            .map_err(|error| format!("Impossibile consolidare il backup ripulito: {error}"))
    }

    pub(crate) async fn strip_app_users(&self) -> Result<(), String> {
        let mut connection = open_database(&self.path, false).await?;
        let exists: Option<i64> = sqlx::query_scalar(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'app_users' LIMIT 1",
        )
        .fetch_optional(&mut connection)
        .await
        .map_err(|error| format!("Verifica tabella app_users: {error}"))?;
        if exists.is_some() {
            sqlx::query("DELETE FROM app_users")
                .execute(&mut connection)
                .await
                .map_err(|error| format!("Pulizia utenti nel backup: {error}"))?;
        }
        connection
            .close()
            .await
            .map_err(|error| error.to_string())?;
        fs::OpenOptions::new()
            .write(true)
            .open(&self.path)
            .and_then(|file| file.sync_all())
            .map_err(|error| format!("Impossibile consolidare il backup senza utenti: {error}"))
    }

    pub(crate) async fn preserve_local_app_users(&self, active_db: &Path) -> Result<(), String> {
        if !active_db.try_exists().map_err(|error| error.to_string())? {
            return Ok(());
        }
        if database_is_corrupt(active_db).await? {
            return Ok(());
        }
        let mut local_conn = open_database(active_db, true).await?;
        let local_exists: Option<i64> = sqlx::query_scalar(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'app_users' LIMIT 1",
        )
        .fetch_optional(&mut local_conn)
        .await
        .map_err(|error| format!("Verifica app_users locale: {error}"))?;
        if local_exists.is_none() {
            local_conn
                .close()
                .await
                .map_err(|error| error.to_string())?;
            return Ok(());
        }
        let local_cols: Vec<String> = sqlx::query("PRAGMA table_info(app_users)")
            .fetch_all(&mut local_conn)
            .await
            .map_err(|error| error.to_string())?
            .into_iter()
            .filter_map(|row| row.try_get::<String, _>("name").ok())
            .collect();

        let mut stage_conn = open_database(&self.path, false).await?;
        let stage_exists: Option<i64> = sqlx::query_scalar(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'app_users' LIMIT 1",
        )
        .fetch_optional(&mut stage_conn)
        .await
        .map_err(|error| format!("Verifica app_users nello snapshot: {error}"))?;
        if stage_exists.is_none() {
            local_conn
                .close()
                .await
                .map_err(|error| error.to_string())?;
            stage_conn
                .close()
                .await
                .map_err(|error| error.to_string())?;
            return Ok(());
        }
        let stage_cols: Vec<String> = sqlx::query("PRAGMA table_info(app_users)")
            .fetch_all(&mut stage_conn)
            .await
            .map_err(|error| error.to_string())?
            .into_iter()
            .filter_map(|row| row.try_get::<String, _>("name").ok())
            .collect();

        let common_cols: Vec<String> = local_cols
            .into_iter()
            .filter(|c| stage_cols.iter().any(|sc| sc == c))
            .collect();
        if common_cols.is_empty() {
            local_conn
                .close()
                .await
                .map_err(|error| error.to_string())?;
            stage_conn
                .close()
                .await
                .map_err(|error| error.to_string())?;
            return Ok(());
        }

        let quoted_cols = common_cols
            .iter()
            .map(|c| format!("\"{}\"", c.replace('"', "\"\"")))
            .collect::<Vec<_>>()
            .join(", ");
        let select_sql = format!("SELECT {quoted_cols} FROM app_users");
        let rows = sqlx::query(sqlx::AssertSqlSafe(select_sql.as_str()))
            .fetch_all(&mut local_conn)
            .await
            .map_err(|error| format!("Lettura utenti locali: {error}"))?;
        local_conn
            .close()
            .await
            .map_err(|error| error.to_string())?;

        if rows.is_empty() {
            stage_conn
                .close()
                .await
                .map_err(|error| error.to_string())?;
            return Ok(());
        }

        let placeholders = (1..=common_cols.len())
            .map(|i| format!("${i}"))
            .collect::<Vec<_>>()
            .join(", ");
        let insert_sql = format!("INSERT INTO app_users ({quoted_cols}) VALUES ({placeholders})");

        let mut tx = stage_conn
            .begin()
            .await
            .map_err(|error| error.to_string())?;
        sqlx::query("DELETE FROM app_users")
            .execute(&mut *tx)
            .await
            .map_err(|error| error.to_string())?;
        for row in rows {
            let mut query = sqlx::query(sqlx::AssertSqlSafe(insert_sql.as_str()));
            for idx in 0..row.columns().len() {
                let raw = row.try_get_raw(idx).map_err(|error| error.to_string())?;
                if raw.is_null() {
                    query = query.bind(None::<String>);
                } else {
                    match raw.type_info().name() {
                        "INTEGER" | "INT" | "BIGINT" => {
                            query =
                                query.bind(row.try_get::<i64, _>(idx).map_err(|e| e.to_string())?);
                        }
                        "REAL" | "FLOAT" | "DOUBLE" | "NUMERIC" => {
                            query =
                                query.bind(row.try_get::<f64, _>(idx).map_err(|e| e.to_string())?);
                        }
                        "BLOB" => {
                            query = query
                                .bind(row.try_get::<Vec<u8>, _>(idx).map_err(|e| e.to_string())?);
                        }
                        _ => {
                            query = query
                                .bind(row.try_get::<String, _>(idx).map_err(|e| e.to_string())?);
                        }
                    }
                }
            }
            query
                .execute(&mut *tx)
                .await
                .map_err(|error| error.to_string())?;
        }
        tx.commit().await.map_err(|error| error.to_string())?;
        stage_conn
            .close()
            .await
            .map_err(|error| error.to_string())?;
        fs::OpenOptions::new()
            .write(true)
            .open(&self.path)
            .and_then(|file| file.sync_all())
            .map_err(|error| {
                format!("Impossibile consolidare gli utenti locali nello snapshot: {error}")
            })
    }

    pub(crate) async fn validate(&self, require_last_schema: bool) -> Result<(), String> {
        let mut connection = open_database(&self.path, true).await?;
        let result: String = sqlx::query_scalar("PRAGMA quick_check(1)")
            .fetch_one(&mut connection)
            .await
            .map_err(|error| format!("Verifica dello snapshot SQLite fallita: {error}"))?;
        if result != "ok" {
            return Err(format!("Snapshot SQLite non integro: {result}"));
        }
        if require_last_schema {
            let table_count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table'
                 AND name IN ('schema_migrations', 'ddt_documents', 'ddt_items')",
            )
            .fetch_one(&mut connection)
            .await
            .map_err(|error| error.to_string())?;
            if table_count != 3 {
                return Err("Lo snapshot SQLite non contiene lo schema di Last".into());
            }
        }
        connection.close().await.map_err(|error| error.to_string())
    }

    pub(crate) fn install(&self, target: &Path) -> Result<u64, String> {
        if has_sidecars(target)? {
            return Err("La destinazione ha ancora file WAL, SHM o journal SQLite".into());
        }
        let len = fs::metadata(&self.path)
            .map_err(|error| error.to_string())?
            .len();
        // The stage is on the same volume. A failed rename leaves the original in place.
        fs::rename(&self.path, target)
            .map_err(|error| format!("Impossibile sostituire il file SQLite: {error}"))?;
        Ok(len)
    }

    fn install_with_recovery_archive(&self, target: &Path) -> Result<u64, String> {
        let archive = target.with_file_name(format!(
            "LastData_pre_restore_recovery_{}",
            snapshot_suffix()
        ));
        fs::create_dir(&archive)
            .map_err(|error| format!("Cartella di recupero SQLite: {error}"))?;
        let mut moved = Vec::new();
        let result = (|| {
            if target.try_exists().map_err(|error| error.to_string())? {
                let archived_db =
                    archive.join(target.file_name().ok_or("Percorso SQLite non valido")?);
                fs::copy(target, &archived_db)
                    .and_then(|_| {
                        fs::OpenOptions::new()
                            .write(true)
                            .open(&archived_db)?
                            .sync_all()
                    })
                    .map_err(|error| {
                        format!("Copia del database da recuperare fallita: {error}")
                    })?;
            }
            for sidecar in sidecar_paths(target) {
                if sidecar.try_exists().map_err(|error| error.to_string())? {
                    let saved =
                        archive.join(sidecar.file_name().ok_or("Percorso sidecar non valido")?);
                    fs::rename(&sidecar, &saved).map_err(|error| {
                        format!("Archiviazione del sidecar SQLite fallita: {error}")
                    })?;
                    moved.push((sidecar, saved));
                }
            }
            self.install(target)
        })();
        if let Err(error) = result {
            let failures: Vec<_> = moved
                .into_iter()
                .rev()
                .filter_map(|(original, saved)| {
                    fs::rename(saved, original)
                        .err()
                        .map(|error| error.to_string())
                })
                .collect();
            if !failures.is_empty() {
                return Err(format!(
                    "{error}. Ripristino dei sidecar incompleto in {}: {}",
                    archive.display(),
                    failures.join(", ")
                ));
            }
            return Err(error);
        }
        result
    }
}

pub(crate) fn rotate_safety_backups_with_prefix(db_path: &Path, prefix: &str, max_backups: usize) {
    let Some(dir) = db_path.parent() else {
        return;
    };
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<(PathBuf, std::time::SystemTime)> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let name = path.file_name()?.to_str()?;
            if path.is_file() && name.starts_with(prefix) && name.ends_with(".db") {
                let mtime = entry
                    .metadata()
                    .and_then(|m| m.modified())
                    .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                Some((path, mtime))
            } else {
                None
            }
        })
        .collect();
    files.sort_by(|a, b| b.1.cmp(&a.1));
    for (old_path, _) in files.into_iter().skip(max_backups) {
        let _ = fs::remove_file(old_path);
    }
}

fn rotate_safety_backups(db_path: &Path, max_backups: usize) {
    rotate_safety_backups_with_prefix(db_path, "LastData_pre_restore_safety_", max_backups);
}

pub(crate) async fn replace_active_database(
    db_path: &Path,
    stage: &StagedSnapshot,
) -> Result<u64, String> {
    if db_path.try_exists().map_err(|error| error.to_string())? {
        if database_is_corrupt(db_path).await? {
            return stage.install_with_recovery_archive(db_path);
        }
        let safety_path = db_path.with_file_name(format!(
            "LastData_pre_restore_safety_{}.db",
            snapshot_suffix()
        ));
        let safety = StagedSnapshot::new(&safety_path)?;
        let mut active = open_database(db_path, false).await?;
        checkpoint(&mut active).await?;
        safety.capture(&mut active).await?;
        active.close().await.map_err(|error| error.to_string())?;
        safety.validate(false).await?;
        safety.install(&safety_path)?;
        rotate_safety_backups(db_path, 5);
    } else if has_sidecars(db_path)? {
        return stage.install_with_recovery_archive(db_path);
    }
    stage.install(db_path)
}

impl Drop for StagedSnapshot {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
        let _ = fs::remove_dir(&self.directory);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::sqlite::SqliteJournalMode;

    #[test]
    fn healthy_backup_replaces_a_corrupt_database_and_archives_its_sidecar() {
        tauri::async_runtime::block_on(async {
            let fixture =
                StagedSnapshot::new(&std::env::temp_dir().join("last-restore-test.db")).unwrap();
            let active = fixture.directory.join("active.db");
            let corrupt = vec![0xa5; 4096];
            fs::write(&active, &corrupt).unwrap();
            let sidecar = active.with_file_name("active.db-shm");
            fs::write(&sidecar, b"old sidecar").unwrap();

            let stage = StagedSnapshot::new(&active).unwrap();
            let source_options = SqliteConnectOptions::new()
                .filename(&fixture.path)
                .create_if_missing(true);
            let mut source = SqliteConnection::connect_with(&source_options)
                .await
                .unwrap();
            sqlx::raw_sql(
                "CREATE TABLE schema_migrations(version INTEGER);
                 CREATE TABLE ddt_documents(id TEXT);
                 CREATE TABLE ddt_items(id TEXT);
                 CREATE TABLE order_queue_restore(id INTEGER PRIMARY KEY, payload TEXT, merge_queue INTEGER);
                 INSERT INTO ddt_documents VALUES ('from backup');",
            )
            .execute(&mut source)
            .await
            .unwrap();
            stage.capture(&mut source).await.unwrap();
            stage
                .store_order_queue(r#"[{"id":"pending"}]"#)
                .await
                .unwrap();
            stage.validate(true).await.unwrap();
            replace_active_database(&active, &stage).await.unwrap();

            let mut installed = open_database(&active, true).await.unwrap();
            let id: String = sqlx::query_scalar("SELECT id FROM ddt_documents")
                .fetch_one(&mut installed)
                .await
                .unwrap();
            assert_eq!(id, "from backup");
            let queued: String =
                sqlx::query_scalar("SELECT payload FROM order_queue_restore WHERE id=1")
                    .fetch_one(&mut installed)
                    .await
                    .unwrap();
            assert_eq!(queued, r#"[{"id":"pending"}]"#);
            installed.close().await.unwrap();
            assert!(!has_sidecars(&active).unwrap());

            let archive = fs::read_dir(&fixture.directory)
                .unwrap()
                .map(|entry| entry.unwrap().path())
                .find(|path| {
                    path.file_name()
                        .unwrap()
                        .to_string_lossy()
                        .starts_with("LastData_pre_restore_recovery_")
                })
                .unwrap();
            assert_eq!(fs::read(archive.join("active.db")).unwrap(), corrupt);
            assert_eq!(
                fs::read(archive.join("active.db-shm")).unwrap(),
                b"old sidecar"
            );
            fs::remove_file(archive.join("active.db-shm")).unwrap();
            fs::remove_file(archive.join("active.db")).unwrap();
            fs::remove_dir(archive).unwrap();
            fs::remove_file(active).unwrap();
        });
    }

    #[test]
    fn restore_snapshot_includes_uncheckpointed_wal_and_replaces_existing_file() {
        tauri::async_runtime::block_on(async {
            let fixture =
                StagedSnapshot::new(&std::env::temp_dir().join("last-backup-test.db")).unwrap();
            let source = SqliteConnectOptions::new()
                .filename(&fixture.path)
                .create_if_missing(true)
                .journal_mode(SqliteJournalMode::Wal);
            let mut writer = SqliteConnection::connect_with(&source).await.unwrap();
            sqlx::raw_sql("PRAGMA wal_autocheckpoint = 0; CREATE TABLE data (value TEXT);")
                .execute(&mut writer)
                .await
                .unwrap();
            checkpoint(&mut writer).await.unwrap();
            sqlx::query("INSERT INTO data VALUES ('latest in WAL')")
                .execute(&mut writer)
                .await
                .unwrap();
            assert!(has_sidecars(&fixture.path).unwrap());

            let active = fixture.directory.join("active.db");
            fs::write(&active, b"original").unwrap();
            let stage = StagedSnapshot::new(&active).unwrap();
            let mut reader = open_database(&fixture.path, true).await.unwrap();
            stage.capture(&mut reader).await.unwrap();
            reader.close().await.unwrap();
            stage.validate(false).await.unwrap();

            let wal = active.with_file_name("active.db-wal");
            fs::write(&wal, b"sidecar").unwrap();
            assert!(stage.install(&active).is_err());
            assert_eq!(fs::read(&active).unwrap(), b"original");
            assert_eq!(fs::read(&wal).unwrap(), b"sidecar");
            fs::remove_file(wal).unwrap();

            #[cfg(windows)]
            {
                use std::os::windows::fs::OpenOptionsExt;
                let lock = fs::OpenOptions::new()
                    .read(true)
                    .share_mode(0)
                    .open(&active)
                    .unwrap();
                assert!(stage.install(&active).is_err());
                drop(lock);
                assert_eq!(fs::read(&active).unwrap(), b"original");
            }

            stage.install(&active).unwrap();
            let mut installed = open_database(&active, true).await.unwrap();
            let value: String = sqlx::query_scalar("SELECT value FROM data")
                .fetch_one(&mut installed)
                .await
                .unwrap();
            assert_eq!(value, "latest in WAL");
            installed.close().await.unwrap();
            writer.close().await.unwrap();
            fs::remove_file(active).unwrap();
        });
    }

    #[test]
    fn checkpoint_reports_busy_when_a_reader_pins_the_wal() {
        tauri::async_runtime::block_on(async {
            let fixture =
                StagedSnapshot::new(&std::env::temp_dir().join("last-checkpoint-test.db")).unwrap();
            let options = SqliteConnectOptions::new()
                .filename(&fixture.path)
                .create_if_missing(true)
                .journal_mode(SqliteJournalMode::Wal)
                .busy_timeout(Duration::ZERO);
            let mut writer = SqliteConnection::connect_with(&options).await.unwrap();
            sqlx::query("CREATE TABLE data (value TEXT)")
                .execute(&mut writer)
                .await
                .unwrap();
            checkpoint(&mut writer).await.unwrap();

            let mut reader = open_database(&fixture.path, true).await.unwrap();
            let mut read_transaction = reader.begin().await.unwrap();
            sqlx::query("SELECT * FROM data")
                .fetch_all(&mut *read_transaction)
                .await
                .unwrap();
            sqlx::query("INSERT INTO data VALUES ('new')")
                .execute(&mut writer)
                .await
                .unwrap();
            assert!(checkpoint(&mut writer)
                .await
                .unwrap_err()
                .contains("busy=1"));
            read_transaction.rollback().await.unwrap();
            reader.close().await.unwrap();
            checkpoint(&mut writer).await.unwrap();
            writer.close().await.unwrap();
        });
    }

    #[test]
    fn clear_offline_queues_clears_order_offline_queue() {
        tauri::async_runtime::block_on(async {
            let fixture =
                StagedSnapshot::new(&std::env::temp_dir().join("last-clear-order-queue-test.db"))
                    .unwrap();
            let options = SqliteConnectOptions::new()
                .filename(&fixture.path)
                .create_if_missing(true);
            let mut conn = SqliteConnection::connect_with(&options).await.unwrap();
            sqlx::raw_sql(
                "CREATE TABLE order_offline_queue(sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, item_json TEXT NOT NULL);
                 INSERT INTO order_offline_queue(id, item_json) VALUES ('q1', '{\"id\":\"q1\"}');",
            )
            .execute(&mut conn)
            .await
            .unwrap();
            conn.close().await.unwrap();

            fixture.clear_offline_queues().await.unwrap();

            let mut verify = open_database(&fixture.path, true).await.unwrap();
            let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM order_offline_queue")
                .fetch_one(&mut verify)
                .await
                .unwrap();
            verify.close().await.unwrap();
            assert_eq!(count, 0);
        });
    }

    #[test]
    fn preserve_local_app_users_blocks_admin_escalation_on_restore() {
        tauri::async_runtime::block_on(async {
            let active_dir =
                StagedSnapshot::new(&std::env::temp_dir().join("last-active-users-test.db"))
                    .unwrap();
            let stage = StagedSnapshot::new(&std::env::temp_dir().join("last-stage-users-test.db"))
                .unwrap();

            let mut active_conn = SqliteConnection::connect_with(
                &SqliteConnectOptions::new()
                    .filename(&active_dir.path)
                    .create_if_missing(true),
            )
            .await
            .unwrap();
            sqlx::raw_sql(
                "CREATE TABLE app_users (id TEXT PRIMARY KEY, display_name TEXT, is_admin INTEGER, password_hash TEXT);
                 INSERT INTO app_users VALUES ('u1', 'Operatore', 0, 'hash_locale');",
            )
            .execute(&mut active_conn)
            .await
            .unwrap();
            active_conn.close().await.unwrap();

            let mut stage_conn = SqliteConnection::connect_with(
                &SqliteConnectOptions::new()
                    .filename(&stage.path)
                    .create_if_missing(true),
            )
            .await
            .unwrap();
            sqlx::raw_sql(
                "CREATE TABLE app_users (id TEXT PRIMARY KEY, display_name TEXT, is_admin INTEGER, password_hash TEXT);
                 INSERT INTO app_users VALUES ('evil', 'Attacker', 1, '');",
            )
            .execute(&mut stage_conn)
            .await
            .unwrap();
            stage_conn.close().await.unwrap();

            stage
                .preserve_local_app_users(&active_dir.path)
                .await
                .unwrap();

            let mut verify = open_database(&stage.path, true).await.unwrap();
            let rows: Vec<(String, i64)> = sqlx::query_as("SELECT id, is_admin FROM app_users")
                .fetch_all(&mut verify)
                .await
                .unwrap();
            verify.close().await.unwrap();
            assert_eq!(rows, vec![("u1".to_string(), 0)]);
        });
    }

    #[test]
    fn preserve_local_app_users_skips_corrupt_active_database() {
        tauri::async_runtime::block_on(async {
            let active_dir =
                StagedSnapshot::new(&std::env::temp_dir().join("last-corrupt-users-test.db"))
                    .unwrap();
            fs::write(&active_dir.path, vec![0x5a; 4096]).unwrap();

            let stage =
                StagedSnapshot::new(&std::env::temp_dir().join("last-corrupt-stage.db")).unwrap();
            let mut stage_conn = SqliteConnection::connect_with(
                &SqliteConnectOptions::new()
                    .filename(&stage.path)
                    .create_if_missing(true),
            )
            .await
            .unwrap();
            sqlx::raw_sql("CREATE TABLE app_users (id TEXT PRIMARY KEY, name TEXT);")
                .execute(&mut stage_conn)
                .await
                .unwrap();
            stage_conn.close().await.unwrap();

            stage
                .preserve_local_app_users(&active_dir.path)
                .await
                .unwrap();
        });
    }

    #[test]
    fn clear_offline_queues_clears_outbox_and_invoice_cursors() {
        tauri::async_runtime::block_on(async {
            let stage =
                StagedSnapshot::new(&std::env::temp_dir().join("last-clear-outbox.db")).unwrap();
            let mut conn = SqliteConnection::connect_with(
                &SqliteConnectOptions::new()
                    .filename(&stage.path)
                    .create_if_missing(true),
            )
            .await
            .unwrap();
            sqlx::raw_sql(
                "CREATE TABLE offline_outbox (id INTEGER PRIMARY KEY, status TEXT);
                 INSERT INTO offline_outbox VALUES (1, 'pending');
                 CREATE TABLE app_preferences (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT);
                 INSERT INTO app_preferences VALUES ('invoices_incremental_cursor:https://a.supabase.co', '{}', '2026-01-01');
                 INSERT INTO app_preferences VALUES ('other_pref', 'keep', '2026-01-01');",
            )
            .execute(&mut conn)
            .await
            .unwrap();
            conn.close().await.unwrap();

            stage.clear_offline_queues().await.unwrap();

            let mut verify = open_database(&stage.path, true).await.unwrap();
            let outbox_cnt: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM offline_outbox")
                .fetch_one(&mut verify)
                .await
                .unwrap();
            let remaining_prefs: Vec<String> =
                sqlx::query_scalar("SELECT key FROM app_preferences")
                    .fetch_all(&mut verify)
                    .await
                    .unwrap();
            verify.close().await.unwrap();
            assert_eq!(outbox_cnt, 0);
            assert_eq!(remaining_prefs, vec!["other_pref".to_string()]);
        });
    }
}
