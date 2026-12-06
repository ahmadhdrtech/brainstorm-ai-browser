mod ai;
mod drive;
mod panes;
mod secrets;
mod state;
mod storage;
mod win;
mod windows;

use tauri::{Manager, WindowEvent};

use state::{new_hex_id, read_session, AppState};

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let handle = app.handle().clone();
            app.manage(AppState::load(&handle));
            app.manage(ai::AiState::new());
            app.manage(drive::DriveState::new());

            // Updater hanya aktif kalau build ini punya kunci publik (build resmi dari GitHub Actions).
            let has_updater = app
                .config()
                .plugins
                .0
                .get("updater")
                .and_then(|u| u.get("pubkey"))
                .and_then(|k| k.as_str())
                .is_some_and(|k| !k.trim().is_empty());
            if has_updater {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            state::rotate_guest_profile(&handle);

            // Saat dibuka: pulihkan window terakhir, atau mulai bersih (sesuai Pengaturan).
            let st = handle.state::<AppState>();
            let restore = st.setting_str("startup").as_deref() != Some("clean");
            let default_profile = st.setting_str("defaultProfile").unwrap_or_else(|| "default".into());
            let previous = read_session(&handle);

            if restore && !previous.is_empty() {
                for w in previous {
                    windows::create_window(&handle, &w.id, &w.profile)?;
                }
            } else {
                let id = new_hex_id()[..12].to_string();
                if restore {
                    storage::migrate_legacy_workspace(&handle, &id);
                }
                windows::create_window(&handle, &id, &default_profile)?;
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { .. } => windows::on_window_closing(window.app_handle(), window.label()),
            WindowEvent::Destroyed => windows::on_window_destroyed(window.app_handle(), window.label()),
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            panes::pane_open,
            panes::pane_set_bounds,
            panes::pane_set_visible,
            panes::pane_close,
            panes::pane_navigate,
            panes::pane_reload,
            panes::pane_back,
            panes::pane_forward,
            panes::pane_focus,
            panes::pane_set_zoom,
            panes::panes_set_nav,
            panes::pane_focus_input,
            panes::site_clear_cookies,
            panes::profile_clear_data,
            panes::profile_remove,
            windows::window_info,
            windows::window_new,
            windows::window_set_profile,
            state::settings_get,
            state::settings_set,
            storage::data_dir,
            storage::workspace_load,
            storage::workspace_save,
            storage::doc_list,
            storage::doc_read,
            storage::doc_write,
            storage::doc_trash,
            storage::open_data_dir,
            storage::file_write_json,
            storage::file_read_json,
            storage::file_write_text,
            storage::file_write_base64,
            storage::open_print_html,
            secrets::api_key_set,
            secrets::api_key_clear,
            secrets::api_key_status,
            ai::api_chat_start,
            ai::api_chat_cancel,
            ai::api_models,
            drive::drive_status,
            drive::drive_connect,
            drive::drive_cancel_connect,
            drive::drive_disconnect,
            drive::drive_sync,
            storage::open_licenses,
        ])
        .run(tauri::generate_context!())
        .expect("gagal menjalankan aplikasi");
}
