import type { ModuleDef } from "./types";
import { notesModule } from "./notes/notes";
import { relayModule } from "./relay/relay";
import { settingsModule } from "./settings/settings";
import { analysisModule } from "./analysis/analysis";
import { compareModule } from "./compare/compare";
import { reportModule } from "./report/report";
import { mindmapModule } from "./mindmap/mindmap";
import { apichatModule } from "./apichat/apichat";

// Daftarkan modul baru di sini. Urutan ini juga urutan di jendela pilih cepat (Ctrl+T).
export const MODULES: ModuleDef[] = [notesModule, relayModule, apichatModule, analysisModule, compareModule, reportModule, mindmapModule, settingsModule];

export function moduleById(id: string): ModuleDef | undefined {
  return MODULES.find((m) => m.id === id);
}
