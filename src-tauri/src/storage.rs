//! Penyimpanan lokal. Semua data disimpan sebagai file biasa di:
//!   Documents\Brainstorm AI\
//!     notes\        catatan (.md)
//!     relay\        sesi Diskusi & Audit (.json)
//!     analysis\     matriks Analisis (.json)
//!     compare\      tabel Perbandingan (.json)
//!     reports\      laporan modul Dokumentasi (.json)
//!     maps\         peta pikiran modul Visualisasi (.json)
//!     chats\        percakapan Chat API (.json)
//!     workspaces\   workspace bernama (.json)
//!     trash\        file yang "dihapus" (bisa dikembalikan manual)
//!     windows\      layout & isi panel tiap window (<id>.json)
//!     settings.json   pengaturan
//!     session.json    daftar window yang dipulihkan saat app dibuka lagi
//!
//! Karena berupa file biasa, folder ini bisa langsung disinkronkan ke Google Drive
//! (misalnya lewat Google Drive for desktop) tanpa kode tambahan.

use serde::Serialize;
use std::{fs, path::PathBuf, time::UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

const ROOT_NAME: &str = "Brainstorm AI";
pub const COLLECTIONS: &[&str] = &["notes", "relay", "analysis", "compare", "reports", "maps", "chats", "workspaces"];

pub fn root(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .document_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?;
    let dir = base.join(ROOT_NAME);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn collection_dir(app: &AppHandle, collection: &str) -> Result<PathBuf, String> {
    if !COLLECTIONS.contains(&collection) {
        return Err(format!("koleksi tidak dikenal: {collection}"));
    }
    let dir = root(app)?.join(collection);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Dipakai sinkron Drive: nama file dari Drive hanya diterima kalau lolos aturan yang sama.
pub fn is_safe_name(name: &str) -> bool {
    safe_name(name).is_ok()
}

/// Nama file harus sederhana: tanpa folder, tanpa "..", berakhiran .md atau .json.
fn safe_name(name: &str) -> Result<&str, String> {
    let ok_ext = name.ends_with(".md") || name.ends_with(".json");
    let bad = name.is_empty()
        || name.len() > 120
        || name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        || name.contains("..")
        || name.starts_with('.');
    if ok_ext && !bad {
        Ok(name)
    } else {
        Err(format!("nama file tidak valid: {name}"))
    }
}

#[derive(Serialize)]
pub struct DocMeta {
    name: String,
    modified: u64,
    size: u64,
}

#[tauri::command]
pub fn data_dir(app: AppHandle) -> Result<String, String> {
    Ok(root(&app)?.to_string_lossy().to_string())
}

fn valid_window_id(id: &str) -> Result<&str, String> {
    if !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_alphanumeric()) {
        Ok(id)
    } else {
        Err(format!("id window tidak valid: {id}"))
    }
}

fn windows_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = root(app)?.join("windows");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Pindahkan workspace.json lama (v0.1) menjadi workspace window pertama.
pub fn migrate_legacy_workspace(app: &AppHandle, window: &str) {
    let (Ok(r), Ok(dir)) = (root(app), windows_dir(app)) else { return };
    let legacy = r.join("workspace.json");
    if legacy.exists() {
        let _ = fs::rename(legacy, dir.join(format!("{window}.json")));
    }
}

/// Tulis workspace awal untuk window baru (misalnya saat membuka workspace bernama di jendela baru).
pub fn write_window_workspace(app: &AppHandle, window: &str, json: &str) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(json).map_err(|e| format!("JSON tidak valid: {e}"))?;
    let dir = windows_dir(app)?;
    fs::write(dir.join(format!("{}.json", valid_window_id(window)?)), json).map_err(|e| e.to_string())
}

/// Untuk ekspor/impor pengaturan. Path dipilih pengguna lewat dialog simpan/buka; hanya file .json.
fn json_path(path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    match p.extension().and_then(|e| e.to_str()) {
        Some(ext) if ext.eq_ignore_ascii_case("json") => Ok(p),
        _ => Err("hanya file .json yang didukung".into()),
    }
}

#[tauri::command]
pub fn file_write_json(path: String, content: String) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&content).map_err(|e| format!("JSON tidak valid: {e}"))?;
    fs::write(json_path(&path)?, content).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn file_read_json(path: String) -> Result<String, String> {
    let text = fs::read_to_string(json_path(&path)?).map_err(|e| e.to_string())?;
    if text.len() > 20 * 1024 * 1024 {
        return Err("file terlalu besar".into());
    }
    Ok(text)
}

/// Path ekspor dipilih pengguna lewat dialog simpan; ekstensinya dibatasi.
fn export_path(path: &str, allowed: &[&str]) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if allowed.contains(&ext.as_str()) {
        Ok(p)
    } else {
        Err(format!("jenis file tidak didukung untuk ekspor: .{ext}"))
    }
}

/// Ekspor teks (Markdown, HTML, SVG, CSV, TXT) ke file yang dipilih pengguna.
#[tauri::command]
pub fn file_write_text(path: String, content: String) -> Result<(), String> {
    let p = export_path(&path, &["md", "markdown", "html", "htm", "txt", "svg", "csv"])?;
    fs::write(p, content).map_err(|e| e.to_string())
}

/// Ekspor file biner (DOCX, PNG) yang dikirim frontend sebagai base64.
#[tauri::command]
pub fn file_write_base64(path: String, data: String) -> Result<(), String> {
    use base64::Engine;
    let p = export_path(&path, &["docx", "png"])?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.trim())
        .map_err(|e| format!("data tidak valid: {e}"))?;
    fs::write(p, bytes).map_err(|e| e.to_string())
}

/// Buka dokumen HTML di browser default supaya bisa dicetak atau disimpan sebagai PDF
/// (Ctrl+P → "Save as PDF" / "Microsoft Print to PDF"). File sementara disimpan di cache app.
#[tauri::command]
pub fn open_print_html(app: AppHandle, html: String) -> Result<(), String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("print");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Bersihkan file cetak lama (lebih dari sehari).
    if let Ok(entries) = fs::read_dir(&dir) {
        for e in entries.flatten() {
            let old = e
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age.as_secs() > 86_400);
            if old {
                let _ = fs::remove_file(e.path());
            }
        }
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let file = dir.join(format!("laporan-{stamp}.html"));
    fs::write(&file, html).map_err(|e| e.to_string())?;
    app.opener()
        .open_path(file.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn workspace_load(app: AppHandle, window: String) -> Result<Option<String>, String> {
    let path = windows_dir(&app)?.join(format!("{}.json", valid_window_id(&window)?));
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(path).map(Some).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn workspace_save(app: AppHandle, window: String, json: String) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&json).map_err(|e| format!("JSON tidak valid: {e}"))?;
    let dir = windows_dir(&app)?;
    let id = valid_window_id(&window)?;
    let tmp = dir.join(format!("{id}.json.tmp"));
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    fs::rename(tmp, dir.join(format!("{id}.json"))).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn doc_list(app: AppHandle, collection: String) -> Result<Vec<DocMeta>, String> {
    let dir = collection_dir(&app, &collection)?;
    let mut out = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if safe_name(&name).is_err() {
            continue;
        }
        let meta = entry.metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() {
            continue;
        }
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        out.push(DocMeta { name, modified, size: meta.len() });
    }
    out.sort_by_key(|d| std::cmp::Reverse(d.modified));
    Ok(out)
}

#[tauri::command]
pub fn doc_read(app: AppHandle, collection: String, name: String) -> Result<String, String> {
    let path = collection_dir(&app, &collection)?.join(safe_name(&name)?);
    fs::read_to_string(path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn doc_write(app: AppHandle, collection: String, name: String, content: String) -> Result<(), String> {
    let dir = collection_dir(&app, &collection)?;
    let name = safe_name(&name)?;
    let tmp = dir.join(format!(".{name}.tmp"));
    fs::write(&tmp, content).map_err(|e| e.to_string())?;
    fs::rename(tmp, dir.join(name)).map_err(|e| e.to_string())
}

/// Tidak menghapus permanen: file dipindah ke folder trash.
#[tauri::command]
pub fn doc_trash(app: AppHandle, collection: String, name: String) -> Result<(), String> {
    move_to_trash(&app, &collection, &name)
}

pub fn move_to_trash(app: &AppHandle, collection: &str, name: &str) -> Result<(), String> {
    let src = collection_dir(app, collection)?.join(safe_name(name)?);
    let trash = root(app)?.join("trash");
    fs::create_dir_all(&trash).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    fs::rename(src, trash.join(format!("{stamp}-{collection}-{name}"))).map_err(|e| e.to_string())
}

/// Buka teks lisensi pihak ketiga yang ikut terpasang (resource bundel).
#[tauri::command]
pub fn open_licenses(app: AppHandle) -> Result<(), String> {
    let path = app
        .path()
        .resolve("THIRD_PARTY_LICENSES.txt", tauri::path::BaseDirectory::Resource)
        .map_err(|e| e.to_string())?;
    if !path.exists() {
        return Err("file lisensi tidak ditemukan".into());
    }
    app.opener().open_path(path.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_data_dir(app: AppHandle) -> Result<(), String> {
    let dir = root(&app)?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}
