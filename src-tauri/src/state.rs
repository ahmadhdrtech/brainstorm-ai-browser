//! State bersama di sisi Rust: pengaturan (sumber kebenarannya ada di settings.json,
//! strukturnya ditentukan oleh UI), daftar panel yang terbuka, daftar window, dan profil tamu.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::{atomic::AtomicU32, Mutex},
};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::storage::root;

#[derive(Clone, Debug)]
pub struct PaneMeta {
    pub window: String,
    pub profile: String,
    /// Zoom halaman yang diminta UI (otomatis 100% / 80%, atau manual). Dipasang ulang tiap halaman selesai dimuat.
    pub zoom: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WinEntry {
    pub id: String,
    pub profile: String,
}

pub struct AppState {
    pub settings: Mutex<Value>,
    pub panes: Mutex<HashMap<String, PaneMeta>>,
    pub windows: Mutex<Vec<WinEntry>>,
    pub guest_id: [u8; 16],
    pub popup_seq: AtomicU32,
}

/// Profil yang dipakai sebuah webview.
#[derive(Clone, Copy, Debug)]
pub enum ProfileSel {
    /// Profil "Utama" (data WebView2 bawaan app, login lama tetap ada di sini).
    Default,
    /// InPrivate: tidak ada yang disimpan.
    Incognito,
    /// Profil bernama, atau profil tamu (id acak per sesi app).
    Id([u8; 16]),
}

pub fn parse_hex_id(s: &str) -> Option<[u8; 16]> {
    if s.len() != 32 || !s.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let mut out = [0u8; 16];
    for (i, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}

pub fn hex_id(id: &[u8; 16]) -> String {
    id.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn new_hex_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

/// Terapkan profil ke builder webview (WebviewBuilder maupun WebviewWindowBuilder).
#[macro_export]
macro_rules! apply_profile {
    ($builder:expr, $sel:expr) => {
        match $sel {
            $crate::state::ProfileSel::Default => $builder,
            $crate::state::ProfileSel::Incognito => $builder.incognito(true),
            $crate::state::ProfileSel::Id(id) => $builder.profile_identifier(id),
        }
    };
}

impl AppState {
    pub fn load(app: &AppHandle) -> Self {
        let settings = root(app)
            .ok()
            .and_then(|r| fs::read_to_string(r.join("settings.json")).ok())
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or(Value::Null);
        Self {
            settings: Mutex::new(settings),
            panes: Mutex::new(HashMap::new()),
            windows: Mutex::new(Vec::new()),
            guest_id: *uuid::Uuid::new_v4().as_bytes(),
            popup_seq: AtomicU32::new(0),
        }
    }

    pub fn resolve_profile(&self, profile: &str) -> ProfileSel {
        match profile {
            "incognito" => ProfileSel::Incognito,
            "guest" => ProfileSel::Id(self.guest_id),
            other => parse_hex_id(other).map(ProfileSel::Id).unwrap_or(ProfileSel::Default),
        }
    }

    pub fn with_settings<T>(&self, f: impl FnOnce(&Value) -> T) -> T {
        f(&self.settings.lock().unwrap())
    }

    pub fn setting_str(&self, key: &str) -> Option<String> {
        self.with_settings(|s| s.get(key).and_then(Value::as_str).map(str::to_string))
    }

    pub fn keymap_json(&self) -> String {
        self.with_settings(|s| s.get("keymap").cloned().unwrap_or(Value::Object(Default::default())))
            .to_string()
    }

    /// "allow" / "deny" / None (= tanya, pakai perilaku bawaan WebView2).
    pub fn permission(&self, host: &str, kind: &str) -> Option<String> {
        let host = host.trim_start_matches("www.");
        self.with_settings(|s| {
            s.get("permissions")?
                .get(host)?
                .get(kind)?
                .as_str()
                .map(str::to_string)
        })
    }

    pub fn password_save(&self, profile: &str) -> bool {
        if profile == "incognito" {
            return false;
        }
        self.with_settings(|s| {
            s.get("profiles")
                .and_then(Value::as_array)
                .and_then(|list| list.iter().find(|p| p.get("id").and_then(Value::as_str) == Some(profile)))
                .and_then(|p| p.get("passwordSave"))
                .and_then(Value::as_bool)
                .unwrap_or(true)
        })
    }

    pub fn popups_mode(&self) -> String {
        self.setting_str("popups").unwrap_or_else(|| "auto".into())
    }

    // ---------------- session (daftar window untuk dipulihkan) ----------------
    pub fn persist_session(&self, app: &AppHandle) {
        // Window tamu & InPrivate tidak dipulihkan, sama seperti browser pada umumnya.
        let list: Vec<WinEntry> = self
            .windows
            .lock()
            .unwrap()
            .iter()
            .filter(|w| w.profile != "incognito" && w.profile != "guest")
            .cloned()
            .collect();
        if let Ok(dir) = root(app) {
            let _ = fs::write(dir.join("session.json"), serde_json::json!({ "windows": list }).to_string());
        }
    }
}

pub fn read_session(app: &AppHandle) -> Vec<WinEntry> {
    root(app)
        .ok()
        .and_then(|r| fs::read_to_string(r.join("session.json")).ok())
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| serde_json::from_value(v.get("windows")?.clone()).ok())
        .unwrap_or_default()
}

fn guest_marker(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_local_data_dir().ok().map(|d| d.join("guest-profile.txt"))
}

/// Hapus profil tamu dari sesi sebelumnya, lalu catat profil tamu sesi ini.
pub fn rotate_guest_profile(app: &AppHandle) {
    let Some(marker) = guest_marker(app) else { return };
    let old = fs::read_to_string(&marker).ok().and_then(|s| parse_hex_id(s.trim()));
    if let Some(parent) = marker.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let state = app.state::<AppState>();
    let _ = fs::write(&marker, hex_id(&state.guest_id));
    if let Some(old) = old {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            // Tunggu sampai webview pertama siap supaya data directory-nya dikenali.
            std::thread::sleep(std::time::Duration::from_secs(5));
            let _ = crate::win::remove_profile(&app, old).await;
        });
    }
}

// ---------------- perintah pengaturan ----------------

#[tauri::command]
pub fn settings_get(state: State<'_, AppState>) -> Value {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
pub fn settings_set(app: AppHandle, state: State<'_, AppState>, settings: Value) -> Result<(), String> {
    if !settings.is_object() {
        return Err("pengaturan harus berupa objek JSON".into());
    }
    let dir = root(&app)?;
    let tmp = dir.join("settings.json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(tmp, dir.join("settings.json")).map_err(|e| e.to_string())?;
    *state.settings.lock().unwrap() = settings.clone();

    // Kabari semua window dan perbarui shortcut di semua panel AI.
    let _ = app.emit("settings-changed", settings);
    crate::panes::broadcast_keymap(&app, &state);
    crate::panes::reapply_password_setting(&app, &state);
    Ok(())
}
