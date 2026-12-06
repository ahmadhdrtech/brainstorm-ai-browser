// Bagian Pengaturan untuk fitur v0.6: Chat API, Sinkron Google Drive, dan Tentang
// (versi, pembaruan otomatis, lisensi). Dipisah dari settings.ts supaya tetap terbaca.
// Bagian yang butuh data dari Rust (status API key, status Drive, versi) dirender dulu
// sebagai kerangka, lalu diisi oleh hydrate().

import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";

import { api, drive, inTauri, openLicenses, type ApiProvider } from "../../core/native";
import { DEFAULT_SYSTEM_PROMPT, settings, type Settings } from "../../core/settings";
import { checkForUpdate, installUpdate } from "../../core/updater";
import { escapeHtml, icons } from "../../ui/icons";
import { PROVIDERS } from "../apichat/apichat";
import type { ModuleContext } from "../types";

const h = escapeHtml;
const REPO = "https://github.com/ahmadhdrtech/brainstorm-ai-browser";

export function renderApi(s: Settings): string {
  return `
    <h2>Chat API</h2>
    <p class="muted">Panel <b>Chat API</b> mengirim pertanyaan lewat API resmi penyedia, bukan lewat situs web mereka. Berguna kalau login web diblokir, atau untuk verifikasi dengan pencarian web. Kamu perlu API key sendiri dari penyedia. Pemakaian API mengikuti kuota dan harga masing-masing penyedia, dan isi percakapan dikirim ke penyedia itu.</p>
    <section class="st-card">
      <h3>API key</h3>
      <p class="muted">Key disimpan di <b>Windows Credential Manager</b> (terenkripsi oleh Windows), bukan di file pengaturan, dan tidak ikut ekspor pengaturan.</p>
      <div class="st-list" data-async="api-keys">${PROVIDERS.filter((p) => p.id !== "custom")
        .map(
          (p) => `<form class="st-row api-key" data-form="api-key" data-provider="${p.id}">
          <span class="st-klabel"><b>${h(p.name)}</b> <span class="key-state muted small">…</span></span>
          <input type="password" name="key" placeholder="Tempel API key" autocomplete="off" spellcheck="false"/>
          <button class="btn primary">Simpan</button>
          <button type="button" class="btn danger" data-act="api-key-clear">Hapus</button>
          ${p.keyUrl ? `<button type="button" class="btn" data-act="open-url" data-url="${p.keyUrl}" title="${p.keyUrl}">Dapatkan key</button>` : ""}
        </form>`
        )
        .join("")}</div>
    </section>
    <section class="st-card">
      <h3>Model default</h3>
      <p class="muted">Dipakai saat membuka percakapan baru. Daftar model bisa dimuat dari panel Chat API (tombol ${icons.reload.replace("<svg", '<svg style="display:inline;vertical-align:-2px"')}).</p>
      ${PROVIDERS.filter((p) => p.id !== "custom")
        .map(
          (p) => `<div class="st-row"><span class="st-klabel">${h(p.name)}</span><input data-api-model="${p.id}" value="${h(s.api.models[p.id as ApiProvider])}" spellcheck="false"/></div>`
        )
        .join("")}
    </section>
    <section class="st-card">
      <h3>Server custom (OpenAI-compatible)</h3>
      <p class="muted">Untuk model yang jalan di komputer sendiri (Ollama, LM Studio) atau penyedia lain yang kompatibel dengan OpenAI Chat Completions. Harus <code>https://</code>, kecuali <code>http://localhost</code>. Contoh Ollama: <code>http://localhost:11434/v1</code>.</p>
      <div class="st-row"><span class="st-klabel">Nama</span><input data-api-field="customName" value="${h(s.api.customName)}"/></div>
      <div class="st-row"><span class="st-klabel">Alamat</span><input data-api-field="customBaseUrl" value="${h(s.api.customBaseUrl)}" spellcheck="false"/></div>
      <div class="st-row"><span class="st-klabel">Model</span><input data-api-model="custom" value="${h(s.api.models.custom)}" spellcheck="false" placeholder="misalnya llama3.2"/></div>
      <form class="st-row api-key" data-form="api-key" data-provider="custom">
        <span class="st-klabel">API key <span class="muted small">(opsional)</span> <span class="key-state muted small">…</span></span>
        <input type="password" name="key" placeholder="Kosongkan untuk server lokal" autocomplete="off" spellcheck="false"/>
        <button class="btn primary">Simpan</button><button type="button" class="btn danger" data-act="api-key-clear">Hapus</button>
      </form>
    </section>
    <section class="st-card">
      <h3>Instruksi sistem default</h3>
      <textarea data-api-field="system" rows="3">${h(s.api.system)}</textarea>
      <button class="btn small" data-act="api-system-reset">Kembalikan default</button>
    </section>`;
}

export function renderSync(s: Settings): string {
  const last = s.drive.lastSync ? new Date(s.drive.lastSync).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" }) : "belum pernah";
  return `
    <h2>Sinkron Google Drive</h2>
    <p class="muted">Cadangkan dan sinkronkan catatan, sesi riset, analisis, perbandingan, laporan, peta pikiran, percakapan Chat API, dan workspace ke folder <b>Brainstorm AI</b> di Google Drive-mu. Login dibuka di browser default (cara yang disarankan Google), dan app hanya bisa melihat file yang dibuatnya sendiri (izin <code>drive.file</code>).</p>
    <section class="st-card" data-async="drive">
      <h3>Akun</h3>
      <p class="drive-state muted">Memeriksa…</p>
      <div class="rl-actions drive-actions"></div>
      <p class="muted small">Terakhir sinkron: ${h(last)}</p>
      <label class="st-row st-check"><input type="checkbox" data-drive-field="auto"${s.drive.auto ? " checked" : ""}/> Sinkron otomatis saat app dibuka dan setiap 10 menit</label>
      <div class="drive-progress muted small"></div>
    </section>
    <section class="st-card">
      <h3>Cara kerja</h3>
      <ul class="muted st-ul">
        <li>File yang berubah di komputer ini diunggah; file yang berubah di Drive (dari komputer lain) diunduh.</li>
        <li>Kalau file yang sama berubah di dua tempat, keduanya disimpan: versi Drive diberi nama <code>… (konflik tanggal)</code>.</li>
        <li>File yang dihapus di satu tempat dipindah ke trash di tempat lain (bukan dihapus permanen).</li>
        <li>Pengaturan, login situs, dan password <b>tidak</b> ikut disinkronkan.</li>
      </ul>
    </section>
    <details class="st-card">
      <summary><b>Client OAuth sendiri</b> <span class="muted">(opsional, untuk developer)</span></summary>
      <p class="muted">Build resmi sudah membawa client OAuth bawaan. Kalau kamu build sendiri, buat client ID tipe <b>Desktop app</b> di Google Cloud Console (aktifkan Google Drive API), lalu isi di sini. Selama aplikasi OAuth-mu masih berstatus <i>Testing</i>, Google meminta login ulang setiap 7 hari. Panduan lengkap: <code>docs/google-drive.md</code> di repo.</p>
      <div class="st-row"><span class="st-klabel">Client ID</span><input data-drive-field="clientId" value="${h(s.drive.clientId)}" spellcheck="false"/></div>
      <div class="st-row"><span class="st-klabel">Client secret</span><input type="password" data-drive-field="clientSecret" value="${h(s.drive.clientSecret)}" spellcheck="false" autocomplete="off"/></div>
    </details>`;
}

export function renderAbout(s: Settings): string {
  return `
    <h2>Tentang</h2>
    <section class="st-card" data-async="about">
      <h3>Brainstorm AI <span class="app-version muted"></span></h3>
      <p class="muted">Browser desktop untuk riset dan brainstorming dengan banyak AI. Gratis dan open source (GPL-3.0-or-later).</p>
      <div class="rl-actions">
        <button class="btn" data-act="open-url" data-url="${REPO}">Repo GitHub</button>
        <button class="btn" data-act="open-url" data-url="${REPO}/blob/main/CHANGELOG.md">Catatan perubahan</button>
        <button class="btn" data-act="open-url" data-url="${REPO}/issues/new/choose">Laporkan masalah</button>
        <button class="btn" data-act="open-url" data-url="${REPO}#dukung-pengembang">Dukung pengembang</button>
      </div>
    </section>
    <section class="st-card">
      <h3>Pembaruan</h3>
      <label class="st-row st-check"><input type="checkbox" data-about-field="autoUpdate"${s.autoUpdate ? " checked" : ""}/> Cek pembaruan otomatis saat app dibuka</label>
      <div class="rl-actions"><button class="btn primary" data-act="update-check">Cek pembaruan sekarang</button></div>
      <p class="update-state muted small"></p>
      <p class="muted small">Pembaruan diunduh dari halaman Releases GitHub dan diverifikasi dengan tanda tangan digital sebelum dipasang.</p>
    </section>
    <section class="st-card">
      <h3>Lisensi</h3>
      <p class="muted">Brainstorm AI dirilis di bawah GNU General Public License v3.0 atau yang lebih baru. App ini memakai komponen open source pihak ketiga; teks lisensi lengkapnya ikut terpasang bersama app.</p>
      <div class="rl-actions">
        <button class="btn" data-act="open-licenses">Lisensi pihak ketiga</button>
        <button class="btn" data-act="open-url" data-url="${REPO}/blob/main/LICENSE">Lisensi GPL-3.0</button>
        <button class="btn" data-act="open-url" data-url="${REPO}/blob/main/PRIVACY.md">Privasi</button>
      </div>
    </section>`;
}

/** Isi bagian yang butuh data dari Rust. */
export async function hydrate(section: string, main: HTMLElement): Promise<void> {
  if (section === "api") {
    const keys = await api.keyStatus();
    main.querySelectorAll<HTMLElement>("[data-form='api-key']").forEach((f) => {
      const has = keys[f.dataset.provider!];
      const state = f.querySelector<HTMLElement>(".key-state");
      if (state) {
        state.textContent = !inTauri ? "(hanya di app desktop)" : has ? "· tersimpan" : "· belum ada";
        state.classList.toggle("ok", !!has);
      }
      f.querySelector<HTMLElement>("[data-act='api-key-clear']")?.classList.toggle("hidden", !has);
    });
  } else if (section === "sync") {
    await renderDriveState(main);
  } else if (section === "about") {
    const v = main.querySelector<HTMLElement>(".app-version");
    if (v) v.textContent = inTauri ? `v${await getVersion()}` : "(mode browser)";
  }
}

async function renderDriveState(main: HTMLElement): Promise<void> {
  const st = await drive.status();
  const state = main.querySelector<HTMLElement>(".drive-state");
  const actions = main.querySelector<HTMLElement>(".drive-actions");
  if (!state || !actions) return;
  if (!inTauri) {
    state.textContent = "Sinkron Google Drive hanya tersedia di aplikasi desktop.";
    actions.innerHTML = "";
  } else if (st.connected) {
    state.innerHTML = `Terhubung sebagai <b>${h(st.account || "akun Google")}</b>.`;
    actions.innerHTML = `<button class="btn primary" data-act="drive-sync"${st.syncing ? " disabled" : ""}>${icons.cloud}${st.syncing ? "Menyinkronkan…" : "Sinkron sekarang"}</button>
      <button class="btn danger" data-act="drive-disconnect">Putuskan</button>`;
  } else if (!st.hasClient) {
    state.innerHTML = "Build ini belum membawa client OAuth bawaan. Isi <b>Client OAuth sendiri</b> di bawah untuk mengaktifkan sinkron.";
    actions.innerHTML = "";
  } else {
    state.textContent = "Belum terhubung.";
    actions.innerHTML = `<button class="btn primary" data-act="drive-connect">${icons.cloud}Hubungkan Google Drive</button>`;
  }
}

/** Tangani klik di bagian-bagian ini. Mengembalikan true kalau aksinya dikenali. */
export async function handleClick(act: string, btn: HTMLElement, main: HTMLElement, ctx: ModuleContext, rerender: () => void): Promise<boolean> {
  switch (act) {
    case "open-url":
      if (inTauri) await openUrl(btn.dataset.url!);
      else window.open(btn.dataset.url!, "_blank");
      return true;
    case "api-key-clear": {
      const provider = btn.closest<HTMLElement>("[data-provider]")!.dataset.provider as ApiProvider;
      if (!confirm("Hapus API key ini dari komputer?")) return true;
      await api.clearKey(provider);
      ctx.app.toast("API key dihapus");
      rerender();
      return true;
    }
    case "api-system-reset":
      settings.update((s) => (s.api.system = DEFAULT_SYSTEM_PROMPT));
      rerender();
      return true;
    case "drive-connect": {
      btn.setAttribute("disabled", "");
      btn.textContent = "Menunggu login di browser…";
      ctx.app.toast("Login Google dibuka di browser default. Selesaikan di sana, lalu kembali ke sini.");
      try {
        const account = await drive.connect();
        settings.update((s) => (s.drive.account = account));
        ctx.app.toast(`Terhubung ke Google Drive${account ? ` (${account})` : ""}`);
      } catch (err) {
        ctx.app.toast(String(err).replace(/^Error:\s*/, ""));
      }
      await renderDriveState(main);
      return true;
    }
    case "drive-disconnect":
      if (!confirm("Putuskan Google Drive? File yang sudah ada di Drive tidak dihapus.")) return true;
      await drive.disconnect();
      settings.update((s) => (s.drive.account = ""));
      await renderDriveState(main);
      return true;
    case "drive-sync":
      await runSync(ctx, main);
      return true;
    case "update-check": {
      const state = main.querySelector<HTMLElement>(".update-state");
      if (state) state.textContent = "Memeriksa…";
      try {
        const upd = await checkForUpdate();
        if (!upd) {
          if (state) state.textContent = "Kamu sudah memakai versi terbaru.";
          return true;
        }
        if (state) state.innerHTML = `Versi <b>${h(upd.version)}</b> tersedia.`;
        if (confirm(`Brainstorm AI ${upd.version} tersedia. Unduh dan pasang sekarang? App akan dibuka ulang.`)) {
          await installUpdate(upd, (pct) => {
            if (state) state.textContent = `Mengunduh… ${pct}%`;
          });
        }
      } catch (err) {
        if (state) state.textContent = String(err).replace(/^Error:\s*/, "");
      }
      return true;
    }
    case "open-licenses":
      try {
        await openLicenses();
      } catch {
        if (inTauri) await openUrl(`${REPO}/blob/main/THIRD_PARTY_LICENSES.md`);
      }
      return true;
  }
  return false;
}

export async function runSync(ctx: ModuleContext, main?: HTMLElement): Promise<void> {
  const progress = main?.querySelector<HTMLElement>(".drive-progress");
  const off = await drive.onProgress((p) => {
    if (progress) progress.textContent = p.total ? `${p.phase} ${p.done}/${p.total}` : p.phase;
  });
  try {
    if (main) await renderDriveState(main);
    const r = await drive.sync();
    settings.update((s) => (s.drive.lastSync = Date.now()));
    const parts = [
      r.uploaded && `${r.uploaded} diunggah`,
      r.downloaded && `${r.downloaded} diunduh`,
      r.deletedRemote + r.deletedLocal && `${r.deletedRemote + r.deletedLocal} dipindah ke trash`,
      r.conflicts.length && `${r.conflicts.length} konflik disimpan terpisah`,
    ].filter(Boolean);
    ctx.app.toast(r.errors.length ? `Sinkron selesai dengan ${r.errors.length} masalah: ${r.errors[0]}` : `Sinkron selesai${parts.length ? `: ${parts.join(", ")}` : ", semua sudah sama"}`);
    if (progress) progress.textContent = r.errors.length ? r.errors.join(" · ") : "";
  } catch (err) {
    ctx.app.toast(String(err).replace(/^Error:\s*/, ""));
  } finally {
    off();
    if (main) await renderDriveState(main);
  }
}

/** Simpan API key dari form. */
export async function submitApiKey(form: HTMLFormElement, ctx: ModuleContext, rerender: () => void): Promise<void> {
  const provider = form.dataset.provider as ApiProvider;
  const input = form.querySelector<HTMLInputElement>("input[name=key]")!;
  try {
    await api.setKey(provider, input.value);
    input.value = "";
    ctx.app.toast("API key disimpan di Windows Credential Manager");
    rerender();
  } catch (err) {
    ctx.app.toast(String(err).replace(/^Error:\s*/, ""));
  }
}

/** Perubahan input di bagian-bagian ini. */
export function handleInput(t: HTMLInputElement & HTMLTextAreaElement): boolean {
  if (t.dataset.apiModel) {
    const p = t.dataset.apiModel as ApiProvider;
    settings.update((s) => (s.api.models[p] = t.value.trim()));
    return true;
  }
  if (t.dataset.apiField) {
    const f = t.dataset.apiField as "customName" | "customBaseUrl" | "system";
    settings.update((s) => (s.api[f] = f === "system" ? t.value : t.value.trim()));
    return true;
  }
  if (t.dataset.driveField === "clientId" || t.dataset.driveField === "clientSecret") {
    const f = t.dataset.driveField;
    settings.update((s) => (s.drive[f] = t.value.trim()));
    return true;
  }
  if (t.dataset.driveField === "auto") {
    settings.update((s) => (s.drive.auto = t.checked));
    return true;
  }
  if (t.dataset.aboutField === "autoUpdate") {
    settings.update((s) => (s.autoUpdate = t.checked));
    return true;
  }
  return false;
}
