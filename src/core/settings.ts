// Pengaturan app. Disimpan di Documents\Brainstorm AI\settings.json lewat Rust,
// dan disebarkan ke semua window setiap kali berubah.
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";

import { SITES, type Site } from "../config/sites";
import { DEFAULT_KEYMAP, type Keymap } from "./keys";
import { inTauri } from "./native";

export interface Profile {
  id: string;
  name: string;
  color: string;
  passwordSave: boolean;
}

export type PermissionState = "allow" | "deny";

export interface Settings {
  version: 1;
  /** Saat app dibuka: pulihkan window & panel terakhir, atau mulai bersih. */
  startup: "restore" | "clean";
  /** Isi panel saat mulai bersih / window baru. Isinya id situs, atau "module:<id>". */
  startPanes: string[];
  defaultProfile: string;
  profiles: Profile[];
  sites: Site[];
  /** Zoom halaman otomatis: saat hanya satu panel tampil, dan saat layar terbagi. */
  autoZoom: { single: number; split: number };
  /** Izin per situs: host → jenis izin → allow/deny. Yang tidak tercatat = tanya. */
  permissions: Record<string, Record<string, PermissionState>>;
  /** Popup (misalnya login Google): auto = login di app, link biasa di browser default. */
  popups: "auto" | "app" | "browser";
  keymap: Keymap;
  /** Pertanyaan buatan sendiri untuk bank pertanyaan di Diskusi & Audit. */
  questions: { id: string; label: string; text: string }[];
  /** Panel Chat API. API key TIDAK disimpan di sini, tapi di Windows Credential Manager. */
  api: ApiSettings;
  /** Sinkron Google Drive. Token login TIDAK disimpan di sini. */
  drive: DriveSettings;
  /** Cek pembaruan app otomatis saat dibuka. */
  autoUpdate: boolean;
}

export interface ApiSettings {
  provider: "gemini" | "deepseek" | "openrouter" | "custom";
  models: { gemini: string; deepseek: string; openrouter: string; custom: string };
  customBaseUrl: string;
  customName: string;
  /** Instruksi sistem default untuk percakapan baru. */
  system: string;
}

export interface DriveSettings {
  /** Client ID OAuth "Desktop app" milik sendiri (kosong = pakai bawaan build, kalau ada). */
  clientId: string;
  clientSecret: string;
  /** Sinkron otomatis saat app dibuka dan setiap beberapa menit. */
  auto: boolean;
  /** Email akun yang terhubung (hanya untuk ditampilkan). */
  account: string;
  lastSync: number;
}

export const DEFAULT_SYSTEM_PROMPT =
  "Jawab dalam bahasa Indonesia yang jelas. Bedakan fakta yang kamu yakini, perkiraan, dan hal yang perlu dicek. Sertakan sumber (link) bila ada, dan katakan terus terang kalau kamu tidak tahu.";

export const BUILTIN_PROFILES: Profile[] = [
  { id: "guest", name: "Tamu", color: "#9aa0a6", passwordSave: false },
  { id: "incognito", name: "InPrivate", color: "#5f6670", passwordSave: false },
];

export function defaultSettings(): Settings {
  return {
    version: 1,
    startup: "restore",
    startPanes: ["claude", "deepseek", "module:notes"],
    defaultProfile: "default",
    profiles: [{ id: "default", name: "Utama", color: "#8aa4ff", passwordSave: true }],
    sites: SITES.map((s) => ({ ...s })),
    autoZoom: { single: 1, split: 0.8 },
    permissions: {},
    popups: "auto",
    keymap: structuredClone(DEFAULT_KEYMAP),
    questions: [],
    api: {
      provider: "gemini",
      models: { gemini: "gemini-3.5-flash", deepseek: "deepseek-flash", openrouter: "openrouter/auto", custom: "" },
      customBaseUrl: "http://localhost:11434/v1",
      customName: "Server lokal",
      system: DEFAULT_SYSTEM_PROMPT,
    },
    drive: { clientId: "", clientSecret: "", auto: true, account: "", lastSync: 0 },
    autoUpdate: true,
  };
}

/** Lengkapi pengaturan lama dengan nilai default untuk kunci yang belum ada. */
function merge(raw: unknown): Settings {
  const d = defaultSettings();
  if (!raw || typeof raw !== "object") return d;
  const s = { ...d, ...(raw as Partial<Settings>) };
  s.keymap = { ...d.keymap, ...(s.keymap ?? {}) };
  s.autoZoom = { ...d.autoZoom, ...(s.autoZoom ?? {}) };
  s.api = { ...d.api, ...(s.api ?? {}), models: { ...d.api.models, ...(s.api?.models ?? {}) } };
  s.drive = { ...d.drive, ...(s.drive ?? {}) };
  delete (s as { zoom?: unknown }).zoom; // zoom per situs (v0.2) diganti zoom otomatis
  if (!s.profiles?.some((p) => p.id === "default")) s.profiles = [d.profiles[0], ...(s.profiles ?? [])];
  if (!Array.isArray(s.sites) || s.sites.length === 0) s.sites = d.sites;
  return s;
}

const LS_KEY = "brainstorm:settings";

class SettingsStore {
  private value: Settings = defaultSettings();
  private listeners = new Set<(s: Settings) => void>();
  private saveTimer: number | undefined;

  get current(): Settings {
    return this.value;
  }

  async load(): Promise<void> {
    const raw = inTauri ? await invoke<unknown>("settings_get") : JSON.parse(localStorage.getItem(LS_KEY) ?? "null");
    this.value = merge(raw);
    await this.saveNow(); // pastikan Rust & file punya versi lengkap (termasuk keymap)
    if (inTauri) {
      void listen<unknown>("settings-changed", (ev) => {
        const next = merge(ev.payload);
        if (JSON.stringify(next) === JSON.stringify(this.value)) return; // perubahan dari window ini sendiri
        this.value = next;
        this.emit();
      });
    }
  }

  /** Ubah pengaturan. Perubahan langsung terlihat, penyimpanan ditunda sebentar. */
  update(mutate: (s: Settings) => void): void {
    mutate(this.value);
    this.emit();
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.saveNow(), 300);
  }

  async saveNow(): Promise<void> {
    window.clearTimeout(this.saveTimer);
    if (inTauri) await invoke("settings_set", { settings: this.value });
    else localStorage.setItem(LS_KEY, JSON.stringify(this.value));
  }

  subscribe(fn: (s: Settings) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this.value);
  }

  // ---- helper ----
  allProfiles(): Profile[] {
    return [...this.value.profiles, ...BUILTIN_PROFILES];
  }

  profile(id: string): Profile {
    return this.allProfiles().find((p) => p.id === id) ?? this.value.profiles[0];
  }

  site(id: string): Site | undefined {
    return this.value.sites.find((s) => s.id === id);
  }
}

export const settings = new SettingsStore();
