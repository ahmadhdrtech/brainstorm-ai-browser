// Kontrak untuk "modul" internal (Catatan, Diskusi & Audit, Analisis, Perbandingan,
// Dokumentasi, Visualisasi, Chat API, Pengaturan). Modul cukup mengisi elemen root
// yang diberikan; boleh memakai library apa pun di dalamnya.
import type { storage } from "../core/native";

export interface WebPaneInfo {
  id: string;
  number: number;
  title: string;
  host: string;
  /** Profil efektif panel ini. */
  profile: string;
}

/** Panel tujuan untuk mengirim pertanyaan: situs AI ("web") atau panel Chat API ("api"). */
export interface AiPaneInfo {
  id: string;
  number: number;
  title: string;
  kind: "web" | "api";
}

export interface AppApi {
  /** Panel web (situs AI) yang sedang tampil, berurutan sesuai nomor panel. */
  listWebPanes(): WebPaneInfo[];
  /** Pindahkan fokus ke panel tertentu. */
  focusPane(id: string): void;
  toast(message: string): void;
  /** Profil default window ini. */
  windowProfile(): string;
  setWindowProfile(profile: string): void;
  /** Muat ulang semua panel AI di window ini yang memakai profil tertentu. */
  reloadPanesWithProfile(profile: string): void;
  /** Buka URL di panel baru di samping panel tertentu (misalnya untuk mencari sendiri). */
  openBeside(paneId: string, url: string): void;
  /** Shortcut aktif untuk sebuah aksi (sesuai Pengaturan → Shortcut), "" kalau tidak ada. */
  hint(action: string): string;
  /** Panel situs AI dan panel Chat API, berurutan sesuai nomor panel. */
  listAiPanes(): AiPaneInfo[];
  /** Panel modul tertentu yang sedang tampil (misalnya semua panel Catatan). */
  listModulePanes(moduleId: string): { id: string; number: number }[];
  /** Serahkan teks ke modul di panel itu (misalnya kolom ketik Chat API). false kalau panel tidak menerima teks. */
  deliverText(paneId: string, text: string): boolean;
  /** Buka modul di panel baru di samping panel tertentu, dengan state awal (misalnya catatan yang dibuka). */
  openModuleBeside(paneId: string, moduleId: string, state?: unknown): void;
}

export interface ModuleContext {
  paneId: string;
  /** State kecil milik panel ini (misalnya catatan mana yang terbuka). Ikut tersimpan di workspace. */
  getState<T>(): T | undefined;
  setState(state: unknown): void;
  storage: typeof storage;
  app: AppApi;
}

export interface ModuleInstance {
  destroy(): void;
  focus?(): void;
  /** Dipanggil saat daftar panel berubah (misalnya untuk memperbarui pilihan panel tujuan). */
  onPanesChanged?(): void;
  /** Terima teks dari modul lain (misalnya pertanyaan dari Diskusi & Audit). true kalau diterima. */
  receiveText?(text: string): boolean;
  /** Label singkat untuk daftar panel tujuan, misalnya "Chat API · gemini-3.5-flash". */
  label?(): string;
}

export interface ModuleDef {
  id: string;
  name: string;
  description: string;
  icon: string;
  create(root: HTMLElement, ctx: ModuleContext): ModuleInstance;
}
