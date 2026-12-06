// Pembaruan otomatis lewat tauri-plugin-updater: cek latest.json di GitHub Releases,
// unduh installer yang ditandatangani, verifikasi tanda tangannya, pasang, lalu buka ulang app.
// Build sendiri (tanpa kunci tanda tangan) tidak punya updater; pesan errornya dibuat jelas.
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";

import { inTauri } from "./native";
import { settings } from "./settings";

const LAST_CHECK = "brainstorm:lastUpdateCheck";

function explain(err: unknown): Error {
  const msg = String(err).replace(/^Error:\s*/, "");
  if (/not found|not allowed|plugin|pubkey|endpoints/i.test(msg)) {
    return new Error("Pembaruan otomatis tidak aktif di build ini (misalnya hasil build sendiri). Unduh versi baru dari halaman Releases di GitHub.");
  }
  return new Error(`Gagal memeriksa pembaruan: ${msg}`);
}

export async function checkForUpdate(): Promise<Update | null> {
  if (!inTauri) throw new Error("Pembaruan hanya tersedia di aplikasi desktop");
  try {
    return await check({ timeout: 20_000 });
  } catch (err) {
    throw explain(err);
  }
}

export async function installUpdate(update: Update, onProgress: (pct: number) => void): Promise<void> {
  let total = 0;
  let got = 0;
  await update.downloadAndInstall((ev) => {
    if (ev.event === "Started") total = ev.data.contentLength ?? 0;
    else if (ev.event === "Progress") {
      got += ev.data.chunkLength;
      if (total) onProgress(Math.min(100, Math.round((got / total) * 100)));
    }
  });
  await relaunch();
}

/** Cek diam-diam saat app dibuka (maksimal dua kali sehari). Hanya memberi tahu, tidak memasang sendiri. */
export async function backgroundUpdateCheck(notify: (msg: string) => void): Promise<void> {
  if (!inTauri || !settings.current.autoUpdate) return;
  const last = Number(localStorage.getItem(LAST_CHECK) ?? 0);
  if (Date.now() - last < 12 * 3600_000) return;
  localStorage.setItem(LAST_CHECK, String(Date.now()));
  try {
    const upd = await check({ timeout: 20_000 });
    if (upd) notify(`Brainstorm AI ${upd.version} tersedia. Pasang lewat Pengaturan → Tentang.`);
  } catch {
    /* build tanpa updater, atau sedang offline: diam saja */
  }
}
