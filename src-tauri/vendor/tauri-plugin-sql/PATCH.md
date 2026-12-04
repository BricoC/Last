# Local compatibility patch

This is the unmodified Rust source of `tauri-plugin-sql` 2.6.0, distributed under the included upstream license.

The dependency is adjusted to SQLx 0.9.1 so the application and Tauri SQL plugin share one SQLite native-link crate and can use the patched `libsqlite3-sys` 0.40.x. The small source adaptations use SQLx 0.9's `AssertSqlSafe` for application-authored SQL statements and `SqlSafeStr` for static embedded migration SQL; bound runtime values remain separate query parameters.

Additional local hardening in `src/wrapper.rs`:
- `checked_path_mapper` restricts `sqlite:` connection URLs to `LastData.db` inside `app_config_dir`, blocking traversal (`..`) and arbitrary paths.
- `app_config_dir()` and `create_dir_all()` errors return `Err` instead of panicking with `.expect(...)`.
- Integer JSON parameters bind as `i64` via `as_i64()` before falling back to `as_f64()` to avoid truncating 64-bit integers above `2^53`.

Upstream source: <https://github.com/tauri-apps/plugins-workspace/tree/v2/plugins/sql>
Crates.io release: <https://crates.io/crates/tauri-plugin-sql/2.6.0>
Revisit and remove this local patch when a compatible upstream Tauri SQL plugin release supports SQLx 0.9.
