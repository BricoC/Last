use base64::{engine::general_purpose, Engine as _};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::UNIX_EPOCH;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const ALLOWED_ATTACHMENT_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "pdf", "txt", "log", "csv", "xlsx", "xls", "docx",
    "doc", "ods", "odt", "rtf",
];

const FORBIDDEN_INTERNAL_FILENAMES: &[&str] = &[
    "lastdata.db",
    "lastdata.db-wal",
    "lastdata.db-shm",
    "supabase.session.local.bin",
    "supabase.session.dev.local.bin",
    "supabase.local.json",
    "supabase.management.local.json",
    "supabase.management.local.bin",
    "supabase.monitor.local.bin",
];

const MAX_READ_ATTACHMENT_BYTES: u64 = 25 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfferAttachmentMeta {
    pub name: String,
    pub relative_path: String,
    pub size: u64,
    pub mime_type: String,
    pub modified_ms: u64,
}

fn sanitize_offer_id(offer_id: &str) -> Result<String, String> {
    let trimmed = offer_id.trim();
    if trimmed.is_empty() {
        return Err("ID offerta mancante.".to_string());
    }
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains("..") {
        return Err("ID offerta non valido.".to_string());
    }
    let clean: String = trimmed
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if clean.is_empty() || clean != trimmed {
        return Err("ID offerta non valido.".to_string());
    }
    Ok(clean)
}

fn sanitize_file_name(file_name: &str) -> String {
    let just_name = Path::new(file_name)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("allegato");
    let invalid = [
        '<', '>', ':', '"', '/', '\\', '|', '?', '*', '&', '^', '%', '!', '(', ')', ';', '`',
    ];
    let cleaned: String = just_name
        .chars()
        .map(|c| {
            if invalid.contains(&c) || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "allegato".to_string()
    } else {
        trimmed.to_string()
    }
}

fn ensure_not_symlink(path: &Path, label: &str) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => Err(format!(
            "Collegamento simbolico non consentito per {label}."
        )),
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Errore verifica percorso {label}: {e}")),
    }
}

fn is_unc_path(path: &Path) -> bool {
    path.components().any(|comp| {
        matches!(
            comp,
            Component::Prefix(prefix)
                if matches!(
                    prefix.kind(),
                    std::path::Prefix::UNC(_, _) | std::path::Prefix::VerbatimUNC(_, _)
                )
        )
    })
}

fn parse_safe_base_dir_syntax(base_dir: &str) -> Result<PathBuf, String> {
    let trimmed = base_dir.trim();
    if trimmed.is_empty() {
        return Err("Cartella allegati offerte non configurata.".to_string());
    }
    let base = PathBuf::from(trimmed);
    if !base.is_absolute() {
        return Err("La cartella allegati offerte deve essere un percorso assoluto.".to_string());
    }
    if is_unc_path(&base) {
        return Err("Percorsi di rete UNC non consentiti per la cartella allegati.".to_string());
    }
    for comp in base.components() {
        if matches!(comp, Component::ParentDir) {
            return Err("Percorso cartella allegati offerte non valido.".to_string());
        }
    }
    Ok(base)
}

fn normalize_path_for_prefix_check(path: &Path) -> String {
    crate::strip_windows_verbatim_prefix(path)
        .to_ascii_lowercase()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_string()
}

fn ensure_safe_base_dir_root(base_path: &Path, forbidden_dirs: &[PathBuf]) -> Result<(), String> {
    if base_path.parent().is_none() {
        return Err("La cartella allegati non può essere la root del disco.".to_string());
    }
    let trimmed = normalize_path_for_prefix_check(base_path);
    for forbidden in forbidden_dirs {
        let forbidden_norm = normalize_path_for_prefix_check(forbidden);
        if forbidden_norm.is_empty() {
            continue;
        }
        if trimmed == forbidden_norm
            || trimmed.starts_with(&format!("{forbidden_norm}/"))
            || forbidden_norm.starts_with(&format!("{trimmed}/"))
        {
            return Err("La cartella allegati non può coincidere con le cartelle interne dell'applicazione.".to_string());
        }
    }
    if trimmed == "c:/users" {
        return Err("La cartella allegati non può puntare a una cartella di sistema.".to_string());
    }
    let system_roots = [
        "/etc",
        "/usr",
        "/bin",
        "/sbin",
        "/var",
        "/system",
        "/library",
        "c:/windows",
        "c:/program files",
        "c:/program files (x86)",
        "c:/programdata",
    ];
    if system_roots
        .iter()
        .any(|sys| trimmed == *sys || trimmed.starts_with(&format!("{sys}/")))
    {
        return Err("La cartella allegati non può puntare a una cartella di sistema.".to_string());
    }
    Ok(())
}

fn canonicalize_existing_base_dir(base_dir: &str) -> Result<PathBuf, String> {
    let base = parse_safe_base_dir_syntax(base_dir)?;
    ensure_not_symlink(&base, "la cartella allegati")?;
    let canon = fs::canonicalize(&base)
        .map_err(|_| "Cartella allegati offerte non trovata o non accessibile.".to_string())?;
    if !canon.is_dir() {
        return Err("Il percorso allegati offerte non è una cartella.".to_string());
    }
    Ok(canon)
}

fn resolve_path_with_existing_ancestor(path: &Path) -> Result<PathBuf, String> {
    let mut missing_parts = Vec::new();
    let mut cursor = Some(path);
    while let Some(curr) = cursor {
        if curr.exists() {
            let mut resolved = fs::canonicalize(curr).map_err(|e| {
                format!(
                    "Impossibile risolvere il percorso allegati ({}): {}",
                    curr.display(),
                    e
                )
            })?;
            for part in missing_parts.into_iter().rev() {
                resolved.push(part);
            }
            return Ok(resolved);
        }
        if let Some(name) = curr.file_name() {
            missing_parts.push(name.to_os_string());
        } else {
            break;
        }
        cursor = curr.parent();
    }
    Ok(path.to_path_buf())
}

fn ensure_writable_base_dir(base_dir: &str, forbidden_dirs: &[PathBuf]) -> Result<PathBuf, String> {
    let base = parse_safe_base_dir_syntax(base_dir)?;
    ensure_not_symlink(&base, "la cartella allegati")?;
    let pre_check_path = resolve_path_with_existing_ancestor(&base)?;
    ensure_safe_base_dir_root(&pre_check_path, forbidden_dirs)?;
    if !base.exists() {
        fs::create_dir_all(&base).map_err(|e| {
            format!(
                "Impossibile creare la cartella allegati ({}): {}",
                base.display(),
                e
            )
        })?;
    }
    let canon = canonicalize_existing_base_dir(base_dir)?;
    ensure_safe_base_dir_root(&canon, forbidden_dirs)?;
    Ok(canon)
}

fn ensure_offer_subdir(canon_base: &Path, safe_id: &str, create: bool) -> Result<PathBuf, String> {
    let offer_dir = canon_base.join(safe_id);
    ensure_not_symlink(&offer_dir, "la sottocartella offerta")?;
    if create && !offer_dir.exists() {
        fs::create_dir_all(&offer_dir).map_err(|e| {
            format!(
                "Impossibile creare la cartella allegati ({}): {}",
                offer_dir.display(),
                e
            )
        })?;
    }
    if !offer_dir.exists() {
        return Err("Cartella allegati dell'offerta non trovata.".to_string());
    }
    let canon_offer = fs::canonicalize(&offer_dir)
        .map_err(|e| format!("Errore lettura cartella offerta: {e}"))?;
    if !canon_offer.starts_with(canon_base) || !canon_offer.is_dir() {
        return Err("Percorso sottocartella offerta non valido.".to_string());
    }
    Ok(canon_offer)
}

fn unique_target_path(dir: &Path, safe_name: &str) -> (String, PathBuf) {
    let candidate = dir.join(safe_name);
    if !candidate.exists() {
        return (safe_name.to_string(), candidate);
    }
    let path_obj = Path::new(safe_name);
    let stem = path_obj
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("allegato");
    let ext = path_obj.extension().and_then(|e| e.to_str()).unwrap_or("");
    for idx in 1..1000 {
        let next_name = if ext.is_empty() {
            format!("{}_{}", stem, idx)
        } else {
            format!("{}_{}.{}", stem, idx, ext)
        };
        let next_path = dir.join(&next_name);
        if !next_path.exists() {
            return (next_name, next_path);
        }
    }
    let fallback = format!(
        "{}_{}",
        std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0),
        safe_name
    );
    (fallback.clone(), dir.join(fallback))
}

fn infer_mime_type(file_name: &str) -> String {
    let ext = Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "pdf" => "application/pdf",
        "txt" | "log" | "csv" => "text/plain",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "xls" => "application/vnd.ms-excel",
        "xlsm" => "application/vnd.ms-excel.sheet.macroEnabled.12",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "doc" => "application/msword",
        "ods" => "application/vnd.oasis.opendocument.spreadsheet",
        "odt" => "application/vnd.oasis.opendocument.text",
        "rtf" => "application/rtf",
        _ => "application/octet-stream",
    }
    .to_string()
}

fn resolve_safe_relative_path(base_dir: &str, relative_path: &str) -> Result<PathBuf, String> {
    let canon_base = canonicalize_existing_base_dir(base_dir)?;
    let rel = Path::new(relative_path.trim());
    let mut clean_parts = Vec::new();
    for comp in rel.components() {
        match comp {
            Component::Normal(p) => clean_parts.push(p),
            _ => return Err("Percorso allegato non valido.".to_string()),
        }
    }
    if clean_parts.len() != 2 {
        return Err("Percorso allegato non valido.".to_string());
    }
    let offer_part = clean_parts[0]
        .to_str()
        .ok_or_else(|| "Percorso allegato non valido.".to_string())?;
    let safe_id = sanitize_offer_id(offer_part)?;
    let file_part = clean_parts[1]
        .to_str()
        .ok_or_else(|| "Percorso allegato non valido.".to_string())?;
    if file_part.is_empty() || file_part == "." || file_part == ".." {
        return Err("Percorso allegato non valido.".to_string());
    }

    let canon_offer = ensure_offer_subdir(&canon_base, &safe_id, false)?;
    let target = canon_offer.join(file_part);
    ensure_not_symlink(&target, "l'allegato")?;
    crate::validate_allowed_extension(&target, ALLOWED_ATTACHMENT_EXTENSIONS)?;
    if !target.exists() {
        return Err(
            "File non ancora sincronizzato su OneDrive o non trovato su questo PC. Riprova tra qualche secondo."
                .to_string(),
        );
    }
    let canon_target =
        fs::canonicalize(&target).map_err(|e| format!("Impossibile accedere all'allegato: {e}"))?;
    if !canon_target.starts_with(&canon_offer) || !canon_target.is_file() {
        return Err("Percorso allegato non valido.".to_string());
    }
    Ok(canon_target)
}

fn build_meta(
    offer_id: &str,
    file_name: &str,
    full_path: &Path,
) -> Result<OfferAttachmentMeta, String> {
    let meta =
        fs::metadata(full_path).map_err(|e| format!("Errore lettura file {}: {}", file_name, e))?;
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(OfferAttachmentMeta {
        name: file_name.to_string(),
        relative_path: format!("{}/{}", offer_id, file_name),
        size: meta.len(),
        mime_type: infer_mime_type(file_name),
        modified_ms,
    })
}

fn app_forbidden_dirs(app: &tauri::AppHandle) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    for candidate in [
        app.path().app_config_dir().ok(),
        app.path().app_data_dir().ok(),
        app.path().app_local_data_dir().ok(),
    ]
    .into_iter()
    .flatten()
    {
        if let Ok(canon) = fs::canonicalize(&candidate) {
            dirs.push(canon);
        } else {
            dirs.push(candidate);
        }
    }
    dirs
}

fn save_offer_attachment_inner(
    base_dir: &str,
    offer_id: &str,
    file_name: &str,
    bytes: Vec<u8>,
    forbidden_dirs: &[PathBuf],
) -> Result<OfferAttachmentMeta, String> {
    let canon_base = ensure_writable_base_dir(base_dir, forbidden_dirs)?;
    let safe_id = sanitize_offer_id(offer_id)?;
    let safe_name = sanitize_file_name(file_name);
    crate::validate_allowed_extension(Path::new(&safe_name), ALLOWED_ATTACHMENT_EXTENSIONS)?;

    let canon_offer = ensure_offer_subdir(&canon_base, &safe_id, true)?;
    let (final_name, target_path) = unique_target_path(&canon_offer, &safe_name);
    ensure_not_symlink(&target_path, "l'allegato di destinazione")?;
    fs::write(&target_path, bytes).map_err(|e| {
        format!(
            "Impossibile salvare l'allegato ({}): {}",
            target_path.display(),
            e
        )
    })?;

    build_meta(&safe_id, &final_name, &target_path)
}

#[tauri::command(rename_all = "camelCase")]
pub fn save_offer_attachment(
    app: tauri::AppHandle,
    base_dir: String,
    offer_id: String,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<OfferAttachmentMeta, String> {
    save_offer_attachment_inner(
        &base_dir,
        &offer_id,
        &file_name,
        bytes,
        &app_forbidden_dirs(&app),
    )
}

fn copy_offer_attachment_inner(
    base_dir: &str,
    offer_id: &str,
    source_path: &str,
    forbidden_dirs: &[PathBuf],
) -> Result<OfferAttachmentMeta, String> {
    let canon_base = ensure_writable_base_dir(base_dir, forbidden_dirs)?;
    let trimmed_src = source_path.trim();
    if trimmed_src.is_empty() {
        return Err("Percorso sorgente mancante.".to_string());
    }
    let src = PathBuf::from(trimmed_src);
    if !src.is_absolute()
        || is_unc_path(&src)
        || src.components().any(|c| matches!(c, Component::ParentDir))
    {
        return Err("Percorso sorgente non valido.".to_string());
    }
    ensure_not_symlink(&src, "il file sorgente")?;
    let canon_src = fs::canonicalize(&src)
        .map_err(|_| format!("File sorgente non trovato: {}", source_path))?;
    if !canon_src.is_file() {
        return Err(format!("File sorgente non trovato: {}", source_path));
    }

    for forbidden in forbidden_dirs {
        if canon_src.starts_with(forbidden) {
            return Err("Origine file non consentita per motivi di sicurezza.".to_string());
        }
    }
    let src_name_lower = canon_src
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if FORBIDDEN_INTERNAL_FILENAMES.contains(&src_name_lower.as_str()) {
        return Err("Origine file non consentita per motivi di sicurezza.".to_string());
    }

    crate::validate_allowed_extension(&canon_src, ALLOWED_ATTACHMENT_EXTENSIONS)?;

    let safe_id = sanitize_offer_id(offer_id)?;
    let raw_name = canon_src
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("allegato");
    let safe_name = sanitize_file_name(raw_name);
    crate::validate_allowed_extension(Path::new(&safe_name), ALLOWED_ATTACHMENT_EXTENSIONS)?;

    let canon_offer = ensure_offer_subdir(&canon_base, &safe_id, true)?;
    let (final_name, target_path) = unique_target_path(&canon_offer, &safe_name);
    ensure_not_symlink(&target_path, "l'allegato di destinazione")?;
    fs::copy(&canon_src, &target_path).map_err(|e| {
        format!(
            "Impossibile copiare l'allegato ({}): {}",
            target_path.display(),
            e
        )
    })?;

    build_meta(&safe_id, &final_name, &target_path)
}

#[tauri::command(rename_all = "camelCase")]
pub fn copy_offer_attachment(
    app: tauri::AppHandle,
    base_dir: String,
    offer_id: String,
    source_path: String,
) -> Result<OfferAttachmentMeta, String> {
    let forbidden = app_forbidden_dirs(&app);
    copy_offer_attachment_inner(&base_dir, &offer_id, &source_path, &forbidden)
}

fn read_offer_dir_items(
    offer_dir: &Path,
    safe_id: &str,
) -> Result<Vec<OfferAttachmentMeta>, String> {
    if !offer_dir.exists() || !offer_dir.is_dir() {
        return Ok(Vec::new());
    }
    ensure_not_symlink(offer_dir, "la sottocartella offerta")?;
    let mut items = Vec::new();
    let entries =
        fs::read_dir(offer_dir).map_err(|e| format!("Errore lettura cartella allegati: {}", e))?;
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(sym_meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if sym_meta.file_type().is_symlink() || !sym_meta.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') || name.eq_ignore_ascii_case("desktop.ini") {
            continue;
        }
        if crate::validate_allowed_extension(&path, ALLOWED_ATTACHMENT_EXTENSIONS).is_err() {
            continue;
        }
        if let Ok(meta) = build_meta(safe_id, name, &path) {
            items.push(meta);
        }
    }
    items.sort_by(|a, b| b.modified_ms.cmp(&a.modified_ms).then(a.name.cmp(&b.name)));
    Ok(items)
}

#[tauri::command(rename_all = "camelCase")]
pub fn list_offer_attachments(
    app: tauri::AppHandle,
    base_dir: String,
    offer_id: String,
) -> Result<Vec<OfferAttachmentMeta>, String> {
    let trimmed = base_dir.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let parsed = parse_safe_base_dir_syntax(trimmed)?;
    if !parsed.exists() {
        return Ok(Vec::new());
    }
    let canon_base = canonicalize_existing_base_dir(trimmed)?;
    ensure_safe_base_dir_root(&canon_base, &app_forbidden_dirs(&app))?;
    let safe_id = sanitize_offer_id(&offer_id)?;
    let offer_dir = canon_base.join(&safe_id);
    if !offer_dir.exists() {
        return Ok(Vec::new());
    }
    let canon_offer = ensure_offer_subdir(&canon_base, &safe_id, false)?;
    read_offer_dir_items(&canon_offer, &safe_id)
}

#[tauri::command(rename_all = "camelCase")]
pub fn list_all_offer_attachments(
    app: tauri::AppHandle,
    base_dir: String,
) -> Result<HashMap<String, Vec<OfferAttachmentMeta>>, String> {
    let trimmed = base_dir.trim();
    if trimmed.is_empty() {
        return Ok(HashMap::new());
    }
    let parsed = parse_safe_base_dir_syntax(trimmed)?;
    if !parsed.exists() {
        return Ok(HashMap::new());
    }
    let canon_base = canonicalize_existing_base_dir(trimmed)?;
    ensure_safe_base_dir_root(&canon_base, &app_forbidden_dirs(&app))?;
    let mut map = HashMap::new();
    let entries = fs::read_dir(&canon_base)
        .map_err(|e| format!("Errore scansione cartella allegati: {}", e))?;
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(sym_meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if sym_meta.file_type().is_symlink() || !sym_meta.is_dir() {
            continue;
        }
        let Some(folder_name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let Ok(safe_id) = sanitize_offer_id(folder_name) else {
            continue;
        };
        if let Ok(items) = read_offer_dir_items(&path, &safe_id) {
            if !items.is_empty() {
                map.insert(safe_id, items);
            }
        }
    }
    Ok(map)
}

#[tauri::command(rename_all = "camelCase")]
pub fn read_offer_attachment_data_url(
    app: tauri::AppHandle,
    base_dir: String,
    relative_path: String,
) -> Result<String, String> {
    let canon_base = canonicalize_existing_base_dir(&base_dir)?;
    ensure_safe_base_dir_root(&canon_base, &app_forbidden_dirs(&app))?;
    let target = resolve_safe_relative_path(&base_dir, &relative_path)?;
    crate::validate_allowed_extension(&target, ALLOWED_ATTACHMENT_EXTENSIONS)?;
    let meta = fs::metadata(&target).map_err(|e| format!("Impossibile leggere il file: {}", e))?;
    if meta.len() > MAX_READ_ATTACHMENT_BYTES {
        return Err(format!(
            "Allegato troppo grande per l'anteprima ({} MB, limite {} MB).",
            meta.len() / (1024 * 1024),
            MAX_READ_ATTACHMENT_BYTES / (1024 * 1024)
        ));
    }
    let bytes = fs::read(&target).map_err(|e| format!("Impossibile leggere il file: {}", e))?;
    let mime = infer_mime_type(target.to_string_lossy().as_ref());
    let b64 = general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:{};base64,{}", mime, b64))
}

#[tauri::command(rename_all = "camelCase")]
pub fn open_offer_attachment(
    app: tauri::AppHandle,
    base_dir: String,
    relative_path: String,
) -> Result<(), String> {
    let canon_base = canonicalize_existing_base_dir(&base_dir)?;
    ensure_safe_base_dir_root(&canon_base, &app_forbidden_dirs(&app))?;
    let target = resolve_safe_relative_path(&base_dir, &relative_path)?;
    crate::validate_allowed_extension(&target, ALLOWED_ATTACHMENT_EXTENSIONS)?;
    let display_path = crate::strip_windows_verbatim_prefix(&target);
    app.opener()
        .open_path(display_path, None::<&str>)
        .map_err(|e| format!("Impossibile aprire il file: {}", e))?;
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub fn delete_offer_attachment(
    app: tauri::AppHandle,
    base_dir: String,
    relative_path: String,
) -> Result<(), String> {
    let canon_base = canonicalize_existing_base_dir(&base_dir)?;
    ensure_safe_base_dir_root(&canon_base, &app_forbidden_dirs(&app))?;
    let rel = Path::new(relative_path.trim());
    let mut clean_parts = Vec::new();
    for comp in rel.components() {
        match comp {
            Component::Normal(p) => clean_parts.push(p),
            _ => return Err("Percorso allegato non valido.".to_string()),
        }
    }
    if clean_parts.len() != 2 {
        return Err("Percorso allegato non valido.".to_string());
    }
    let offer_part = clean_parts[0]
        .to_str()
        .ok_or_else(|| "Percorso allegato non valido.".to_string())?;
    let safe_id = sanitize_offer_id(offer_part)?;
    let file_part = clean_parts[1]
        .to_str()
        .ok_or_else(|| "Percorso allegato non valido.".to_string())?;
    let offer_dir = canon_base.join(&safe_id);
    if !offer_dir.exists() {
        return Ok(());
    }
    let canon_offer = ensure_offer_subdir(&canon_base, &safe_id, false)?;
    let target = canon_offer.join(file_part);
    ensure_not_symlink(&target, "l'allegato")?;
    crate::validate_allowed_extension(&target, ALLOWED_ATTACHMENT_EXTENSIONS)?;
    if target.is_file() {
        let canon_target = fs::canonicalize(&target)
            .map_err(|e| format!("Impossibile accedere all'allegato: {e}"))?;
        if !canon_target.starts_with(&canon_offer) {
            return Err("Percorso allegato non valido.".to_string());
        }
        fs::remove_file(&canon_target)
            .map_err(|e| format!("Impossibile eliminare l'allegato: {}", e))?;
    }
    if let Ok(mut rd) = fs::read_dir(&canon_offer) {
        if rd.next().is_none() {
            let _ = fs::remove_dir(&canon_offer);
        }
    }
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub fn delete_offer_attachments_dir(
    app: tauri::AppHandle,
    base_dir: String,
    offer_id: String,
) -> Result<(), String> {
    let trimmed = base_dir.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    let parsed = parse_safe_base_dir_syntax(trimmed)?;
    if !parsed.exists() {
        return Ok(());
    }
    let canon_base = canonicalize_existing_base_dir(trimmed)?;
    ensure_safe_base_dir_root(&canon_base, &app_forbidden_dirs(&app))?;
    let safe_id = sanitize_offer_id(&offer_id)?;
    let offer_dir = canon_base.join(&safe_id);
    if !offer_dir.exists() {
        return Ok(());
    }
    let canon_offer = ensure_offer_subdir(&canon_base, &safe_id, false)?;
    if canon_offer == canon_base {
        return Err("Percorso sottocartella offerta non valido.".to_string());
    }
    let entries = fs::read_dir(&canon_offer).map_err(|e| {
        format!(
            "Impossibile leggere la cartella allegati dell'offerta: {}",
            e
        )
    })?;
    for entry in entries.flatten() {
        let entry_path = entry.path();
        ensure_not_symlink(&entry_path, "l'allegato da rimuovere")?;
        if entry_path.is_file() {
            fs::remove_file(&entry_path).map_err(|e| {
                format!("Impossibile rimuovere il file allegato dell'offerta: {}", e)
            })?;
        }
    }
    fs::remove_dir(&canon_offer).map_err(|e| {
        format!(
            "Impossibile rimuovere la cartella allegati dell'offerta: {}",
            e
        )
    })?;
    Ok(())
}

#[tauri::command]
pub fn get_clipboard_file_paths() -> Result<Vec<String>, String> {
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("powershell");
        cmd.args([
            "-NoProfile",
            "-Command",
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $files = Get-Clipboard -Format FileDropList; if ($files) { $files | ForEach-Object { $_.FullName } }",
        ])
        .creation_flags(CREATE_NO_WINDOW);
        let out = cmd
            .output()
            .map_err(|e| format!("Errore lettura appunti: {}", e))?;
        let text = String::from_utf8_lossy(&out.stdout);
        let paths: Vec<String> = text
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty() && Path::new(l).is_file())
            .collect();
        Ok(paths)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(Vec::new())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "last-offer-att-test-{}-{}",
            name,
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rejects_executable_and_svg_extensions_and_sanitizes_shell_metacharacters() {
        let root = temp_dir("ext");
        let base = root.join("offerte");
        fs::create_dir_all(&base).unwrap();
        let base_str = base.to_string_lossy().to_string();

        for bad in [
            "payload.bat",
            "drop.exe",
            "script.ps1",
            "xss.svg",
            "macro.xlsm",
            "noext",
        ] {
            assert!(
                save_offer_attachment_inner(&base_str, "offer-1", bad, b"data".to_vec(), &[],)
                    .is_err(),
                "expected rejection for {bad}"
            );
        }

        let ok = save_offer_attachment_inner(
            &base_str,
            "offer-1",
            "offerta&2026^test%.pdf",
            b"%PDF-1.4".to_vec(),
            &[],
        )
        .expect("pdf attachment should succeed");
        assert!(!ok.name.contains('&'));
        assert!(!ok.name.contains('^'));
        assert!(!ok.name.contains('%'));
        assert_eq!(ok.mime_type, "application/pdf");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn blocks_traversal_unc_and_forbidden_base_dir() {
        let root = temp_dir("trav");
        let base = root.join("offerte");
        let app_cfg = root.join("app_config");
        fs::create_dir_all(&base).unwrap();
        fs::create_dir_all(&app_cfg).unwrap();

        let traversal_base = format!("{}\\..\\other", base.to_string_lossy());
        assert!(save_offer_attachment_inner(
            &traversal_base,
            "offer-1",
            "ok.pdf",
            b"%PDF".to_vec(),
            &[],
        )
        .is_err());
        assert!(save_offer_attachment_inner(
            r"\\server\share\offerte",
            "offer-1",
            "ok.pdf",
            b"%PDF".to_vec(),
            &[],
        )
        .is_err());
        assert!(save_offer_attachment_inner(
            &app_cfg.to_string_lossy(),
            "offer-1",
            "ok.pdf",
            b"%PDF".to_vec(),
            &[fs::canonicalize(&app_cfg).unwrap()],
        )
        .is_err());
        assert!(resolve_safe_relative_path(&traversal_base, "offer-1/ok.pdf").is_err());
        assert!(resolve_safe_relative_path("relative/path", "offer-1/ok.pdf").is_err());
        assert!(resolve_safe_relative_path(&base.to_string_lossy(), "../secret/ok.pdf").is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn blocks_copying_internal_app_files_and_forbidden_dirs() {
        let root = temp_dir("copy");
        let base = root.join("offerte");
        let app_cfg = root.join("app_config");
        fs::create_dir_all(&base).unwrap();
        fs::create_dir_all(&app_cfg).unwrap();

        let session_file = root.join("supabase.session.local.bin");
        fs::write(&session_file, b"secret").unwrap();
        assert!(copy_offer_attachment_inner(
            &base.to_string_lossy(),
            "offer-1",
            &session_file.to_string_lossy(),
            &[fs::canonicalize(&app_cfg).unwrap()],
        )
        .is_err());

        let internal_pdf = app_cfg.join("internal.pdf");
        fs::write(&internal_pdf, b"%PDF").unwrap();
        assert!(copy_offer_attachment_inner(
            &base.to_string_lossy(),
            "offer-1",
            &internal_pdf.to_string_lossy(),
            &[fs::canonicalize(&app_cfg).unwrap()],
        )
        .is_err());

        let external_pdf = root.join("catalogo.pdf");
        fs::write(&external_pdf, b"%PDF-1.7").unwrap();
        let copied = copy_offer_attachment_inner(
            &base.to_string_lossy(),
            "offer-1",
            &external_pdf.to_string_lossy(),
            &[fs::canonicalize(&app_cfg).unwrap()],
        )
        .expect("valid pdf outside forbidden dirs should copy");
        assert_eq!(copied.name, "catalogo.pdf");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn ensure_safe_base_dir_blocks_system_subdirs_and_uncreated_forbidden_dirs() {
        let root =
            std::env::temp_dir().join(format!("last_offer_base_guard_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let app_cfg = root.join("app_cfg");
        fs::create_dir_all(&app_cfg).unwrap();
        let uncreated_inside_app_cfg = app_cfg.join("nested").join("attachments");

        assert!(ensure_writable_base_dir(
            &uncreated_inside_app_cfg.to_string_lossy(),
            &[fs::canonicalize(&app_cfg).unwrap()],
        )
        .is_err());
        assert!(!uncreated_inside_app_cfg.exists());

        assert!(ensure_safe_base_dir_root(Path::new(r"C:\Program Files\SomeApp"), &[]).is_err());
        assert!(ensure_safe_base_dir_root(Path::new(r"C:\ProgramData\SomeApp"), &[]).is_err());
        assert!(ensure_safe_base_dir_root(Path::new(r"C:\Users"), &[]).is_err());

        let _ = fs::remove_dir_all(&root);
    }
}
