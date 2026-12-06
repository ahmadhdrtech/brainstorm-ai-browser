//! Panel Chat API: chat lewat API resmi penyedia AI (bukan lewat situs web mereka).
//!
//! Penyedia:
//! - Gemini (Google AI Studio) lewat API native, dengan opsi Grounding with Google Search;
//! - DeepSeek, OpenRouter, dan server "custom" yang kompatibel dengan OpenAI Chat Completions
//!   (misalnya Ollama / LM Studio di komputer sendiri).
//!
//! Permintaan dikirim dari Rust (bukan dari halaman) supaya API key tidak pernah sampai ke
//! frontend. Jawaban di-stream sebagai event "api-chat" ke webview yang meminta.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter, EventTarget, Manager, State, Webview};
use tokio::sync::Notify;

use crate::secrets;

const GEMINI_BASE: &str = "https://generativelanguage.googleapis.com/v1beta";
const DEEPSEEK_BASE: &str = "https://api.deepseek.com";
const OPENROUTER_BASE: &str = "https://openrouter.ai/api/v1";
const REPO_URL: &str = "https://github.com/ahmadhdrtech/brainstorm-ai-browser";
/// Kalau tidak ada data sama sekali selama ini, permintaan dianggap macet.
const IDLE_TIMEOUT: Duration = Duration::from_secs(180);

pub struct AiState {
    client: reqwest::Client,
    running: Mutex<HashMap<String, Arc<Notify>>>,
}

impl AiState {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .user_agent(concat!("Brainstorm-AI/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(20))
            .build()
            .unwrap_or_default();
        Self { client, running: Mutex::new(HashMap::new()) }
    }
}

#[derive(Deserialize, Clone)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ChatRequest {
    pub id: String,
    pub provider: String,
    pub model: String,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub system: Option<String>,
    pub messages: Vec<ChatMessage>,
    #[serde(default)]
    pub web_search: bool,
}

/// Potongan jawaban hasil parsing satu event stream.
#[derive(Debug, Clone, PartialEq)]
pub enum Piece {
    Text(String),
    Reasoning(String),
    Source { title: String, url: String },
    /// Widget "Search Suggestions" dari Grounding with Google Search. Syarat layanan Gemini API
    /// meminta widget ini ditampilkan bersama jawaban yang memakai pencarian.
    SearchWidget(String),
    Usage { input: u64, output: u64 },
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct ChatEvent {
    id: String,
    /// delta | reasoning | source | searchWidget | usage | done | cancelled | error
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    input: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    output: Option<u64>,
}

impl ChatEvent {
    fn from_piece(id: &str, p: Piece) -> Self {
        let id = id.to_string();
        match p {
            Piece::Text(t) => Self { id, kind: "delta", text: Some(t), ..Default::default() },
            Piece::Reasoning(t) => Self { id, kind: "reasoning", text: Some(t), ..Default::default() },
            Piece::Source { title, url } => Self { id, kind: "source", title: Some(title), url: Some(url), ..Default::default() },
            Piece::SearchWidget(html) => Self { id, kind: "searchWidget", text: Some(html), ..Default::default() },
            Piece::Usage { input, output } => Self { id, kind: "usage", input: Some(input), output: Some(output), ..Default::default() },
        }
    }
}

fn emit(app: &AppHandle, target: &str, ev: ChatEvent) {
    let _ = app.emit_to(EventTarget::webview(target), "api-chat", ev);
}

// ------------------------------------------------------------------ validasi

/// Alamat dasar API. Server custom harus https, kecuali di komputer sendiri (localhost).
pub fn base_url(provider: &str, custom: Option<&str>) -> Result<String, String> {
    match provider {
        "gemini" => Ok(GEMINI_BASE.into()),
        "deepseek" => Ok(DEEPSEEK_BASE.into()),
        "openrouter" => Ok(OPENROUTER_BASE.into()),
        "custom" => {
            let raw = custom.unwrap_or("").trim().trim_end_matches('/');
            let u = url::Url::parse(raw).map_err(|_| "Alamat server custom tidak valid".to_string())?;
            let local = matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]" | "::1"));
            match (u.scheme(), local) {
                ("https", _) | ("http", true) => Ok(raw.to_string()),
                _ => Err("Server custom harus memakai https (http hanya untuk localhost)".into()),
            }
        }
        _ => Err(format!("penyedia tidak dikenal: {provider}")),
    }
}

fn valid_model(provider: &str, model: &str) -> Result<String, String> {
    let m = model.trim().trim_start_matches("models/");
    let ok_chars = m.chars().all(|c| c.is_ascii_alphanumeric() || "-._:/@".contains(c));
    let ok = !m.is_empty() && m.len() <= 120 && ok_chars && !(provider == "gemini" && m.contains('/'));
    if ok {
        Ok(m.to_string())
    } else {
        Err(format!("Nama model tidak valid: {model}"))
    }
}

// ------------------------------------------------------------------ parsing stream

/// Pemecah Server-Sent Events: menerima potongan byte, mengembalikan isi baris `data:` per event.
#[derive(Default)]
pub struct Sse {
    buf: Vec<u8>,
}

impl Sse {
    pub fn push(&mut self, chunk: &[u8]) -> Vec<String> {
        self.buf.extend(chunk.iter().copied().filter(|b| *b != b'\r'));
        let mut out = Vec::new();
        while let Some(pos) = self.buf.windows(2).position(|w| w == b"\n\n") {
            let block: Vec<u8> = self.buf.drain(..pos + 2).collect();
            let text = String::from_utf8_lossy(&block);
            let data: Vec<&str> = text
                .lines()
                .filter_map(|l| l.strip_prefix("data:"))
                .map(|l| l.strip_prefix(' ').unwrap_or(l))
                .collect();
            if !data.is_empty() {
                out.push(data.join("\n"));
            }
        }
        out
    }

    /// Sisa data tanpa baris kosong penutup (sebagian server tidak mengirimnya di akhir).
    pub fn finish(&mut self) -> Vec<String> {
        if self.buf.is_empty() {
            return vec![];
        }
        self.buf.extend_from_slice(b"\n\n");
        self.push(&[])
    }
}

fn str_of(v: &Value) -> Option<&str> {
    v.as_str().filter(|s| !s.is_empty())
}

/// Satu chunk OpenAI Chat Completions (DeepSeek, OpenRouter, custom).
pub fn parse_openai(v: &Value) -> Vec<Piece> {
    let mut out = Vec::new();
    if let Some(choice) = v["choices"].get(0) {
        let msg = if choice["delta"].is_object() { &choice["delta"] } else { &choice["message"] };
        if let Some(t) = str_of(&msg["reasoning_content"]).or_else(|| str_of(&msg["reasoning"])) {
            out.push(Piece::Reasoning(t.to_string()));
        }
        if let Some(t) = str_of(&msg["content"]) {
            out.push(Piece::Text(t.to_string()));
        }
        if let Some(anns) = msg["annotations"].as_array() {
            for a in anns.iter().filter(|a| a["type"] == "url_citation") {
                let c = if a["url_citation"].is_object() { &a["url_citation"] } else { a };
                if let Some(url) = str_of(&c["url"]) {
                    let title = str_of(&c["title"]).unwrap_or(url);
                    out.push(Piece::Source { title: title.to_string(), url: url.to_string() });
                }
            }
        }
    }
    if v["usage"].is_object() {
        out.push(Piece::Usage {
            input: v["usage"]["prompt_tokens"].as_u64().unwrap_or(0),
            output: v["usage"]["completion_tokens"].as_u64().unwrap_or(0),
        });
    }
    out
}

/// Satu chunk Gemini streamGenerateContent (alt=sse).
pub fn parse_gemini(v: &Value) -> Result<Vec<Piece>, String> {
    if let Some(reason) = str_of(&v["promptFeedback"]["blockReason"]) {
        return Err(format!("Pertanyaan diblokir oleh filter Gemini ({reason})"));
    }
    let mut out = Vec::new();
    let cand = &v["candidates"][0];
    if let Some(parts) = cand["content"]["parts"].as_array() {
        for p in parts {
            if let Some(t) = str_of(&p["text"]) {
                out.push(if p["thought"] == true { Piece::Reasoning(t.to_string()) } else { Piece::Text(t.to_string()) });
            }
        }
    }
    if let Some(chunks) = cand["groundingMetadata"]["groundingChunks"].as_array() {
        for c in chunks {
            if let Some(url) = str_of(&c["web"]["uri"]) {
                let title = str_of(&c["web"]["title"]).unwrap_or(url);
                out.push(Piece::Source { title: title.to_string(), url: url.to_string() });
            }
        }
    }
    if let Some(html) = str_of(&cand["groundingMetadata"]["searchEntryPoint"]["renderedContent"]) {
        out.push(Piece::SearchWidget(html.to_string()));
    }
    if matches!(str_of(&cand["finishReason"]), Some("SAFETY" | "PROHIBITED_CONTENT" | "BLOCKLIST")) {
        out.push(Piece::Text("\n\n_[Jawaban dihentikan oleh filter keamanan Gemini]_".into()));
    }
    if v["usageMetadata"].is_object() {
        out.push(Piece::Usage {
            input: v["usageMetadata"]["promptTokenCount"].as_u64().unwrap_or(0),
            output: v["usageMetadata"]["candidatesTokenCount"].as_u64().unwrap_or(0),
        });
    }
    Ok(out)
}

/// Pesan error yang bisa dipahami dari respons HTTP gagal.
pub fn http_error(status: u16, body: &str) -> String {
    let v: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    let detail = str_of(&v["error"]["message"])
        .or_else(|| str_of(&v["error"]))
        .or_else(|| str_of(&v["message"]))
        .map(str::to_string)
        .unwrap_or_else(|| body.chars().take(300).collect());
    let hint = match status {
        400 => "Permintaan ditolak (cek nama model)",
        401 | 403 => "API key ditolak atau tidak punya akses. Cek key di Pengaturan → Chat API",
        402 => "Saldo/kredit habis di akun penyedia",
        404 => "Model atau alamat tidak ditemukan",
        429 => "Batas pemakaian atau kuota tercapai. Tunggu sebentar, atau cek kuota di dashboard penyedia",
        500..=599 => "Server penyedia sedang bermasalah. Coba lagi nanti",
        _ => "Permintaan gagal",
    };
    if detail.trim().is_empty() {
        format!("{hint} (HTTP {status}).")
    } else {
        format!("{hint} (HTTP {status}): {}", detail.trim())
    }
}

// ------------------------------------------------------------------ permintaan

fn build_request(client: &reqwest::Client, req: &ChatRequest, key: Option<&str>) -> Result<reqwest::RequestBuilder, String> {
    let base = base_url(&req.provider, req.base_url.as_deref())?;
    let model = valid_model(&req.provider, &req.model)?;
    let system = req.system.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let msgs: Vec<&ChatMessage> = req
        .messages
        .iter()
        .filter(|m| (m.role == "user" || m.role == "assistant") && !m.content.trim().is_empty())
        .collect();
    if msgs.is_empty() {
        return Err("Pesan kosong".into());
    }

    if req.provider == "gemini" {
        let contents: Vec<Value> = msgs
            .iter()
            .map(|m| json!({ "role": if m.role == "assistant" { "model" } else { "user" }, "parts": [{ "text": m.content }] }))
            .collect();
        let mut body = json!({ "contents": contents });
        if let Some(s) = system {
            body["systemInstruction"] = json!({ "parts": [{ "text": s }] });
        }
        if req.web_search {
            body["tools"] = json!([{ "google_search": {} }]);
        }
        return Ok(client
            .post(format!("{base}/models/{model}:streamGenerateContent?alt=sse"))
            .header("x-goog-api-key", key.unwrap_or_default())
            .json(&body));
    }

    let mut messages: Vec<Value> = Vec::new();
    if let Some(s) = system {
        messages.push(json!({ "role": "system", "content": s }));
    }
    messages.extend(msgs.iter().map(|m| json!({ "role": m.role, "content": m.content })));
    let mut body = json!({ "model": model, "messages": messages, "stream": true });
    if req.provider != "custom" {
        body["stream_options"] = json!({ "include_usage": true });
    }
    if req.provider == "openrouter" && req.web_search {
        body["tools"] = json!([{ "type": "openrouter:web_search" }]);
    }
    let mut rb = client.post(format!("{base}/chat/completions")).json(&body);
    if let Some(k) = key {
        rb = rb.bearer_auth(k);
    }
    if req.provider == "openrouter" {
        rb = rb.header("HTTP-Referer", REPO_URL).header("X-Title", "Brainstorm AI");
    }
    Ok(rb)
}

async fn run_chat(client: &reqwest::Client, req: &ChatRequest, key: Option<&str>, mut on: impl FnMut(Piece)) -> Result<(), String> {
    let resp = build_request(client, req, key)?
        .send()
        .await
        .map_err(|e| format!("Tidak bisa terhubung ke penyedia: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(http_error(status.as_u16(), &body));
    }
    let gemini = req.provider == "gemini";
    let mut sse = Sse::default();
    let mut stream = resp.bytes_stream();
    let handle = |data: String, on: &mut dyn FnMut(Piece)| -> Result<bool, String> {
        if data.trim() == "[DONE]" {
            return Ok(true);
        }
        let Ok(v) = serde_json::from_str::<Value>(&data) else { return Ok(false) };
        if v["error"].is_object() {
            return Err(http_error(v["error"]["code"].as_u64().unwrap_or(500) as u16, &data));
        }
        let pieces = if gemini { parse_gemini(&v)? } else { parse_openai(&v) };
        pieces.into_iter().for_each(on);
        Ok(false)
    };
    loop {
        let next = tokio::time::timeout(IDLE_TIMEOUT, stream.next())
            .await
            .map_err(|_| "Tidak ada jawaban dari penyedia terlalu lama".to_string())?;
        match next {
            Some(Ok(bytes)) => {
                for data in sse.push(&bytes) {
                    if handle(data, &mut on)? {
                        return Ok(());
                    }
                }
            }
            Some(Err(e)) => return Err(format!("Koneksi terputus: {e}")),
            None => {
                for data in sse.finish() {
                    handle(data, &mut on)?;
                }
                return Ok(());
            }
        }
    }
}

// ------------------------------------------------------------------ perintah

#[tauri::command]
pub fn api_chat_start(app: AppHandle, webview: Webview, state: State<'_, AiState>, req: ChatRequest) -> Result<(), String> {
    if req.id.is_empty() || req.id.len() > 64 {
        return Err("id permintaan tidak valid".into());
    }
    let key = secrets::get(&secrets::api_key_name(&req.provider)?);
    if key.is_none() && req.provider != "custom" {
        return Err("Belum ada API key untuk penyedia ini. Isi di Pengaturan → Chat API.".into());
    }
    // Validasi lebih awal supaya kesalahan langsung terlihat.
    base_url(&req.provider, req.base_url.as_deref())?;
    valid_model(&req.provider, &req.model)?;

    let stop = Arc::new(Notify::new());
    state.running.lock().unwrap().insert(req.id.clone(), stop.clone());
    let client = state.client.clone();
    let target = webview.label().to_string();
    tauri::async_runtime::spawn(async move {
        let id = req.id.clone();
        let result = tokio::select! {
            r = run_chat(&client, &req, key.as_deref(), |p| emit(&app, &target, ChatEvent::from_piece(&id, p))) => r.map(|_| false),
            _ = stop.notified() => Ok(true),
        };
        let ev = match result {
            Ok(false) => ChatEvent { id: id.clone(), kind: "done", ..Default::default() },
            Ok(true) => ChatEvent { id: id.clone(), kind: "cancelled", ..Default::default() },
            Err(e) => ChatEvent { id: id.clone(), kind: "error", text: Some(e), ..Default::default() },
        };
        emit(&app, &target, ev);
        app.state::<AiState>().running.lock().unwrap().remove(&id);
    });
    Ok(())
}

#[tauri::command]
pub fn api_chat_cancel(state: State<'_, AiState>, id: String) {
    if let Some(stop) = state.running.lock().unwrap().get(&id) {
        stop.notify_one();
    }
}

/// Daftar model yang tersedia untuk API key ini.
#[tauri::command]
pub async fn api_models(state: State<'_, AiState>, provider: String, base_url: Option<String>) -> Result<Vec<String>, String> {
    let base = self::base_url(&provider, base_url.as_deref())?;
    let key = secrets::get(&secrets::api_key_name(&provider)?);
    if key.is_none() && provider != "custom" {
        return Err("Belum ada API key untuk penyedia ini".into());
    }
    let client = state.client.clone();
    let rb = if provider == "gemini" {
        client.get(format!("{base}/models?pageSize=200")).header("x-goog-api-key", key.unwrap_or_default())
    } else {
        let rb = client.get(format!("{base}/models"));
        match key {
            Some(k) => rb.bearer_auth(k),
            None => rb,
        }
    };
    let resp = rb.timeout(Duration::from_secs(30)).send().await.map_err(|e| format!("Tidak bisa terhubung: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(http_error(status.as_u16(), &body));
    }
    let v: Value = serde_json::from_str(&body).map_err(|_| "Respons daftar model tidak dikenali".to_string())?;
    let mut out: Vec<String> = if provider == "gemini" {
        v["models"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|m| m["supportedGenerationMethods"].as_array().is_some_and(|a| a.iter().any(|x| x == "generateContent")))
            .filter_map(|m| m["name"].as_str().map(|n| n.trim_start_matches("models/").to_string()))
            .collect()
    } else {
        v["data"].as_array().into_iter().flatten().filter_map(|m| m["id"].as_str().map(str::to_string)).collect()
    };
    out.sort();
    out.dedup();
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sse_splits_events_across_chunks() {
        let mut s = Sse::default();
        assert!(s.push(b"data: {\"a\":").is_empty());
        let got = s.push(b"1}\r\n\r\ndata: [DONE]\n\n");
        assert_eq!(got, vec!["{\"a\":1}".to_string(), "[DONE]".to_string()]);
        assert!(s.push(b": keep-alive comment\n\n").is_empty());
        s.push(b"data: tail");
        assert_eq!(s.finish(), vec!["tail".to_string()]);
    }

    #[test]
    fn sse_keeps_multibyte_characters_split_between_chunks() {
        let mut s = Sse::default();
        let bytes = "data: kopi ☕\n\n".as_bytes();
        let (a, b) = bytes.split_at(10);
        assert!(s.push(a).is_empty());
        assert_eq!(s.push(b), vec!["kopi ☕".to_string()]);
    }

    #[test]
    fn openai_chunk_with_reasoning_text_and_usage() {
        let v: Value = serde_json::from_str(
            r#"{"choices":[{"delta":{"reasoning_content":"mikir","content":"Halo"}}],"usage":{"prompt_tokens":5,"completion_tokens":2}}"#,
        )
        .unwrap();
        assert_eq!(
            parse_openai(&v),
            vec![Piece::Reasoning("mikir".into()), Piece::Text("Halo".into()), Piece::Usage { input: 5, output: 2 }]
        );
    }

    #[test]
    fn openrouter_url_citations() {
        let v: Value = serde_json::from_str(
            r#"{"choices":[{"delta":{"annotations":[{"type":"url_citation","url_citation":{"url":"https://a.id","title":"A"}}]}}]}"#,
        )
        .unwrap();
        assert_eq!(parse_openai(&v), vec![Piece::Source { title: "A".into(), url: "https://a.id".into() }]);
    }

    #[test]
    fn gemini_chunk_with_thought_grounding_and_usage() {
        let v: Value = serde_json::from_str(
            r#"{"candidates":[{"content":{"parts":[{"text":"rencana","thought":true},{"text":"Jawaban"}]},
                "groundingMetadata":{"groundingChunks":[{"web":{"uri":"https://b.id","title":"b.id"}}]}}],
                "usageMetadata":{"promptTokenCount":7,"candidatesTokenCount":3}}"#,
        )
        .unwrap();
        assert_eq!(
            parse_gemini(&v).unwrap(),
            vec![
                Piece::Reasoning("rencana".into()),
                Piece::Text("Jawaban".into()),
                Piece::Source { title: "b.id".into(), url: "https://b.id".into() },
                Piece::Usage { input: 7, output: 3 }
            ]
        );
        let blocked: Value = serde_json::from_str(r#"{"promptFeedback":{"blockReason":"SAFETY"}}"#).unwrap();
        assert!(parse_gemini(&blocked).is_err());
    }

    #[test]
    fn custom_base_url_rules() {
        assert!(base_url("custom", Some("https://api.example.com/v1/")).is_ok());
        assert_eq!(base_url("custom", Some("http://localhost:11434/v1")).unwrap(), "http://localhost:11434/v1");
        assert!(base_url("custom", Some("http://example.com/v1")).is_err());
        assert!(base_url("custom", Some("file:///etc/passwd")).is_err());
        assert!(base_url("lain", None).is_err());
    }

    #[test]
    fn model_names() {
        assert_eq!(valid_model("gemini", "models/gemini-3.5-flash").unwrap(), "gemini-3.5-flash");
        assert!(valid_model("gemini", "a/b").is_err());
        assert!(valid_model("openrouter", "deepseek/deepseek-chat:free").is_ok());
        assert!(valid_model("deepseek", "x?y").is_err());
        assert!(valid_model("deepseek", "").is_err());
    }

    /// Server SSE tiruan (OpenAI-compatible) di localhost untuk menguji alur streaming penuh.
    fn mock_server(response: &'static str) -> String {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            let mut buf = [0u8; 8192];
            let _ = sock.read(&mut buf);
            sock.write_all(response.as_bytes()).unwrap();
        });
        format!("http://127.0.0.1:{}/v1", addr.port())
    }

    fn request(base: String) -> ChatRequest {
        ChatRequest {
            id: "t1".into(),
            provider: "custom".into(),
            model: "lokal".into(),
            base_url: Some(base),
            system: Some("Jawab singkat".into()),
            messages: vec![ChatMessage { role: "user".into(), content: "Halo".into() }],
            web_search: false,
        }
    }

    #[tokio::test]
    async fn streams_from_openai_compatible_server() {
        let base = mock_server(
            "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n\
             data: {\"choices\":[{\"delta\":{\"content\":\"Ha\"}}]}\n\n\
             data: {\"choices\":[{\"delta\":{\"content\":\"lo!\"}}]}\n\n\
             data: [DONE]\n\n",
        );
        let client = reqwest::Client::new();
        let mut text = String::new();
        run_chat(&client, &request(base), None, |p| {
            if let Piece::Text(t) = p {
                text.push_str(&t)
            }
        })
        .await
        .unwrap();
        assert_eq!(text, "Halo!");
    }

    #[tokio::test]
    async fn reports_http_errors() {
        let base = mock_server(
            "HTTP/1.1 401 Unauthorized\r\ncontent-type: application/json\r\ncontent-length: 37\r\nconnection: close\r\n\r\n{\"error\":{\"message\":\"bad key 12345\"}}",
        );
        let err = run_chat(&reqwest::Client::new(), &request(base), None, |_| {}).await.unwrap_err();
        assert!(err.contains("HTTP 401") && err.contains("bad key"), "{err}");
    }

    #[test]
    fn readable_http_errors() {
        let e = http_error(401, r#"{"error":{"message":"invalid key"}}"#);
        assert!(e.contains("API key ditolak") && e.contains("invalid key"));
        assert!(http_error(429, "").contains("kuota"));
    }
}
