//! Kode khusus Windows (WebView2).

use tauri::Webview;

/// Nyalakan/matikan tawaran "Simpan password?" bawaan WebView2 untuk profil webview ini.
/// Pengaturan ini berlaku untuk semua webview yang memakai profil yang sama.
#[cfg(windows)]
pub fn set_password_autosave(webview: &Webview, enabled: bool) {
    let _ = webview.with_webview(move |platform| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings4;
        use windows_core::Interface;

        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let Ok(settings) = core.Settings() else { return };
        if let Ok(settings4) = settings.cast::<ICoreWebView2Settings4>() {
            let _ = settings4.SetIsPasswordAutosaveEnabled(enabled);
            let _ = settings4.SetIsGeneralAutofillEnabled(enabled);
        }
    });
}

#[cfg(not(windows))]
pub fn set_password_autosave(_webview: &Webview, _enabled: bool) {}

/// Hapus profil WebView2 beserta datanya (hanya Windows/macOS).
#[cfg(any(windows, target_vendor = "apple"))]
pub async fn remove_profile(app: &tauri::AppHandle, id: [u8; 16]) -> Result<(), String> {
    app.remove_profile(id).await.map_err(|e| e.to_string())
}

#[cfg(not(any(windows, target_vendor = "apple")))]
pub async fn remove_profile(_app: &tauri::AppHandle, _id: [u8; 16]) -> Result<(), String> {
    Err("Menghapus profil hanya didukung di Windows/macOS.".into())
}
