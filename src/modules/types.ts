// Kontrak untuk "modul" internal (Catatan, Relay, dan modul masa depan seperti
// visualisasi, dokumentasi, analisis). Modul cukup mengisi elemen root yang diberikan;
// boleh memakai library apa pun di dalamnya.
import type { storage } from "../core/native";

export interface WebPaneInfo {
  id: string;
  number: number;
  title: string;
  host: string;
  /** Profil efektif panel ini. */
  profile: string;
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
}

export interface ModuleDef {
  id: string;
  name: string;
  description: string;
  icon: string;
  create(root: HTMLElement, ctx: ModuleContext): ModuleInstance;
}
