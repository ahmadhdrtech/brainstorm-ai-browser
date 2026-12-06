//! Panel AI = child webview yang memuat situs AI (claude.ai, chat.deepseek.com, dll)
//! di dalam window. Posisi dan ukurannya diatur oleh shell (UI app).
//!
//! Keamanan: situs AI TIDAK diberi akses ke perintah app (IPC). Satu-satunya jalur
//! dari panel ke app adalah "sinyal" lewat window.open ke host khusus yang selalu
//! ditolak (lihat inject.js), dipakai untuk shortcut keyboard dan deteksi fokus.

use serde::{Deserialize, Serialize};
use std::sync::atomic::Ordering;
use tauri::{
    webview::{NewWindowFeatures, NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse, WebviewBuilder},
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State, Webview, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_opener::OpenerExt;

use crate::{
    apply_profile,
    state::{AppState, PaneMeta, ProfileSel},
    windows::{shell_label, window_label},
};

const SIGNAL_HOST: &str = "signal.brainstorm.invalid";
const INJECT_SCRIPT: &str = include_str!("inject.js");

#[derive(Debug, Deserialize)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Serialize)]
struct PaneSignal {
    window: String,
    pane: String,
    action: String,
}

#[derive(Clone, Serialize)]
struct PaneLoaded {
    window: String,
    pane: String,
    url: String,
}

fn label(id: &str) -> String {
    format!("pane-{id}")
}

fn valid_id(id: &str) -> Result<(), String> {
    if !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        Ok(())
    } else {
        Err(format!("id tidak valid: {id}"))
    }
}

fn parse_web_url(raw: &str) -> Result<url::Url, String> {
    let parsed: url::Url = raw.parse().map_err(|e| format!("URL tidak valid: {e}"))?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        other => Err(format!("skema URL tidak diizinkan: {other}")),
    }
}

fn get(app: &AppHandle, id: &str) -> Result<Webview, String> {
    app.get_webview(&label(id))
        .ok_or_else(|| format!("panel {id} belum dibuka"))
}

fn host_of(webview: &Webview) -> Option<String> {
    webview
        .url()
        .ok()
        .and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_string()))
}

fn permission_key(kind: &PermissionKind) -> &'static str {
    match kind {
        PermissionKind::Microphone => "microphone",
        PermissionKind::Camera => "camera",
        PermissionKind::Geolocation => "geolocation",
        PermissionKind::Notifications => "notifications",
        PermissionKind::ClipboardRead => "clipboard-read",
        PermissionKind::DisplayCapture => "display-capture",
        PermissionKind::AutomaticDownloads => "automatic-downloads",
        PermissionKind::FileSystemAccess => "file-system",
        PermissionKind::Autoplay => "autoplay",
        _ => "other",
    }
}

fn decide_permission(app: &AppHandle, webview: &Webview, kind: &PermissionKind) -> PermissionResponse {
    let Some(host) = host_of(webview) else { return PermissionResponse::Default };
    match app.state::<AppState>().permission(&host, permission_key(kind)).as_deref() {
        Some("allow") => PermissionResponse::Allow,
        Some("deny") => PermissionResponse::Deny,
        _ => PermissionResponse::Default,
    }
}

/// Popup yang kemungkinan besar adalah alur login ("Continue with Google", dll).
fn looks_like_auth(url: &url::Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    let path = url.path().to_ascii_lowercase();
    ["accounts.", "auth.", "login.", "signin.", "sso.", "appleid."]
        .iter()
        .any(|p| host.starts_with(p))
        || host.contains("oauth")
        || ["/oauth", "/login", "/signin", "/sign-in", "/authorize", "/auth/"]
            .iter()
            .any(|p| path.contains(p))
}

/// Buka popup (misalnya login Google) sebagai jendela kecil di dalam app, dengan profil yang sama.
fn open_popup(app: &AppHandle, sel: ProfileSel, features: NewWindowFeatures) -> NewWindowResponse<tauri::Wry> {
    let state = app.state::<AppState>();
    let n = state.popup_seq.fetch_add(1, Ordering::Relaxed);
    let has_size = features.size().is_some();
    let mut builder = WebviewWindowBuilder::new(
        app,
        format!("popup-{n}"),
        WebviewUrl::External("about:blank".parse().unwrap()),
    )
    .title("Login")
    .window_features(features)
    .on_document_title_changed(|window, title| {
        let _ = window.set_title(&title);
    });
    if !has_size {
        builder = builder.inner_size(520.0, 720.0).center();
    }
    builder = apply_profile!(builder, sel);
    match builder.build() {
        Ok(window) => NewWindowResponse::Create { window },
        Err(_) => NewWindowResponse::Deny,
    }
}

/// Buka panel web baru, atau tampilkan lagi kalau sudah ada.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn pane_open(
    app: AppHandle,
    state: State<'_, AppState>,
    window: String,
    id: String,
    url: String,
    profile: String,
    zoom: f64,
    bounds: Bounds,
) -> Result<(), String> {
    valid_id(&id)?;
    valid_id(&window)?;
    if let Ok(existing) = get(&app, &id) {
        apply_bounds(&existing, &bounds)?;
        existing.show().map_err(|e| e.to_string())?;
        return Ok(());
    }

    let target = parse_web_url(&url)?;
    let win = app
        .get_window(&window_label(&window))
        .ok_or("window tidak ditemukan")?;

    let sel = state.resolve_profile(&profile);
    let script = INJECT_SCRIPT
        .replace("__PANE_ID__", &id)
        .replace("__SIGNAL_HOST__", SIGNAL_HOST)
        .replace("__KEYMAP__", &state.keymap_json());

    let (app_popup, id_popup, win_popup) = (app.clone(), id.clone(), window.clone());
    let (app_load, id_load, win_load) = (app.clone(), id.clone(), window.clone());
    let app_perm = app.clone();

    let builder = WebviewBuilder::new(label(&id), WebviewUrl::External(target))
        .initialization_script(script)
        // Zoom diatur app (Ctrl+= / Ctrl+-) dan diingat per situs.
        .zoom_hotkeys_enabled(false)
        .on_new_window(move |requested, features| {
            if requested.host_str() == Some(SIGNAL_HOST) {
                // Sinyal dari inject.js (shortcut / fokus / mode navigasi). Jangan pernah buka window.
                let action = requested.path().trim_start_matches('/').to_string();
                let _ = app_popup.emit_to(
                    shell_label(&win_popup),
                    "pane-signal",
                    PaneSignal { window: win_popup.clone(), pane: id_popup.clone(), action },
                );
                return NewWindowResponse::Deny;
            }
            if !matches!(requested.scheme(), "http" | "https" | "about") {
                return NewWindowResponse::Deny;
            }
            let mode = app_popup.state::<AppState>().popups_mode();
            let in_app = match mode.as_str() {
                "app" => true,
                "browser" => false,
                _ => features.size().is_some() || looks_like_auth(&requested),
            };
            if in_app {
                open_popup(&app_popup, sel, features)
            } else {
                let _ = app_popup.opener().open_url(requested.as_str(), None::<&str>);
                NewWindowResponse::Deny
            }
        })
        .on_permission_request(move |webview, kind| decide_permission(&app_perm, &webview, &kind))
        .on_page_load(move |webview, payload| {
            if payload.event() == PageLoadEvent::Finished {
                let zoom = app_load
                    .state::<AppState>()
                    .panes
                    .lock()
                    .unwrap()
                    .get(&id_load)
                    .map(|m| m.zoom);
                if let Some(zoom) = zoom {
                    let _ = webview.set_zoom(zoom);
                }
            }
            let _ = app_load.emit_to(
                shell_label(&win_load),
                "pane-loaded",
                PaneLoaded { window: win_load.clone(), pane: id_load.clone(), url: payload.url().to_string() },
            );
        });
    let builder = apply_profile!(builder, sel);

    let webview = win
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0)),
        )
        .map_err(|e| e.to_string())?;

    let zoom = zoom.clamp(0.25, 5.0);
    let _ = webview.set_zoom(zoom);
    crate::win::set_password_autosave(&webview, state.password_save(&profile));
    state
        .panes
        .lock()
        .unwrap()
        .insert(id, PaneMeta { window, profile, zoom });
    Ok(())
}

fn apply_bounds(webview: &Webview, b: &Bounds) -> Result<(), String> {
    webview
        .set_position(LogicalPosition::new(b.x, b.y))
        .map_err(|e| e.to_string())?;
    webview
        .set_size(LogicalSize::new(b.width.max(1.0), b.height.max(1.0)))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pane_set_bounds(app: AppHandle, id: String, bounds: Bounds) -> Result<(), String> {
    apply_bounds(&get(&app, &id)?, &bounds)
}

#[tauri::command]
pub async fn pane_set_visible(app: AppHandle, id: String, visible: bool) -> Result<(), String> {
    let webview = get(&app, &id)?;
    if visible {
        webview.show().map_err(|e| e.to_string())
    } else {
        webview.hide().map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub async fn pane_close(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.panes.lock().unwrap().remove(&id);
    match get(&app, &id) {
        Ok(webview) => webview.close().map_err(|e| e.to_string()),
        Err(_) => Ok(()),
    }
}

#[tauri::command]
pub async fn pane_navigate(app: AppHandle, id: String, url: String) -> Result<(), String> {
    let target = parse_web_url(&url)?;
    get(&app, &id)?.navigate(target).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pane_reload(app: AppHandle, id: String) -> Result<(), String> {
    get(&app, &id)?.eval("location.reload()").map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pane_back(app: AppHandle, id: String) -> Result<(), String> {
    get(&app, &id)?.eval("history.back()").map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pane_forward(app: AppHandle, id: String) -> Result<(), String> {
    get(&app, &id)?.eval("history.forward()").map_err(|e| e.to_string())
}

/// Pindahkan fokus keyboard ke panel tertentu. id = None → kembali ke shell window itu.
#[tauri::command]
pub async fn pane_focus(app: AppHandle, window: String, id: Option<String>) -> Result<(), String> {
    let webview = match id {
        Some(id) => get(&app, &id)?,
        None => app
            .get_webview(&shell_label(&window))
            .ok_or("shell tidak ditemukan")?,
    };
    webview.set_focus().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pane_set_zoom(app: AppHandle, state: State<'_, AppState>, id: String, zoom: f64) -> Result<(), String> {
    let zoom = zoom.clamp(0.25, 5.0);
    if let Some(meta) = state.panes.lock().unwrap().get_mut(&id) {
        meta.zoom = zoom;
    }
    get(&app, &id)?.set_zoom(zoom).map_err(|e| e.to_string())
}

/// Nyalakan/matikan mode navigasi di semua panel AI milik satu window.
#[tauri::command]
pub async fn panes_set_nav(app: AppHandle, state: State<'_, AppState>, window: String, on: bool) -> Result<(), String> {
    let ids: Vec<String> = state
        .panes
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, m)| m.window == window)
        .map(|(id, _)| id.clone())
        .collect();
    let script = format!("window.__bab && window.__bab.setNav({on})");
    for id in ids {
        if let Ok(w) = get(&app, &id) {
            let _ = w.eval(&script);
        }
    }
    Ok(())
}

/// Keluar dari mode navigasi dan kembalikan kursor ke kolom ketik di panel itu.
#[tauri::command]
pub async fn pane_focus_input(app: AppHandle, id: String) -> Result<(), String> {
    let w = get(&app, &id)?;
    w.set_focus().map_err(|e| e.to_string())?;
    w.eval("window.__bab && window.__bab.focusInput()").map_err(|e| e.to_string())
}

pub fn broadcast_keymap(app: &AppHandle, state: &AppState) {
    let script = format!("window.__bab && window.__bab.setKeymap({})", state.keymap_json());
    let ids: Vec<String> = state.panes.lock().unwrap().keys().cloned().collect();
    for id in ids {
        if let Ok(w) = get(app, &id) {
            let _ = w.eval(&script);
        }
    }
}

pub fn reapply_password_setting(app: &AppHandle, state: &AppState) {
    let panes: Vec<(String, String)> = state
        .panes
        .lock()
        .unwrap()
        .iter()
        .map(|(id, m)| (id.clone(), m.profile.clone()))
        .collect();
    for (id, profile) in panes {
        if let Ok(w) = get(app, &id) {
            crate::win::set_password_autosave(&w, state.password_save(&profile));
        }
    }
}

// ---------------- data situs & profil ----------------

fn webview_for_profile(app: &AppHandle, state: &AppState, profile: &str) -> Option<Webview> {
    let ids: Vec<String> = state
        .panes
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, m)| m.profile == profile)
        .map(|(id, _)| id.clone())
        .collect();
    ids.iter().find_map(|id| get(app, id).ok())
}

/// Hapus cookie sebuah situs di satu profil (efeknya: logout dari situs itu).
#[tauri::command]
pub async fn site_clear_cookies(
    app: AppHandle,
    state: State<'_, AppState>,
    host: String,
    profile: String,
) -> Result<usize, String> {
    let webview = webview_for_profile(&app, &state, &profile)
        .ok_or("Buka dulu minimal satu panel AI yang memakai profil ini, lalu coba lagi.")?;
    let host = host.trim().trim_start_matches("https://").trim_start_matches("http://").trim_end_matches('/');
    let mut count = 0;
    for prefix in ["", "www."] {
        let url = url::Url::parse(&format!("https://{prefix}{host}/")).map_err(|e| e.to_string())?;
        for cookie in webview.cookies_for_url(url).map_err(|e| e.to_string())? {
            if webview.delete_cookie(cookie).is_ok() {
                count += 1;
            }
        }
    }
    Ok(count)
}

/// Hapus semua data (cookie, cache, password tersimpan, izin) sebuah profil.
#[tauri::command]
pub async fn profile_clear_data(app: AppHandle, state: State<'_, AppState>, profile: String) -> Result<(), String> {
    if let Some(webview) = webview_for_profile(&app, &state, &profile) {
        return webview.clear_all_browsing_data().map_err(|e| e.to_string());
    }
    match state.resolve_profile(&profile) {
        ProfileSel::Id(id) => crate::win::remove_profile(&app, id).await,
        _ => Err("Buka dulu minimal satu panel AI yang memakai profil ini, lalu coba lagi.".into()),
    }
}

/// Hapus profil beserta datanya. Semua panel yang memakainya harus sudah ditutup.
#[tauri::command]
pub async fn profile_remove(app: AppHandle, state: State<'_, AppState>, profile: String) -> Result<(), String> {
    if webview_for_profile(&app, &state, &profile).is_some() {
        return Err("Profil ini masih dipakai panel yang terbuka. Tutup atau ganti profil panel itu dulu.".into());
    }
    match state.resolve_profile(&profile) {
        ProfileSel::Id(id) if profile != "guest" => crate::win::remove_profile(&app, id).await,
        _ => Err("Profil bawaan tidak bisa dihapus.".into()),
    }
}
