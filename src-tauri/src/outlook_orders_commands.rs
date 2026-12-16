use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

#[derive(Debug, Serialize)]
pub struct OutlookPdfAttachment {
    pub entry_id: String,
    pub subject: String,
    pub sender_name: String,
    pub sender_email: String,
    pub received_iso: String,
    pub categories: Vec<String>,
    pub filename: String,
    pub base64: String,
}

#[derive(Debug, Serialize)]
pub struct OutlookScanResult {
    pub items: Vec<OutlookPdfAttachment>,
    pub categories: Vec<String>,
    pub account_used: String,
}

#[derive(Debug, Deserialize)]
struct PsManifestItem {
    entry_id: String,
    subject: String,
    sender_name: String,
    sender_email: String,
    received_iso: String,
    categories: Vec<String>,
    filename: String,
    temp_path: String,
}

#[derive(Debug, Deserialize)]
struct PsManifest {
    account_used: String,
    categories: Vec<String>,
    items: Vec<PsManifestItem>,
}

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(target_os = "windows")]
fn run_ps_script(script_content: &str, temp_dir: &Path) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    let ps_path = temp_dir.join("outlook_task.ps1");
    // Write UTF-8 with BOM so PowerShell 5.1 reads accented characters cleanly
    let mut bytes = vec![0xEF, 0xBB, 0xBF];
    bytes.extend_from_slice(script_content.as_bytes());
    fs::write(&ps_path, bytes).map_err(|e| format!("Errore scrittura script PowerShell: {e}"))?;

    let mut cmd = Command::new("powershell");
    cmd.args([
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        &ps_path.to_string_lossy(),
    ]);
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

    let output = cmd
        .output()
        .map_err(|e| format!("Errore esecuzione PowerShell: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!("Errore Outlook Classic: {detail}"));
    }

    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

fn resolve_client_orders_pdf_dir(
    app: &tauri::AppHandle,
    custom_dir: Option<String>,
) -> Result<PathBuf, String> {
    if let Some(dir) = custom_dir {
        let trimmed = dir.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Impossibile risolvere app_data_dir: {e}"))?
        .join("client_orders_pdfs"))
}

#[tauri::command]
pub fn save_client_order_pdf(
    app: tauri::AppHandle,
    source_hash: String,
    filename: String,
    base64: String,
    custom_dir: Option<String>,
) -> Result<String, String> {
    use base64::{engine::general_purpose, Engine as _};

    let clean_hash: String = source_hash
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(32)
        .collect();
    if clean_hash.is_empty() {
        return Err("Hash PDF non valido.".to_string());
    }

    let base_dir = resolve_client_orders_pdf_dir(&app, custom_dir)?;
    fs::create_dir_all(&base_dir)
        .map_err(|e| format!("Impossibile creare cartella PDF ordini: {e}"))?;

    let safe_name: String = filename
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let final_name = if safe_name.to_lowercase().ends_with(".pdf") {
        format!("{clean_hash}_{safe_name}")
    } else {
        format!("{clean_hash}_{safe_name}.pdf")
    };

    let target = base_dir.join(final_name);
    if !target.exists() {
        let bytes = general_purpose::STANDARD
            .decode(base64.trim())
            .map_err(|e| format!("Errore decodifica base64 PDF: {e}"))?;
        fs::write(&target, bytes).map_err(|e| format!("Errore salvataggio PDF ordine: {e}"))?;
    }

    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
pub fn open_client_order_pdf(
    app: tauri::AppHandle,
    source_hash: String,
    custom_dir: Option<String>,
) -> Result<(), String> {
    let clean_hash: String = source_hash
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(32)
        .collect();
    if clean_hash.is_empty() {
        return Err("PDF originale non disponibile per questo ordine.".to_string());
    }

    let base_dir = resolve_client_orders_pdf_dir(&app, custom_dir)?;

    if !base_dir.exists() {
        return Err(
            "Nessun PDF archiviato trovato. Reimporta l'ordine per salvarne una copia.".to_string(),
        );
    }

    let prefix = format!("{clean_hash}_");
    let found = fs::read_dir(&base_dir)
        .map_err(|e| format!("Errore lettura cartella PDF: {e}"))?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .find(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.starts_with(&prefix))
                .unwrap_or(false)
        });

    let pdf_path = found.ok_or_else(|| {
        "PDF originale non trovato in archivio (ordine importato prima dell'attivazione dell'archivio PDF).".to_string()
    })?;

    app.opener()
        .open_path(pdf_path.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| format!("Impossibile aprire il PDF: {e}"))
}

#[tauri::command]
pub fn read_client_order_pdf_base64(
    app: tauri::AppHandle,
    source_hash: String,
    custom_dir: Option<String>,
) -> Result<String, String> {
    use base64::{engine::general_purpose, Engine as _};

    let clean_hash: String = source_hash
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(32)
        .collect();
    if clean_hash.is_empty() {
        return Err("PDF originale non disponibile per questo ordine.".to_string());
    }

    let base_dir = resolve_client_orders_pdf_dir(&app, custom_dir)?;
    if !base_dir.exists() {
        return Err(
            "Nessun PDF archiviato trovato. Reimporta l'ordine per salvarne una copia.".to_string(),
        );
    }

    let prefix = format!("{clean_hash}_");
    let found = fs::read_dir(&base_dir)
        .map_err(|e| format!("Errore lettura cartella PDF: {e}"))?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .find(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.starts_with(&prefix))
                .unwrap_or(false)
        });

    let pdf_path = found.ok_or_else(|| {
        "PDF originale non trovato in archivio (ordine importato prima dell'attivazione dell'archivio PDF).".to_string()
    })?;

    let bytes = fs::read(&pdf_path).map_err(|e| format!("Errore lettura PDF: {e}"))?;
    Ok(general_purpose::STANDARD.encode(bytes))
}

#[cfg(target_os = "windows")]
#[link(name = "user32")]
extern "system" {
    fn GetAsyncKeyState(v_key: i32) -> i16;
}

#[tauri::command]
pub fn is_escape_pressed_in_focused_window(window: tauri::WebviewWindow) -> bool {
    #[cfg(target_os = "windows")]
    {
        if !window.is_focused().unwrap_or(false) {
            return false;
        }
        const VK_ESCAPE: i32 = 0x1B;
        let state = unsafe { GetAsyncKeyState(VK_ESCAPE) };
        (state as u16 & 0x8000) != 0
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = window;
        false
    }
}

#[tauri::command]
pub fn delete_client_order_pdf(
    app: tauri::AppHandle,
    source_hash: String,
    custom_dir: Option<String>,
) -> Result<bool, String> {
    let clean_hash: String = source_hash
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(32)
        .collect();
    if clean_hash.is_empty() {
        return Ok(false);
    }

    let base_dir = resolve_client_orders_pdf_dir(&app, custom_dir)?;
    if !base_dir.exists() {
        return Ok(false);
    }

    let prefix = format!("{clean_hash}_");
    let mut deleted = false;
    if let Ok(entries) = fs::read_dir(&base_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            let matches = path
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.starts_with(&prefix))
                .unwrap_or(false);
            if matches && fs::remove_file(&path).is_ok() {
                deleted = true;
            }
        }
    }

    Ok(deleted)
}

#[tauri::command]
pub fn scan_outlook_order_pdfs(
    days_back: u32,
    account_hint: Option<String>,
) -> Result<OutlookScanResult, String> {
    #[cfg(target_os = "windows")]
    {
        use base64::{engine::general_purpose, Engine as _};

        let clamped_days = days_back.clamp(1, 150);
        let unique_name = format!(
            "last_outlook_scan_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        );
        let temp_dir = std::env::temp_dir().join(unique_name);
        let attach_dir = temp_dir.join("pdfs");
        fs::create_dir_all(&attach_dir)
            .map_err(|e| format!("Errore creazione cartella temporanea: {e}"))?;
        let _guard = TempDirGuard(temp_dir.clone());

        let manifest_path = temp_dir.join("manifest.json");
        let hint_b64 =
            general_purpose::STANDARD.encode(account_hint.unwrap_or_default().as_bytes());
        let attach_dir_b64 =
            general_purpose::STANDARD.encode(attach_dir.to_string_lossy().as_bytes());
        let manifest_b64 =
            general_purpose::STANDARD.encode(manifest_path.to_string_lossy().as_bytes());

        let ps_script = format!(
            r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
function _d($s) {{ [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($s)) }}

$hint = _d '{hint_b64}'
$attachDir = _d '{attach_dir_b64}'
$manifestPath = _d '{manifest_b64}'
$cutoff = (Get-Date).AddDays(-{clamped_days})

try {{
    $outlook = [Runtime.InteropServices.Marshal]::GetActiveObject("Outlook.Application")
}} catch {{
    $outlook = New-Object -ComObject Outlook.Application
}}

$ns = $outlook.GetNamespace("MAPI")
$inbox = $null
$accountUsed = ""

if ($hint -and $hint.Trim() -ne "") {{
    foreach ($store in $ns.Stores) {{
        if ($store.DisplayName -like "*$hint*") {{
            try {{
                $inbox = $store.GetDefaultFolder(6)
                $accountUsed = [string]$store.DisplayName
                break
            }} catch {{}}
        }}
    }}
}}

if ($null -eq $inbox) {{
    $inbox = $ns.GetDefaultFolder(6)
    $accountUsed = [string]$inbox.Store.DisplayName
}}

$allCategories = @()
try {{
    foreach ($cat in $ns.Categories) {{
        $allCategories += [string]$cat.Name
    }}
}} catch {{}}

$items = $inbox.Items
$items.Sort("[ReceivedTime]", $true)

$results = @()
$idx = 0
$maxEmails = 1000
$scanned = 0

foreach ($mail in $items) {{
    $scanned++
    if ($scanned -gt $maxEmails) {{ break }}
    try {{
        if ($mail.Class -ne 43) {{ continue }}
        $recTime = $mail.ReceivedTime
        if ($recTime -lt $cutoff) {{ break }}
        if ($mail.Attachments.Count -eq 0) {{ continue }}

        $cats = @()
        if ($mail.Categories) {{
            $cats = @($mail.Categories -split '[,;]' | ForEach-Object {{ $_.Trim() }} | Where-Object {{ $_ -ne '' }})
        }}

        $senderEmail = ""
        try {{
            if ($mail.SenderEmailType -eq "EX") {{
                $senderEmail = [string]$mail.Sender.GetExchangeUser().PrimarySmtpAddress
            }} else {{
                $senderEmail = [string]$mail.SenderEmailAddress
            }}
        }} catch {{
            $senderEmail = [string]$mail.SenderEmailAddress
        }}

        foreach ($att in $mail.Attachments) {{
            $fname = [string]$att.FileName
            if ($fname -match '\.pdf$') {{
                $idx++
                $safeName = ($fname -replace '[^a-zA-Z0-9._-]', '_')
                $outFile = Join-Path $attachDir ("$idx" + "_" + $safeName)
                $att.SaveAsFile($outFile)

                $results += [PSCustomObject]@{{
                    entry_id = [string]$mail.EntryID
                    subject = [string]$mail.Subject
                    sender_name = [string]$mail.SenderName
                    sender_email = $senderEmail
                    received_iso = $recTime.ToString("yyyy-MM-ddTHH:mm:ss")
                    categories = $cats
                    filename = $fname
                    temp_path = $outFile
                }}
            }}
        }}
    }} catch {{}}
}}

$payload = [PSCustomObject]@{{
    account_used = $accountUsed
    categories = $allCategories
    items = $results
}}

$json = $payload | ConvertTo-Json -Depth 5 -Compress
[System.IO.File]::WriteAllText($manifestPath, $json, [System.Text.Encoding]::UTF8)
"#
        );

        let _ = run_ps_script(&ps_script, &temp_dir)?;
        let manifest_raw = fs::read_to_string(&manifest_path)
            .map_err(|e| format!("Errore lettura risultati Outlook: {e}"))?;
        let manifest_clean = manifest_raw.trim_start_matches('\u{FEFF}');
        let manifest: PsManifest = serde_json::from_str(manifest_clean)
            .map_err(|e| format!("Errore parsing dati Outlook: {e}"))?;

        let mut items = Vec::with_capacity(manifest.items.len());
        for entry in manifest.items {
            let pdf_bytes = match fs::read(&entry.temp_path) {
                Ok(b) => b,
                Err(_) => continue,
            };
            items.push(OutlookPdfAttachment {
                entry_id: entry.entry_id,
                subject: entry.subject,
                sender_name: entry.sender_name,
                sender_email: entry.sender_email,
                received_iso: entry.received_iso,
                categories: entry.categories,
                filename: entry.filename,
                base64: general_purpose::STANDARD.encode(pdf_bytes),
            });
        }

        Ok(OutlookScanResult {
            items,
            categories: manifest.categories,
            account_used: manifest.account_used,
        })
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (days_back, account_hint);
        Err("La lettura diretta da Outlook Classic è supportata solo su Windows.".to_string())
    }
}

#[tauri::command]
pub fn apply_outlook_category(
    entry_ids: Vec<String>,
    category_name: String,
    color_index: Option<i32>,
) -> Result<usize, String> {
    if entry_ids.is_empty() || category_name.trim().is_empty() {
        return Ok(0);
    }

    #[cfg(target_os = "windows")]
    {
        use base64::{engine::general_purpose, Engine as _};

        let unique_name = format!(
            "last_outlook_cat_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        );
        let temp_dir = std::env::temp_dir().join(unique_name);
        fs::create_dir_all(&temp_dir)
            .map_err(|e| format!("Errore creazione cartella temporanea: {e}"))?;
        let _guard = TempDirGuard(temp_dir.clone());

        let ids_json = serde_json::to_string(&entry_ids)
            .map_err(|e| format!("Errore serializzazione ID email: {e}"))?;
        let ids_b64 = general_purpose::STANDARD.encode(ids_json.as_bytes());
        let cat_b64 = general_purpose::STANDARD.encode(category_name.trim().as_bytes());
        // olCategoryColorOlive = 4 (verde lime)
        let color_val = color_index.unwrap_or(4);

        let ps_script = format!(
            r#"
$ErrorActionPreference = 'Stop'
function _d($s) {{ [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($s)) }}

$ids = (_d '{ids_b64}') | ConvertFrom-Json
$catName = (_d '{cat_b64}').Trim()

try {{
    $outlook = [Runtime.InteropServices.Marshal]::GetActiveObject("Outlook.Application")
}} catch {{
    $outlook = New-Object -ComObject Outlook.Application
}}

$ns = $outlook.GetNamespace("MAPI")

$exists = $false
try {{
    foreach ($c in $ns.Categories) {{
        if ([string]$c.Name -ieq $catName) {{
            $exists = $true
            break
        }}
    }}
    if (-not $exists) {{
        $null = $ns.Categories.Add($catName, {color_val})
    }}
}} catch {{}}

$updated = 0
foreach ($id in $ids) {{
    try {{
        $mail = $ns.GetItemFromID([string]$id)
        if ($null -eq $mail) {{ continue }}
        $current = @()
        if ($mail.Categories) {{
            $current = @($mail.Categories -split '[,;]' | ForEach-Object {{ $_.Trim() }} | Where-Object {{ $_ -ne '' }})
        }}
        $hasAlready = $false
        foreach ($c in $current) {{
            if ($c -ieq $catName) {{ $hasAlready = $true; break }}
        }}
        if (-not $hasAlready) {{
            $current += $catName
            $mail.Categories = ($current -join ", ")
            $mail.Save()
            $updated++
        }}
    }} catch {{}}
}}

Write-Output $updated
"#
        );

        let stdout = run_ps_script(&ps_script, &temp_dir)?;
        let count = stdout.trim().parse::<usize>().unwrap_or(0);
        Ok(count)
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (entry_ids, category_name, color_index);
        Err("L'applicazione delle categorie Outlook è supportata solo su Windows.".to_string())
    }
}
