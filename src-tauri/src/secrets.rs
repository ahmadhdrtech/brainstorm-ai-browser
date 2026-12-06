//! Rahasia (API key, token Google Drive) disimpan di Windows Credential Manager lewat
//! crate `keyring`, bukan di file. Frontend tidak pernah bisa membaca isinya kembali:
//! perintah di sini hanya menyimpan, menghapus, dan melaporkan apakah sebuah rahasia ada.

const SERVICE: &str = "Brainstorm AI";

fn entry(name: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, name).map_err(|e| e.to_string())
}

pub fn get(name: &str) -> Option<String> {
    entry(name).ok()?.get_password().ok().filter(|s| !s.is_empty())
}

pub fn set(name: &str, value: &str) -> Result<(), String> {
    entry(name)?.set_password(value).map_err(|e| e.to_string())
}

pub fn delete(name: &str) {
    if let Ok(e) = entry(name) {
        let _ = e.delete_credential();
    }
}

/// Nama rahasia untuk API key penyedia. Hanya penyedia yang dikenal yang diizinkan.
pub fn api_key_name(provider: &str) -> Result<String, String> {
    match provider {
        "gemini" | "deepseek" | "openrouter" | "custom" => Ok(format!("api:{provider}")),
        _ => Err(format!("penyedia tidak dikenal: {provider}")),
    }
}

#[tauri::command]
pub fn api_key_set(provider: String, key: String) -> Result<(), String> {
    let key = key.trim();
    if key.is_empty() || key.len() > 512 || key.chars().any(char::is_whitespace) {
        return Err("API key tidak valid".into());
    }
    set(&api_key_name(&provider)?, key)
}

#[tauri::command]
pub fn api_key_clear(provider: String) -> Result<(), String> {
    delete(&api_key_name(&provider)?);
    Ok(())
}

/// Penyedia mana saja yang sudah punya API key tersimpan.
#[tauri::command]
pub fn api_key_status() -> std::collections::HashMap<String, bool> {
    ["gemini", "deepseek", "openrouter", "custom"]
        .iter()
        .map(|p| (p.to_string(), get(&format!("api:{p}")).is_some()))
        .collect()
}
