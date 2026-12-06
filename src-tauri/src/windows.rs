//! Banyak window. Tiap window punya id, profil default, dan workspace (layout) sendiri.
//! Label: window "w-<id>", UI-nya "shell-<id>", panel AI "pane-<id panel>", popup login "popup-<n>".

use serde::Serialize;
use tauri::{
    webview::WebviewBuilder, window::WindowBuilder, AppHandle, LogicalPosition, LogicalSize, Manager, State,
    Webview, WebviewUrl,
};

use crate::state::{new_hex_id, AppState, WinEntry};

pub fn window_label(id: &str) -> String {
    format!("w-{id}")
}

pub fn shell_label(id: &str) -> String {
    format!("shell-{id}")
}

pub fn main_window_count(app: &AppHandle) -> usize {
    other_main_windows(app, "")
}

/// Jumlah window utama selain `except`.
fn other_main_windows(app: &AppHandle, except: &str) -> usize {
    app.windows()
        .keys()
        .filter(|l| l.starts_with("w-") && l.as_str() != except)
        .count()
}

pub fn create_window(app: &AppHandle, id: &str, profile: &str) -> tauri::Result<()> {
    let first = main_window_count(app) == 0;
    let mut builder = WindowBuilder::new(app, window_label(id))
        .title(window_title(app, profile))
        .inner_size(1440.0, 900.0)
        .min_inner_size(720.0, 480.0)
        .decorations(false);
    if first {
        builder = builder.center();
    }
    let window = builder.build()?;

    {
        let state = app.state::<AppState>();
        let mut list = state.windows.lock().unwrap();
        if !list.iter().any(|w| w.id == id) {
            list.push(WinEntry { id: id.to_string(), profile: profile.to_string() });
        }
    }
    app.state::<AppState>().persist_session(app);

    let size = window.inner_size()?.to_logical::<f64>(window.scale_factor()?);
    window.add_child(
        WebviewBuilder::new(shell_label(id), WebviewUrl::App("index.html".into())).auto_resize(),
        LogicalPosition::new(0.0, 0.0),
        LogicalSize::new(size.width, size.height),
    )?;
    Ok(())
}

fn window_title(app: &AppHandle, profile: &str) -> String {
    let name = match profile {
        "default" => return "Brainstorm AI".into(),
        "incognito" => "InPrivate".to_string(),
        "guest" => "Tamu".to_string(),
        id => app
            .state::<AppState>()
            .settings
            .lock()
            .unwrap()
            .get("profiles")
            .and_then(|p| p.as_array())
            .and_then(|list| list.iter().find(|p| p.get("id").and_then(|v| v.as_str()) == Some(id)))
            .and_then(|p| p.get("name").and_then(|v| v.as_str()))
            .unwrap_or("Profil")
            .to_string(),
    };
    format!("Brainstorm AI — {name}")
}

/// Id window milik webview shell yang memanggil.
fn caller_window_id(webview: &Webview) -> Result<String, String> {
    webview
        .label()
        .strip_prefix("shell-")
        .map(str::to_string)
        .ok_or_else(|| "perintah ini hanya untuk UI app".into())
}

#[derive(Serialize)]
pub struct WindowInfo {
    id: String,
    profile: String,
}

#[tauri::command]
pub fn window_info(webview: Webview, state: State<'_, AppState>) -> Result<WindowInfo, String> {
    let id = caller_window_id(&webview)?;
    let profile = state
        .windows
        .lock()
        .unwrap()
        .iter()
        .find(|w| w.id == id)
        .map(|w| w.profile.clone())
        .unwrap_or_else(|| "default".into());
    Ok(WindowInfo { id, profile })
}

#[tauri::command]
pub async fn window_new(
    app: AppHandle,
    state: State<'_, AppState>,
    profile: Option<String>,
    workspace: Option<String>,
) -> Result<String, String> {
    let profile = profile
        .or_else(|| state.setting_str("defaultProfile"))
        .unwrap_or_else(|| "default".into());
    let id = new_hex_id()[..12].to_string();
    if let Some(json) = workspace {
        crate::storage::write_window_workspace(&app, &id, &json)?;
    }
    create_window(&app, &id, &profile).map_err(|e| e.to_string())?;
    Ok(id)
}

#[tauri::command]
pub fn window_set_profile(
    app: AppHandle,
    webview: Webview,
    state: State<'_, AppState>,
    profile: String,
) -> Result<(), String> {
    let id = caller_window_id(&webview)?;
    if let Some(entry) = state.windows.lock().unwrap().iter_mut().find(|w| w.id == id) {
        entry.profile = profile.clone();
    }
    state.persist_session(&app);
    if let Some(w) = app.get_window(&window_label(&id)) {
        let _ = w.set_title(&window_title(&app, &profile));
    }
    Ok(())
}

/// Dipanggil saat window ditutup.
pub fn on_window_closing(app: &AppHandle, label: &str) {
    let Some(id) = label.strip_prefix("w-") else { return };
    let state = app.state::<AppState>();
    // Window terakhir tetap dicatat di sesi supaya bisa dipulihkan saat app dibuka lagi.
    if other_main_windows(app, label) > 0 {
        state.windows.lock().unwrap().retain(|w| w.id != id);
        state.persist_session(app);
    }
}

pub fn on_window_destroyed(app: &AppHandle, label: &str) {
    let Some(id) = label.strip_prefix("w-") else { return };
    let state = app.state::<AppState>();
    state.panes.lock().unwrap().retain(|_, meta| meta.window != id);
    if other_main_windows(app, label) == 0 {
        app.exit(0);
    }
}
