// Jembatan ke backend Rust. Kalau dibuka di browser biasa (npm run dev tanpa Tauri),
// semua perintah panel jadi no-op dan penyimpanan memakai localStorage, supaya UI
// tetap bisa dicoba.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DocMeta {
  name: string;
  modified: number;
  size: number;
}

export type Collection = "notes" | "relay" | "analysis" | "compare" | "reports" | "maps" | "chats" | "workspaces";

export const inTauri = isTauri();

function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!inTauri) return Promise.resolve(undefined as T);
  return invoke<T>(cmd, args);
}

/** Id window ini. Diisi saat start (lihat main.ts). */
export const current = { window: "local", profile: "default" };

export const native = {
  open: (id: string, url: string, profile: string, zoom: number, bounds: Bounds) =>
    call<void>("pane_open", { window: current.window, id, url, profile, zoom, bounds }),
  setBounds: (id: string, bounds: Bounds) => call<void>("pane_set_bounds", { id, bounds }),
  setVisible: (id: string, visible: boolean) => call<void>("pane_set_visible", { id, visible }),
  close: (id: string) => call<void>("pane_close", { id }),
  navigate: (id: string, url: string) => call<void>("pane_navigate", { id, url }),
  reload: (id: string) => call<void>("pane_reload", { id }),
  back: (id: string) => call<void>("pane_back", { id }),
  forward: (id: string) => call<void>("pane_forward", { id }),
  focus: (id: string | null) => call<void>("pane_focus", { window: current.window, id }),
  setZoom: (id: string, zoom: number) => call<void>("pane_set_zoom", { id, zoom }),
  setNav: (on: boolean) => call<void>("panes_set_nav", { window: current.window, on }),
  focusInput: (id: string) => call<void>("pane_focus_input", { id }),
  clearSiteCookies: (host: string, profile: string) => call<number>("site_clear_cookies", { host, profile }),
  clearProfileData: (profile: string) => call<void>("profile_clear_data", { profile }),
  removeProfile: (profile: string) => call<void>("profile_remove", { profile }),
  windowInfo: () =>
    inTauri ? invoke<{ id: string; profile: string }>("window_info") : Promise.resolve({ id: "local", profile: "default" }),
  newWindow: (profile?: string, workspace?: string) => call<string>("window_new", { profile, workspace }),
  writeJsonFile: (path: string, content: string) => call<void>("file_write_json", { path, content }),
  readJsonFile: (path: string) => call<string>("file_read_json", { path }),
  setWindowProfile: (profile: string) => call<void>("window_set_profile", { profile }),
  writeTextFile: (path: string, content: string) => call<void>("file_write_text", { path, content }),
  writeBase64File: (path: string, data: string) => call<void>("file_write_base64", { path, data }),
  openPrintHtml: (html: string) => call<void>("open_print_html", { html }),
};

// ---------- Chat API ----------
export type ApiProvider = "gemini" | "deepseek" | "openrouter" | "custom";

export interface ApiChatRequest {
  id: string;
  provider: ApiProvider;
  model: string;
  baseUrl?: string;
  system?: string;
  messages: { role: "user" | "assistant"; content: string }[];
  webSearch: boolean;
}

export interface ApiChatEvent {
  id: string;
  kind: "delta" | "reasoning" | "source" | "searchWidget" | "usage" | "done" | "cancelled" | "error";
  text?: string;
  title?: string;
  url?: string;
  input?: number;
  output?: number;
}

const desktopOnly = () => Promise.reject(new Error("Chat API hanya berjalan di aplikasi desktop"));

export const api = {
  /** Penyedia yang sudah punya API key tersimpan (isi key tidak pernah dikirim ke sini). */
  keyStatus: () => (inTauri ? invoke<Record<string, boolean>>("api_key_status") : Promise.resolve({} as Record<string, boolean>)),
  setKey: (provider: ApiProvider, key: string) => (inTauri ? invoke<void>("api_key_set", { provider, key }) : desktopOnly()),
  clearKey: (provider: ApiProvider) => call<void>("api_key_clear", { provider }),
  models: (provider: ApiProvider, baseUrl?: string) => (inTauri ? invoke<string[]>("api_models", { provider, baseUrl }) : desktopOnly()),
  start: (req: ApiChatRequest) => (inTauri ? invoke<void>("api_chat_start", { req }) : desktopOnly()),
  cancel: (id: string) => call<void>("api_chat_cancel", { id }),
  onEvent: (handler: (e: ApiChatEvent) => void): Promise<UnlistenFn> =>
    inTauri ? listen<ApiChatEvent>("api-chat", (e) => handler(e.payload)) : Promise.resolve(() => {}),
};

// ---------- Sinkron Google Drive ----------
export interface DriveStatus {
  connected: boolean;
  account: string;
  /** Ada client OAuth yang bisa dipakai (milik sendiri di Pengaturan, atau bawaan build). */
  hasClient: boolean;
  builtinClient: boolean;
  syncing: boolean;
}

export interface SyncReport {
  uploaded: number;
  downloaded: number;
  deletedRemote: number;
  deletedLocal: number;
  conflicts: string[];
  errors: string[];
}

export const drive = {
  status: () =>
    inTauri
      ? invoke<DriveStatus>("drive_status")
      : Promise.resolve<DriveStatus>({ connected: false, account: "", hasClient: false, builtinClient: false, syncing: false }),
  connect: () => (inTauri ? invoke<string>("drive_connect") : desktopOnly()),
  cancelConnect: () => call<void>("drive_cancel_connect"),
  disconnect: () => call<void>("drive_disconnect"),
  sync: () => (inTauri ? invoke<SyncReport>("drive_sync") : desktopOnly()),
  onProgress: (handler: (p: { phase: string; done: number; total: number }) => void): Promise<UnlistenFn> =>
    inTauri ? listen<{ phase: string; done: number; total: number }>("drive-sync", (e) => handler(e.payload)) : Promise.resolve(() => {}),
};

/** Buka file lisensi pihak ketiga yang ikut terpasang bersama app. */
export const openLicenses = () => call<void>("open_licenses");

// ---------- Penyimpanan ----------
const LS = "brainstorm:";

function lsList(collection: Collection): DocMeta[] {
  const out: DocMeta[] = [];
  const prefix = `${LS}${collection}/`;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    if (k.startsWith(prefix) && !k.endsWith("#meta")) {
      const raw = localStorage.getItem(k) ?? "";
      const meta = JSON.parse(localStorage.getItem(`${k}#meta`) ?? "{}");
      out.push({ name: k.slice(prefix.length), modified: meta.modified ?? 0, size: raw.length });
    }
  }
  return out.sort((a, b) => b.modified - a.modified);
}

export const storage = {
  dataDir: () => (inTauri ? invoke<string>("data_dir") : Promise.resolve("(browser localStorage)")),
  workspaceLoad: () =>
    inTauri
      ? invoke<string | null>("workspace_load", { window: current.window })
      : Promise.resolve(localStorage.getItem(`${LS}workspace`)),
  workspaceSave: (json: string) =>
    inTauri
      ? invoke<void>("workspace_save", { window: current.window, json })
      : Promise.resolve(localStorage.setItem(`${LS}workspace`, json)),
  list: (collection: Collection) =>
    inTauri ? invoke<DocMeta[]>("doc_list", { collection }) : Promise.resolve(lsList(collection)),
  read: (collection: Collection, name: string) =>
    inTauri
      ? invoke<string>("doc_read", { collection, name })
      : Promise.resolve(localStorage.getItem(`${LS}${collection}/${name}`) ?? ""),
  write: (collection: Collection, name: string, content: string) => {
    if (inTauri) return invoke<void>("doc_write", { collection, name, content });
    localStorage.setItem(`${LS}${collection}/${name}`, content);
    localStorage.setItem(`${LS}${collection}/${name}#meta`, JSON.stringify({ modified: Date.now() }));
    return Promise.resolve();
  },
  trash: (collection: Collection, name: string) => {
    if (inTauri) return invoke<void>("doc_trash", { collection, name });
    localStorage.removeItem(`${LS}${collection}/${name}`);
    localStorage.removeItem(`${LS}${collection}/${name}#meta`);
    return Promise.resolve();
  },
  openDataDir: () => call<void>("open_data_dir"),
};

/** Salin teks ke clipboard (dengan cadangan untuk lingkungan yang membatasi Clipboard API). */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}
