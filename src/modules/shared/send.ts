// Kirim teks ke panel AI dengan cara yang sama di semua modul:
// - panel Chat API: teks langsung masuk ke kolom ketiknya;
// - panel situs AI: teks disalin ke clipboard, lalu fokus pindah ke panel itu.
//   Kamu sendiri yang menempel (Ctrl+V) dan menekan kirim.
import { copyText } from "../../core/native";
import { escapeHtml } from "../../ui/icons";
import type { ModuleContext } from "../types";

export async function sendToAi(ctx: ModuleContext, text: string, paneId: string | null): Promise<void> {
  if (!text.trim()) return ctx.app.toast("Belum ada teks untuk dikirim");
  const pane = ctx.app.listAiPanes().find((p) => p.id === paneId);
  if (pane?.kind === "api" && ctx.app.deliverText(pane.id, text)) {
    return ctx.app.toast(`Dimasukkan ke kolom ketik panel ${pane.number}. Periksa, lalu tekan Kirim.`);
  }
  await copyText(text);
  if (pane) {
    ctx.app.focusPane(pane.id);
    ctx.app.toast(`Disalin. Klik kolom chat di panel ${pane.number}, lalu Ctrl+V dan kirim.`);
  } else ctx.app.toast("Disalin ke clipboard. Pilih panel AI supaya bisa langsung pindah.");
}

/** <option> untuk memilih panel AI tujuan (situs AI dan Chat API). */
export function aiPaneOptions(ctx: ModuleContext, selected: string | null, placeholder = "— pilih panel AI —"): string {
  const panes = ctx.app.listAiPanes();
  const missing = selected && !panes.some((p) => p.id === selected);
  return `<option value="">${placeholder}</option>${missing ? `<option value="${selected}" selected>(panel tidak tampil)</option>` : ""}${panes
    .map((p) => `<option value="${p.id}"${p.id === selected ? " selected" : ""}>Panel ${p.number} · ${escapeHtml(p.title)}</option>`)
    .join("")}`;
}

export const uid = (): string => Math.random().toString(36).slice(2, 9);

/** Sel tabel Markdown: escape pipa dan ganti baris baru dengan spasi. */
export const mdCell = (v: string): string => v.replace(/\|/g, "\\|").replace(/\n/g, " ");
