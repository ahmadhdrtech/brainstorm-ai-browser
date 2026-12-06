//! Sinkron Google Drive.
//!
//! - Login: OAuth 2.0 untuk aplikasi desktop (browser default + redirect ke 127.0.0.1 + PKCE),
//!   sesuai panduan Google. Login tidak dilakukan di dalam webview app.
//! - Izin: `drive.file`, jadi app hanya bisa melihat file yang dibuatnya sendiri.
//! - Data: folder "Brainstorm AI" di Drive, berisi subfolder untuk setiap koleksi
//!   (notes, relay, analysis, compare, reports, maps, chats, workspaces).
//! - Refresh token disimpan di Windows Credential Manager (lihat secrets.rs).
//! - Sinkron dua arah berbasis manifest (md5 tiap file saat sinkron terakhir):
//!   berubah di satu sisi → disalin ke sisi lain; berubah di dua sisi → versi Drive
//!   disimpan sebagai file "(konflik …)"; dihapus di satu sisi → dipindah ke trash di sisi lain.

use base64::Engine;
use md5::{Digest as _, Md5};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::Notify,
};

use crate::{secrets, state::AppState, storage};

const SCOPE: &str = "https://www.googleapis.com/auth/drive.file openid email";
const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
const API: &str = "https://www.googleapis.com/drive/v3";
const UPLOAD: &str = "https://www.googleapis.com/upload/drive/v3";
const FOLDER_MIME: &str = "application/vnd.google-apps.folder";
const ROOT_NAME: &str = "Brainstorm AI";
const REFRESH_KEY: &str = "drive:refresh";
const ACCOUNT_KEY: &str = "drive:account";
const MAX_FILE: u64 = 20 * 1024 * 1024;
/// Koleksi yang disinkronkan. Layout jendela (windows/) dan pengaturan sengaja tidak ikut.
const SYNCED: &[&str] = &["notes", "relay", "analysis", "compare", "reports", "maps", "chats", "workspaces"];

pub struct DriveState {
    client: reqwest::Client,
    token: Mutex<Option<(String, Instant)>>,
    syncing: AtomicBool,
    connecting: Mutex<Option<Arc<Notify>>>,
}

impl DriveState {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .user_agent(concat!("Brainstorm-AI/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(120))
            .build()
            .unwrap_or_default();
        Self { client, token: Mutex::new(None), syncing: AtomicBool::new(false), connecting: Mutex::new(None) }
    }
}

// ------------------------------------------------------------------ client OAuth

struct OAuthClient {
    id: String,
    secret: String,
}

/// Client OAuth: milik pengguna (Pengaturan) kalau diisi, kalau tidak pakai bawaan build.
/// Bawaan build diisi saat kompilasi lewat variabel lingkungan BRAINSTORM_GOOGLE_CLIENT_ID/SECRET.
/// Untuk aplikasi desktop, Google memperlakukan client secret sebagai tidak rahasia; PKCE tetap dipakai.
fn oauth_client(app: &AppHandle) -> Option<OAuthClient> {
    let st = app.state::<AppState>();
    let (id, secret) = st.with_settings(|s| {
        (
            s["drive"]["clientId"].as_str().unwrap_or("").trim().to_string(),
            s["drive"]["clientSecret"].as_str().unwrap_or("").trim().to_string(),
        )
    });
    if !id.is_empty() {
        return Some(OAuthClient { id, secret });
    }
    builtin_client()
}

fn builtin_client() -> Option<OAuthClient> {
    let id = option_env!("BRAINSTORM_GOOGLE_CLIENT_ID").unwrap_or("").trim();
    if id.is_empty() {
        return None;
    }
    Some(OAuthClient { id: id.into(), secret: option_env!("BRAINSTORM_GOOGLE_CLIENT_SECRET").unwrap_or("").trim().into() })
}

fn form(pairs: &[(&str, &str)]) -> String {
    let mut s = url::form_urlencoded::Serializer::new(String::new());
    for (k, v) in pairs {
        if !v.is_empty() {
            s.append_pair(k, v);
        }
    }
    s.finish()
}

fn b64url(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

/// PKCE: code_verifier acak (64 karakter hex) dan code_challenge = base64url(sha256(verifier)).
pub fn pkce_pair() -> (String, String) {
    let verifier = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
    let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

/// Ambil email dari id_token (JWT) tanpa memverifikasi tanda tangan: hanya untuk ditampilkan.
pub fn email_from_id_token(id_token: &str) -> String {
    id_token
        .split('.')
        .nth(1)
        .and_then(|p| base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(p.trim_end_matches('=')).ok())
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|v| v["email"].as_str().map(str::to_string))
        .unwrap_or_default()
}

/// Ambil `code` dan `state` dari baris pertama request HTTP redirect, misalnya
/// "GET /?state=abc&code=xyz&scope=... HTTP/1.1".
pub fn parse_redirect(request: &str) -> Option<HashMap<String, String>> {
    let target = request.lines().next()?.split_whitespace().nth(1)?;
    let url = url::Url::parse(&format!("http://127.0.0.1{target}")).ok()?;
    if url.path() != "/" {
        return None;
    }
    Some(url.query_pairs().into_owned().collect())
}

fn page(title: &str, body: &str) -> String {
    let html = format!(
        "<!doctype html><html lang=\"id\"><meta charset=\"utf-8\"><title>{title}</title>\
         <body style=\"font-family:Segoe UI,system-ui,sans-serif;background:#0d0e10;color:#e4e5e8;display:grid;place-items:center;height:100vh;margin:0\">\
         <div style=\"max-width:460px;text-align:center;line-height:1.6\"><h2>{title}</h2><p>{body}</p></div></body></html>"
    );
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}",
        html.len()
    )
}

async fn token_request(client: &reqwest::Client, body: String) -> Result<Value, String> {
    let resp = client
        .post(TOKEN_URL)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .await
        .map_err(|e| format!("Tidak bisa terhubung ke Google: {e}"))?;
    let status = resp.status();
    let v: Value = resp.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        let err = v["error"].as_str().unwrap_or("");
        if err == "invalid_grant" {
            return Err("invalid_grant".into());
        }
        let desc = v["error_description"].as_str().unwrap_or(err);
        return Err(format!("Google menolak permintaan login (HTTP {status}): {desc}"));
    }
    Ok(v)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveStatus {
    connected: bool,
    account: String,
    has_client: bool,
    builtin_client: bool,
    syncing: bool,
}

#[tauri::command]
pub fn drive_status(app: AppHandle, state: State<'_, DriveState>) -> DriveStatus {
    DriveStatus {
        connected: secrets::get(REFRESH_KEY).is_some(),
        account: secrets::get(ACCOUNT_KEY).unwrap_or_default(),
        has_client: oauth_client(&app).is_some(),
        builtin_client: builtin_client().is_some(),
        syncing: state.syncing.load(Ordering::SeqCst),
    }
}

/// Login Google di browser default, tunggu redirect ke 127.0.0.1, tukar kode dengan token.
#[tauri::command]
pub async fn drive_connect(app: AppHandle, state: State<'_, DriveState>) -> Result<String, String> {
    let client_cfg = oauth_client(&app).ok_or("Belum ada client OAuth. Isi Client ID di Pengaturan → Sinkron Drive.")?;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://127.0.0.1:{port}");
    let (verifier, challenge) = pkce_pair();
    let csrf = uuid::Uuid::new_v4().simple().to_string();

    let mut auth = url::Url::parse(AUTH_URL).unwrap();
    auth.query_pairs_mut()
        .append_pair("client_id", &client_cfg.id)
        .append_pair("redirect_uri", &redirect)
        .append_pair("response_type", "code")
        .append_pair("scope", SCOPE)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent")
        .append_pair("state", &csrf);
    app.opener().open_url(auth.as_str(), None::<&str>).map_err(|e| e.to_string())?;

    let cancel = Arc::new(Notify::new());
    if let Some(old) = state.connecting.lock().unwrap().replace(cancel.clone()) {
        old.notify_one();
    }

    // Tunggu redirect (maksimal 5 menit). Request lain (misalnya /favicon.ico) diabaikan.
    let wait = async {
        loop {
            let (mut sock, _) = listener.accept().await.map_err(|e| e.to_string())?;
            let mut buf = vec![0u8; 8192];
            let n = sock.read(&mut buf).await.unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let Some(q) = parse_redirect(&req) else {
                let _ = sock.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                continue;
            };
            if q.get("state").map(String::as_str) != Some(csrf.as_str()) {
                let _ = sock.write_all(page("Login tidak valid", "Permintaan tidak cocok. Coba hubungkan lagi dari Brainstorm AI.").as_bytes()).await;
                return Err("Respons login tidak cocok (state). Coba lagi.".to_string());
            }
            if let Some(err) = q.get("error") {
                let _ = sock.write_all(page("Login dibatalkan", "Kamu bisa menutup tab ini dan kembali ke Brainstorm AI.").as_bytes()).await;
                return Err(if err == "access_denied" { "Login dibatalkan.".into() } else { format!("Login gagal: {err}") });
            }
            let code = q.get("code").cloned().ok_or("Kode login tidak ada")?;
            let _ = sock
                .write_all(page("Berhasil terhubung", "Google Drive sudah terhubung ke Brainstorm AI. Kamu bisa menutup tab ini dan kembali ke app.").as_bytes())
                .await;
            return Ok::<String, String>(code);
        }
    };
    let code = tokio::select! {
        r = tokio::time::timeout(Duration::from_secs(300), wait) => r.map_err(|_| "Waktu login habis (5 menit). Coba lagi.".to_string())??,
        _ = cancel.notified() => return Err("Login dibatalkan.".into()),
    };
    state.connecting.lock().unwrap().take();

    let body = form(&[
        ("client_id", &client_cfg.id),
        ("client_secret", &client_cfg.secret),
        ("code", &code),
        ("code_verifier", &verifier),
        ("grant_type", "authorization_code"),
        ("redirect_uri", &redirect),
    ]);
    let v = token_request(&state.client, body).await.map_err(|e| if e == "invalid_grant" { "Kode login kedaluwarsa. Coba lagi.".into() } else { e })?;
    let refresh = v["refresh_token"].as_str().ok_or("Google tidak memberi refresh token. Putuskan akses app di akun Google lalu coba lagi.")?;
    let access = v["access_token"].as_str().unwrap_or_default().to_string();
    let expires = v["expires_in"].as_u64().unwrap_or(3000);
    let email = email_from_id_token(v["id_token"].as_str().unwrap_or(""));
    secrets::set(REFRESH_KEY, refresh)?;
    secrets::set(ACCOUNT_KEY, if email.is_empty() { "akun Google" } else { &email })?;
    *state.token.lock().unwrap() = Some((access, Instant::now() + Duration::from_secs(expires.saturating_sub(60))));
    // Akun baru: mulai dari manifest kosong supaya tidak ada file yang dianggap "dihapus".
    let _ = fs::remove_file(manifest_path(&app)?);
    Ok(email)
}

#[tauri::command]
pub fn drive_cancel_connect(state: State<'_, DriveState>) {
    if let Some(n) = state.connecting.lock().unwrap().take() {
        n.notify_one();
    }
}

#[tauri::command]
pub async fn drive_disconnect(app: AppHandle, state: State<'_, DriveState>) -> Result<(), String> {
    if let Some(refresh) = secrets::get(REFRESH_KEY) {
        let _ = state
            .client
            .post(REVOKE_URL)
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(form(&[("token", &refresh)]))
            .send()
            .await;
    }
    secrets::delete(REFRESH_KEY);
    secrets::delete(ACCOUNT_KEY);
    *state.token.lock().unwrap() = None;
    let _ = fs::remove_file(manifest_path(&app)?);
    Ok(())
}

async fn access_token(app: &AppHandle, state: &DriveState) -> Result<String, String> {
    if let Some((t, exp)) = state.token.lock().unwrap().clone() {
        if Instant::now() < exp {
            return Ok(t);
        }
    }
    let refresh = secrets::get(REFRESH_KEY).ok_or("Google Drive belum terhubung")?;
    let client_cfg = oauth_client(app).ok_or("Belum ada client OAuth")?;
    let body = form(&[
        ("client_id", &client_cfg.id),
        ("client_secret", &client_cfg.secret),
        ("refresh_token", &refresh),
        ("grant_type", "refresh_token"),
    ]);
    match token_request(&state.client, body).await {
        Ok(v) => {
            let t = v["access_token"].as_str().ok_or("Token akses tidak ada")?.to_string();
            let exp = v["expires_in"].as_u64().unwrap_or(3000);
            *state.token.lock().unwrap() = Some((t.clone(), Instant::now() + Duration::from_secs(exp.saturating_sub(60))));
            Ok(t)
        }
        Err(e) if e == "invalid_grant" => {
            secrets::delete(REFRESH_KEY);
            Err("Login Google Drive kedaluwarsa atau dicabut. Hubungkan ulang di Pengaturan → Sinkron Drive.".into())
        }
        Err(e) => Err(e),
    }
}

// ------------------------------------------------------------------ keputusan sinkron

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Action {
    Nothing,
    Upload,
    Download,
    /// Berubah di dua sisi: simpan versi Drive sebagai salinan konflik, lalu unggah versi lokal.
    Conflict,
    /// Dihapus di Drive, lokal tidak berubah: pindahkan file lokal ke trash.
    TrashLocal,
    /// Dihapus di komputer ini, Drive tidak berubah: pindahkan file Drive ke trash.
    TrashRemote,
    /// Tidak ada di mana pun: hapus dari manifest.
    Forget,
}

/// `local`/`remote`: md5 isi file sekarang (None = tidak ada). `base`: md5 saat sinkron terakhir.
pub fn decide(local: Option<&str>, remote: Option<&str>, base: Option<&str>) -> Action {
    match (local, remote) {
        (Some(l), Some(r)) if l == r => Action::Nothing,
        (Some(l), Some(_)) if Some(l) == base => Action::Download,
        (Some(_), Some(r)) if Some(r) == base => Action::Upload,
        (Some(_), Some(_)) => Action::Conflict,
        (Some(l), None) if Some(l) == base => Action::TrashLocal,
        (Some(_), None) => Action::Upload,
        (None, Some(r)) if Some(r) == base => Action::TrashRemote,
        (None, Some(_)) => Action::Download,
        (None, None) => Action::Forget,
    }
}

pub fn md5_hex(bytes: &[u8]) -> String {
    Md5::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// Nama salinan konflik: "catatan.md" → "catatan (konflik 20261206-1530).md".
pub fn conflict_name(name: &str, stamp: &str) -> String {
    let (stem, ext) = name.rsplit_once('.').unwrap_or((name, ""));
    let stem: String = stem.chars().take(80).collect();
    format!("{stem} (konflik {stamp}).{ext}")
}

// ------------------------------------------------------------------ manifest

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    root_id: Option<String>,
    folders: BTreeMap<String, String>,
    /// "koleksi/nama" → md5 saat sinkron terakhir
    files: BTreeMap<String, String>,
}

fn manifest_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("drive-sync.json"))
}

fn load_manifest(app: &AppHandle) -> Manifest {
    manifest_path(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_manifest(app: &AppHandle, m: &Manifest) -> Result<(), String> {
    let p = manifest_path(app)?;
    let tmp = p.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(m).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(tmp, p).map_err(|e| e.to_string())
}

// ------------------------------------------------------------------ Drive API

struct Drive<'a> {
    client: &'a reqwest::Client,
    token: String,
}

#[derive(Clone)]
struct RemoteFile {
    id: String,
    md5: String,
}

impl Drive<'_> {
    async fn check(resp: reqwest::Response) -> Result<reqwest::Response, String> {
        let status = resp.status();
        if status.is_success() {
            return Ok(resp);
        }
        let body = resp.text().await.unwrap_or_default();
        let v: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
        let msg = v["error"]["message"].as_str().unwrap_or(&body).chars().take(200).collect::<String>();
        Err(match status.as_u16() {
            401 => "Akses Google Drive ditolak. Hubungkan ulang di Pengaturan → Sinkron Drive.".into(),
            403 if msg.contains("has not been used") || msg.contains("disabled") => {
                format!("Google Drive API belum diaktifkan di project Google Cloud client ini: {msg}")
            }
            403 | 429 => format!("Google Drive membatasi permintaan (HTTP {status}). Coba lagi beberapa menit lagi."),
            _ => format!("Google Drive error (HTTP {status}): {msg}"),
        })
    }

    async fn list(&self, q: &str) -> Result<Vec<(String, RemoteFile)>, String> {
        let mut out = Vec::new();
        let mut page: Option<String> = None;
        loop {
            let mut rb = self
                .client
                .get(format!("{API}/files"))
                .bearer_auth(&self.token)
                .query(&[("q", q), ("fields", "nextPageToken,files(id,name,md5Checksum)"), ("pageSize", "1000"), ("spaces", "drive")]);
            if let Some(p) = &page {
                rb = rb.query(&[("pageToken", p)]);
            }
            let v: Value = Self::check(rb.send().await.map_err(|e| e.to_string())?).await?.json().await.map_err(|e| e.to_string())?;
            for f in v["files"].as_array().into_iter().flatten() {
                if let (Some(id), Some(name)) = (f["id"].as_str(), f["name"].as_str()) {
                    out.push((name.to_string(), RemoteFile { id: id.into(), md5: f["md5Checksum"].as_str().unwrap_or("").into() }));
                }
            }
            match v["nextPageToken"].as_str() {
                Some(t) => page = Some(t.into()),
                None => return Ok(out),
            }
        }
    }

    async fn folder(&self, name: &str, parent: Option<&str>) -> Result<String, String> {
        let esc = name.replace('\\', "\\\\").replace('\'', "\\'");
        let parent_q = parent.map(|p| format!("'{p}' in parents")).unwrap_or_else(|| "'root' in parents".into());
        let q = format!("name = '{esc}' and mimeType = '{FOLDER_MIME}' and {parent_q} and trashed = false");
        if let Some((_, f)) = self.list(&q).await?.into_iter().next() {
            return Ok(f.id);
        }
        let mut meta = json!({ "name": name, "mimeType": FOLDER_MIME });
        if let Some(p) = parent {
            meta["parents"] = json!([p]);
        }
        let v: Value = Self::check(
            self.client
                .post(format!("{API}/files?fields=id"))
                .bearer_auth(&self.token)
                .json(&meta)
                .send()
                .await
                .map_err(|e| e.to_string())?,
        )
        .await?
        .json()
        .await
        .map_err(|e| e.to_string())?;
        v["id"].as_str().map(str::to_string).ok_or("Folder Drive tidak bisa dibuat".into())
    }

    async fn exists(&self, id: &str) -> bool {
        let Ok(resp) = self.client.get(format!("{API}/files/{id}?fields=id,trashed")).bearer_auth(&self.token).send().await else {
            return false;
        };
        match Self::check(resp).await {
            Ok(r) => r.json::<Value>().await.map(|v| v["trashed"] != true).unwrap_or(false),
            Err(_) => false,
        }
    }

    async fn upload_new(&self, folder: &str, name: &str, bytes: Vec<u8>) -> Result<RemoteFile, String> {
        let boundary = format!("brainstorm{}", uuid::Uuid::new_v4().simple());
        let meta = json!({ "name": name, "parents": [folder] }).to_string();
        let mime = if name.ends_with(".md") { "text/markdown" } else { "application/json" };
        let mut body = format!("--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta}\r\n--{boundary}\r\nContent-Type: {mime}\r\n\r\n").into_bytes();
        body.extend(bytes);
        body.extend(format!("\r\n--{boundary}--").into_bytes());
        let v: Value = Self::check(
            self.client
                .post(format!("{UPLOAD}/files?uploadType=multipart&fields=id,md5Checksum"))
                .bearer_auth(&self.token)
                .header("Content-Type", format!("multipart/related; boundary={boundary}"))
                .body(body)
                .send()
                .await
                .map_err(|e| e.to_string())?,
        )
        .await?
        .json()
        .await
        .map_err(|e| e.to_string())?;
        Ok(RemoteFile { id: v["id"].as_str().unwrap_or("").into(), md5: v["md5Checksum"].as_str().unwrap_or("").into() })
    }

    async fn upload_update(&self, id: &str, bytes: Vec<u8>) -> Result<RemoteFile, String> {
        let v: Value = Self::check(
            self.client
                .patch(format!("{UPLOAD}/files/{id}?uploadType=media&fields=id,md5Checksum"))
                .bearer_auth(&self.token)
                .body(bytes)
                .send()
                .await
                .map_err(|e| e.to_string())?,
        )
        .await?
        .json()
        .await
        .map_err(|e| e.to_string())?;
        Ok(RemoteFile { id: id.into(), md5: v["md5Checksum"].as_str().unwrap_or("").into() })
    }

    async fn download(&self, id: &str) -> Result<Vec<u8>, String> {
        let resp = Self::check(
            self.client
                .get(format!("{API}/files/{id}?alt=media"))
                .bearer_auth(&self.token)
                .send()
                .await
                .map_err(|e| e.to_string())?,
        )
        .await?;
        if resp.content_length().unwrap_or(0) > MAX_FILE {
            return Err("file terlalu besar".into());
        }
        Ok(resp.bytes().await.map_err(|e| e.to_string())?.to_vec())
    }

    async fn trash(&self, id: &str) -> Result<(), String> {
        Self::check(
            self.client
                .patch(format!("{API}/files/{id}"))
                .bearer_auth(&self.token)
                .json(&json!({ "trashed": true }))
                .send()
                .await
                .map_err(|e| e.to_string())?,
        )
        .await
        .map(|_| ())
    }
}

// ------------------------------------------------------------------ sinkron

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    uploaded: u32,
    downloaded: u32,
    deleted_remote: u32,
    deleted_local: u32,
    conflicts: Vec<String>,
    errors: Vec<String>,
}

fn local_files(dir: &std::path::Path) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let ok = storage::is_safe_name(&name) && e.metadata().map(|m| m.is_file() && m.len() <= MAX_FILE).unwrap_or(false);
        if ok {
            if let Ok(bytes) = fs::read(e.path()) {
                out.insert(name, md5_hex(&bytes));
            }
        }
    }
    out
}

fn write_local(dir: &std::path::Path, name: &str, bytes: &[u8]) -> Result<(), String> {
    let tmp = dir.join(format!(".{name}.tmp"));
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    fs::rename(tmp, dir.join(name)).map_err(|e| e.to_string())
}

fn stamp() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    // Tanggal UTC sederhana tanpa crate tambahan: cukup unik untuk nama file konflik.
    let days = secs / 86_400;
    let (y, m, d) = civil_from_days(days as i64);
    let hm = secs % 86_400;
    format!("{y:04}{m:02}{d:02}-{:02}{:02}", hm / 3600, (hm % 3600) / 60)
}

/// Algoritma Howard Hinnant: jumlah hari sejak 1970-01-01 → (tahun, bulan, tanggal).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

struct SyncGuard<'a>(&'a AtomicBool);
impl Drop for SyncGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
pub async fn drive_sync(app: AppHandle, state: State<'_, DriveState>) -> Result<SyncReport, String> {
    if state.syncing.swap(true, Ordering::SeqCst) {
        return Err("Sinkron sedang berjalan".into());
    }
    let _guard = SyncGuard(&state.syncing);
    let progress = |phase: &str, done: usize, total: usize| {
        let _ = app.emit("drive-sync", json!({ "phase": phase, "done": done, "total": total }));
    };
    progress("Menghubungi Google Drive…", 0, 0);
    let token = access_token(&app, &state).await?;
    let d = Drive { client: &state.client, token };
    let mut man = load_manifest(&app);
    let root_dir = storage::root(&app)?;

    // Folder utama (dicek ulang kalau sudah dihapus pengguna dari Drive).
    let root_id = match &man.root_id {
        Some(id) if d.exists(id).await => id.clone(),
        _ => {
            man.folders.clear();
            let id = d.folder(ROOT_NAME, None).await?;
            man.root_id = Some(id.clone());
            id
        }
    };

    let mut report = SyncReport::default();
    let st = stamp();
    for (ci, col) in SYNCED.iter().enumerate() {
        progress(&format!("Menyinkronkan {col}…"), ci, SYNCED.len());
        let folder_id = match man.folders.get(*col) {
            Some(id) => id.clone(),
            None => {
                let id = d.folder(col, Some(&root_id)).await?;
                man.folders.insert(col.to_string(), id.clone());
                id
            }
        };
        let dir = root_dir.join(col);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let local = local_files(&dir);
        let remote: HashMap<String, RemoteFile> = d
            .list(&format!("'{folder_id}' in parents and trashed = false and mimeType != '{FOLDER_MIME}'"))
            .await?
            .into_iter()
            .filter(|(n, _)| storage::is_safe_name(n))
            .collect();
        let prefix = format!("{col}/");
        let names: BTreeSet<String> = local
            .keys()
            .chain(remote.keys())
            .cloned()
            .chain(man.files.keys().filter_map(|k| k.strip_prefix(&prefix).map(str::to_string)))
            .collect();

        for name in names {
            let key = format!("{prefix}{name}");
            let l = local.get(&name).map(String::as_str);
            let r = remote.get(&name);
            let base = man.files.get(&key).cloned();
            let action = decide(l, r.map(|f| f.md5.as_str()), base.as_deref());
            let result: Result<(), String> = async {
                match action {
                    Action::Nothing => {
                        man.files.insert(key.clone(), l.unwrap_or_default().to_string());
                    }
                    Action::Upload => {
                        let bytes = fs::read(dir.join(&name)).map_err(|e| e.to_string())?;
                        let up = match r {
                            Some(f) => d.upload_update(&f.id, bytes).await?,
                            None => d.upload_new(&folder_id, &name, bytes).await?,
                        };
                        man.files.insert(key.clone(), up.md5);
                        report.uploaded += 1;
                    }
                    Action::Download => {
                        let bytes = d.download(&r.unwrap().id).await?;
                        write_local(&dir, &name, &bytes)?;
                        man.files.insert(key.clone(), md5_hex(&bytes));
                        report.downloaded += 1;
                    }
                    Action::Conflict => {
                        let f = r.unwrap();
                        let theirs = d.download(&f.id).await?;
                        let cname = conflict_name(&name, &st);
                        write_local(&dir, &cname, &theirs)?;
                        let copy = d.upload_new(&folder_id, &cname, theirs).await?;
                        man.files.insert(format!("{prefix}{cname}"), copy.md5);
                        let up = d.upload_update(&f.id, fs::read(dir.join(&name)).map_err(|e| e.to_string())?).await?;
                        man.files.insert(key.clone(), up.md5);
                        report.conflicts.push(format!("{col}/{name}"));
                    }
                    Action::TrashLocal => {
                        storage::move_to_trash(&app, col, &name)?;
                        man.files.remove(&key);
                        report.deleted_local += 1;
                    }
                    Action::TrashRemote => {
                        d.trash(&r.unwrap().id).await?;
                        man.files.remove(&key);
                        report.deleted_remote += 1;
                    }
                    Action::Forget => {
                        man.files.remove(&key);
                    }
                }
                Ok(())
            }
            .await;
            if let Err(e) = result {
                if e.contains("Hubungkan ulang") {
                    save_manifest(&app, &man)?;
                    return Err(e);
                }
                report.errors.push(format!("{col}/{name}: {e}"));
            }
        }
        save_manifest(&app, &man)?;
    }
    progress("Selesai", SYNCED.len(), SYNCED.len());
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sync_decisions() {
        use Action::*;
        assert_eq!(decide(Some("a"), Some("a"), None), Nothing);
        assert_eq!(decide(Some("a"), Some("b"), Some("a")), Download);
        assert_eq!(decide(Some("b"), Some("a"), Some("a")), Upload);
        assert_eq!(decide(Some("b"), Some("c"), Some("a")), Conflict);
        assert_eq!(decide(Some("b"), Some("c"), None), Conflict);
        assert_eq!(decide(Some("a"), None, Some("a")), TrashLocal);
        assert_eq!(decide(Some("b"), None, Some("a")), Upload);
        assert_eq!(decide(Some("a"), None, None), Upload);
        assert_eq!(decide(None, Some("a"), Some("a")), TrashRemote);
        assert_eq!(decide(None, Some("b"), Some("a")), Download);
        assert_eq!(decide(None, Some("a"), None), Download);
        assert_eq!(decide(None, None, Some("a")), Forget);
    }

    #[test]
    fn md5_matches_known_value() {
        assert_eq!(md5_hex(b"hello"), "5d41402abc4b2a76b9719d911017c592");
    }

    #[test]
    fn conflict_names_stay_valid() {
        let n = conflict_name("20261206-101500.md", "20261206-1530");
        assert_eq!(n, "20261206-101500 (konflik 20261206-1530).md");
        assert!(storage::is_safe_name(&n));
        assert!(storage::is_safe_name(&conflict_name(&format!("{}.json", "a".repeat(115)), "20261206-1530")));
    }

    #[test]
    fn pkce_challenge_is_s256_of_verifier() {
        let (v, c) = pkce_pair();
        assert!(v.len() >= 43 && v.len() <= 128);
        assert_eq!(c, b64url(&Sha256::digest(v.as_bytes())));
        assert!(!c.contains('=') && !c.contains('+') && !c.contains('/'));
    }

    #[test]
    fn redirect_parsing() {
        let q = parse_redirect("GET /?state=abc&code=4%2F0Ax&scope=email HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
        assert_eq!(q["state"], "abc");
        assert_eq!(q["code"], "4/0Ax");
        assert!(parse_redirect("GET /favicon.ico HTTP/1.1\r\n").is_none());
    }

    #[test]
    fn email_from_jwt_payload() {
        let payload = b64url(br#"{"email":"geen@example.com"}"#);
        assert_eq!(email_from_id_token(&format!("x.{payload}.y")), "geen@example.com");
        assert_eq!(email_from_id_token("rusak"), "");
    }

    #[test]
    fn civil_dates() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(20_428), (2025, 12, 6));
    }
}
