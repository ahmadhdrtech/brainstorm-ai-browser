// Sinkron Google Drive otomatis di latar belakang: saat app dibuka dan setiap 10 menit,
// kalau akun sudah terhubung dan opsi "Sinkron otomatis" aktif. Rust menolak sinkron ganda,
// jadi aman walaupun beberapa jendela terbuka sekaligus.
import { drive, inTauri } from "./native";
import { settings } from "./settings";

const INTERVAL = 10 * 60_000;
let warned = false;

async function tick(notify: (msg: string) => void): Promise<void> {
  if (!settings.current.drive.auto) return;
  if (Date.now() - settings.current.drive.lastSync < INTERVAL - 60_000) return;
  const st = await drive.status();
  if (!st.connected || st.syncing) return;
  try {
    const r = await drive.sync();
    settings.update((s) => (s.drive.lastSync = Date.now()));
    if (r.conflicts.length) notify(`Sinkron Drive: ${r.conflicts.length} file berubah di dua tempat, versi Drive disimpan terpisah.`);
  } catch (err) {
    const msg = String(err);
    if (!warned && /login|token|izin|akses/i.test(msg)) {
      warned = true;
      notify("Login Google Drive perlu diulang. Buka Pengaturan → Sinkron Drive.");
    }
  }
}

export function startAutoSync(notify: (msg: string) => void): void {
  if (!inTauri) return;
  window.setTimeout(() => void tick(notify), 8_000);
  window.setInterval(() => void tick(notify), INTERVAL);
}
