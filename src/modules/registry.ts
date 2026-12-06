import type { ModuleDef } from "./types";
import { notesModule } from "./notes/notes";
import { relayModule } from "./relay/relay";
import { settingsModule } from "./settings/settings";
import { analysisModule } from "./analysis/analysis";

// Daftarkan modul baru di sini. Contoh ke depan: visualisasi, dokumentasi, analisis.
export const MODULES: ModuleDef[] = [notesModule, relayModule, analysisModule, settingsModule];

export function moduleById(id: string): ModuleDef | undefined {
  return MODULES.find((m) => m.id === id);
}
