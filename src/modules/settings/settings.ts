// Halaman Pengaturan: perilaku saat dibuka, profil, password & sesi, situs AI,
// zoom per situs, izin per situs, data situs, popup login, dan shortcut.

import { SITES, hostOf, normalizeUrl } from "../../config/sites";
import { ACTIONS, comboOf, conflicts, DEFAULT_KEYMAP, prettyCombo } from "../../core/keys";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { inTauri, native } from "../../core/native";
import { BUILTIN_PROFILES, settings, type Settings } from "../../core/settings";
import { escapeHtml, icons } from "../../ui/icons";
import { MODULES } from "../registry";
import { handleClick, handleInput, hydrate, renderAbout, renderApi, renderSync, submitApiKey } from "./extra";
import type { ModuleContext, ModuleDef, ModuleInstance } from "../types";

type SectionId = "umum" | "profil" | "password" | "situs" | "izin" | "data" | "shortcut" | "api" | "sync" | "cadangan" | "about";

const SECTIONS: [SectionId, string][] = [
  ["umum", "Umum"],
  ["profil", "Profil"],
  ["password", "Password & sesi"],
  ["situs", "Situs AI"],
  ["izin", "Izin situs"],
  ["data", "Data situs"],
  ["shortcut", "Shortcut"],
  ["api", "Chat API"],
  ["sync", "Sinkron Drive"],
  ["cadangan", "Ekspor & impor"],
  ["about", "Tentang"],
];

const PERMISSIONS: [string, string][] = [
  ["microphone", "Mikrofon"],
  ["camera", "Kamera"],
  ["notifications", "Notifikasi"],
  ["geolocation", "Lokasi"],
  ["clipboard-read", "Baca clipboard"],
  ["display-capture", "Rekam layar"],
];

const ZOOMS = [0.5, 0.6, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5];

const h = escapeHtml;
const newProfileId = () => crypto.randomUUID().replace(/-/g, "");

function create(root: HTMLElement, ctx: ModuleContext): ModuleInstance {
  let section: SectionId = ctx.getState<{ section?: SectionId }>()?.section ?? "umum";
  if (!SECTIONS.some(([id]) => id === section)) section = "umum";
  let dataProfile = ctx.app.windowProfile();
  let selfUpdate = false;
  let recording: { action: string; button: HTMLElement; first: string | null; timer?: number } | null = null;

  const update = (fn: (s: Settings) => void, rerender = false) => {
    selfUpdate = true;
    settings.update(fn);
    selfUpdate = false;
    if (rerender) renderMain();
  };

  root.innerHTML = `
    <div class="settings">
      <nav class="st-nav">${SECTIONS.map(([id, label]) => `<button data-section="${id}">${label}</button>`).join("")}</nav>
      <div class="st-main"></div>
    </div>`;
  const main = root.querySelector<HTMLElement>(".st-main")!;

  root.querySelector(".st-nav")!.addEventListener("click", (e) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-section]")?.dataset.section as SectionId | undefined;
    if (!id) return;
    section = id;
    ctx.setState({ section });
    renderMain();
  });

  // ------------------------------------------------------------------ rendering
  function renderMain(): void {
    stopRecording();
    root.querySelectorAll<HTMLElement>(".st-nav button").forEach((b) => b.classList.toggle("active", b.dataset.section === section));
    const s = settings.current;
    const html: Record<SectionId, () => string> = {
      umum: () => renderUmum(s),
      profil: () => renderProfil(s),
      password: () => renderPassword(s),
      situs: () => renderSitus(s),
      izin: () => renderIzin(s),
      data: () => renderData(s),
      shortcut: () => renderShortcut(s),
      cadangan: () => renderCadangan(),
      api: () => renderApi(s),
      sync: () => renderSync(s),
      about: () => renderAbout(s),
    };
    main.innerHTML = html[section]();
    main.scrollTop = 0;
    void hydrate(section, main);
  }

  const startOptions = (selected: string) => {
    const opts = [
      ...settings.current.sites.map((s) => [s.id, s.name]),
      ...MODULES.filter((m) => m.id !== "settings").map((m) => [`module:${m.id}`, m.name]),
      ["", "Panel kosong"],
    ];
    return opts.map(([v, l]) => `<option value="${h(v)}"${v === selected ? " selected" : ""}>${h(l)}</option>`).join("");
  };

  const zoomOpts = (cur: number) =>
    ZOOMS.map((v) => `<option value="${v}"${Math.abs(v - cur) < 0.001 ? " selected" : ""}>${Math.round(v * 100)}%</option>`).join("");

  function renderUmum(s: Settings): string {
    return `
      <h2>Umum</h2>
      <section class="st-card">
        <h3>Saat app dibuka</h3>
        <label class="st-radio"><input type="radio" name="startup" value="restore"${s.startup === "restore" ? " checked" : ""}/> <span><b>Lanjutkan sesi terakhir</b><br><span class="muted">Semua jendela dan panel dibuka lagi seperti saat ditutup.</span></span></label>
        <label class="st-radio"><input type="radio" name="startup" value="clean"${s.startup === "clean" ? " checked" : ""}/> <span><b>Mulai bersih</b><br><span class="muted">Satu jendela baru dengan panel awal di bawah. Login tetap tersimpan.</span></span></label>
      </section>
      <section class="st-card">
        <h3>Panel awal</h3>
        <p class="muted">Dipakai saat mulai bersih dan saat membuka jendela baru.</p>
        <div class="st-list">${s.startPanes
          .map(
            (spec, i) => `<div class="st-row"><span class="st-idx">${i + 1}</span><select data-start="${i}">${startOptions(spec)}</select>
            <button class="icon-btn" data-act="start-remove" data-i="${i}" title="Hapus">${icons.close}</button></div>`
          )
          .join("")}</div>
        ${s.startPanes.length < 6 ? `<button class="btn" data-act="start-add">${icons.plus}Tambah panel</button>` : ""}
      </section>
      <section class="st-card">
        <h3>Zoom halaman otomatis</h3>
        <div class="st-row"><span class="st-klabel">Saat hanya satu panel tampil (termasuk mode fokus)</span>
          <select data-autozoom="single">${zoomOpts(s.autoZoom.single)}</select></div>
        <div class="st-row"><span class="st-klabel">Saat layar terbagi (2 panel atau lebih)</span>
          <select data-autozoom="split">${zoomOpts(s.autoZoom.split)}</select></div>
        <p class="muted">Zoom berganti otomatis saat kamu membagi layar atau menutup panel lain. ${
          ctx.app.hint("page-zoom-in") ? `${h(ctx.app.hint("page-zoom-in"))} / ${h(ctx.app.hint("page-zoom-out"))} mengubah zoom satu panel untuk sementara, dan kembali otomatis saat layout berubah.` : ""
        }</p>
      </section>
      <section class="st-card">
        <h3>Popup &amp; link baru</h3>
        <select data-field="popups">
          <option value="auto"${s.popups === "auto" ? " selected" : ""}>Otomatis — popup login di dalam app, link biasa di browser default</option>
          <option value="app"${s.popups === "app" ? " selected" : ""}>Semua dibuka sebagai jendela di dalam app</option>
          <option value="browser"${s.popups === "browser" ? " selected" : ""}>Semua dibuka di browser default</option>
        </select>
        <p class="muted">"Continue with Google" di Claude dan situs lain biasanya membuka popup. Supaya login tersimpan di profil app, popup login harus dibuka di dalam app.</p>
      </section>`;
  }

  function profileRow(p: { id: string; name: string; color: string }, editable: boolean, s: Settings): string {
    const isDefault = s.defaultProfile === p.id;
    const isWindow = ctx.app.windowProfile() === p.id;
    return `<div class="st-row st-profile" data-profile="${h(p.id)}">
      ${editable ? `<input type="color" value="${h(p.color)}" data-pfield="color"/>` : `<span class="dot big" style="background:${p.color}"></span>`}
      ${editable ? `<input type="text" value="${h(p.name)}" data-pfield="name"/>` : `<span class="st-name">${h(p.name)}</span>`}
      <span class="st-tags">${isDefault ? '<span class="tag">default</span>' : ""}${isWindow ? '<span class="tag accent">jendela ini</span>' : ""}</span>
      <span class="spacer"></span>
      ${!isWindow ? `<button class="btn" data-act="profile-use" title="Pakai sebagai profil jendela ini">Pakai di jendela ini</button>` : ""}
      <button class="btn" data-act="profile-window" title="Buka jendela baru dengan profil ini">Jendela baru</button>
      ${!isDefault && p.id !== "incognito" ? `<button class="btn" data-act="profile-default">Jadikan default</button>` : ""}
      ${editable && p.id !== "default" ? `<button class="icon-btn danger" data-act="profile-remove" title="Hapus profil">${icons.trash}</button>` : ""}
    </div>`;
  }

  function renderProfil(s: Settings): string {
    return `
      <h2>Profil</h2>
      <p class="muted">Tiap profil punya cookie, login, password tersimpan, dan cache sendiri, mirip profil di Chrome atau Edge. Profil default jendela bisa diganti, dan tiap panel bisa memakai profil lain lewat <b>${h(ctx.app.hint("palette") || "Command palette")} → Pakai profil … di panel ini</b>.</p>
      <section class="st-card">
        <h3>Profil kamu</h3>
        <div class="st-list">${s.profiles.map((p) => profileRow(p, true, s)).join("")}</div>
        <form class="st-inline" data-form="profile-add"><input type="text" placeholder="Nama profil baru, misalnya Kerja" required/><button class="btn primary">${icons.plus}Tambah profil</button></form>
      </section>
      <section class="st-card">
        <h3>Profil bawaan</h3>
        <div class="st-list">${BUILTIN_PROFILES.map((p) => profileRow(p, false, s)).join("")}</div>
        <p class="muted"><b>Tamu</b>: login bertahan selama app terbuka, lalu dihapus saat app dibuka lagi. <b>InPrivate</b>: tidak ada yang disimpan sama sekali, dan jendelanya tidak dipulihkan.</p>
      </section>
      <section class="st-card">
        <h3>Login dengan akun Google</h3>
        <p class="muted">Login Google sekali di satu panel (misalnya buka <code>accounts.google.com</code> di panel kosong). Setelah itu, tombol "Sign in with Google" di situs lain <b>dalam profil yang sama</b> biasanya langsung jalan. Kalau Google menolak dengan pesan "This browser or app may not be secure", berarti Google memblokir login dari browser di dalam aplikasi. Pakai login email di situs itu.</p>
      </section>`;
  }

  function renderPassword(s: Settings): string {
    return `
      <h2>Password &amp; sesi</h2>
      <section class="st-card">
        <h3>Simpan password</h3>
        <p class="muted">Kalau aktif, WebView2 menawarkan "Simpan password?" setelah kamu login, dan mengisinya otomatis lain kali. Password disimpan terenkripsi oleh Windows di dalam data profil, sama seperti di Edge.</p>
        <div class="st-list">${s.profiles
          .map(
            (p) => `<label class="st-row st-check" data-profile="${h(p.id)}"><input type="checkbox" data-pfield="passwordSave"${p.passwordSave ? " checked" : ""}/>
            <span class="dot" style="background:${p.color}"></span>${h(p.name)}</label>`
          )
          .join("")}</div>
        <p class="muted">Daftar password tersimpan belum bisa dilihat atau diedit satu per satu dari app (WebView2 belum menyediakan fiturnya). Untuk menghapus semuanya, pakai "Hapus semua data profil" di bawah.</p>
      </section>
      <section class="st-card">
        <h3>Sesi login</h3>
        <p class="muted">Login (cookie) selalu tersimpan per profil dan tetap ada walau app ditutup, kecuali di profil Tamu dan InPrivate. Untuk logout dari satu situs saja, pakai <b>Data situs</b>.</p>
        <div class="st-list">${s.profiles
          .map(
            (p) => `<div class="st-row" data-profile="${h(p.id)}"><span class="dot" style="background:${p.color}"></span>${h(p.name)}<span class="spacer"></span>
            <button class="btn danger" data-act="profile-clear">Hapus semua data profil</button></div>`
          )
          .join("")}</div>
        <p class="muted">Menghapus data profil = logout dari semua situs, menghapus cache, password tersimpan, dan izin situs di profil itu. Supaya bisa dijalankan, minimal satu panel AI yang memakai profil itu sedang terbuka (kecuali profil tambahan).</p>
      </section>`;
  }

  function renderSitus(s: Settings): string {
    return `
      <h2>Situs AI</h2>
      <p class="muted">Situs yang muncul di panel kosong dan di Ctrl+K. Urutan di sini = urutan tampil.</p>
      <section class="st-card">
        <div class="st-list">${s.sites
          .map(
            (site, i) => `<div class="st-row st-site" data-site="${i}">
              <input type="color" value="${h(site.color)}" data-sfield="color"/>
              <input type="text" value="${h(site.name)}" data-sfield="name" class="w-name"/>
              <input type="text" value="${h(site.url)}" data-sfield="url" class="w-url" spellcheck="false"/>
              <button class="icon-btn" data-act="site-up" title="Naikkan">${icons.up}</button>
              <button class="icon-btn" data-act="site-down" title="Turunkan">${icons.down}</button>
              <button class="icon-btn danger" data-act="site-remove" title="Hapus">${icons.trash}</button>
            </div>`
          )
          .join("")}</div>
        <form class="st-inline" data-form="site-add">
          <input type="text" name="name" placeholder="Nama, misalnya NotebookLM" required class="w-name"/>
          <input type="text" name="url" placeholder="URL, misalnya notebooklm.google.com" required class="w-url" spellcheck="false"/>
          <button class="btn primary">${icons.plus}Tambah</button>
        </form>
        <button class="btn" data-act="sites-reset">Kembalikan daftar bawaan</button>
      </section>`;
  }

  const knownHosts = (s: Settings, extra: string[] = []) => {
    const set = new Set<string>([...ctx.app.listWebPanes().map((p) => p.host), ...extra]);
    s.sites.forEach((site) => set.add(hostOf(site.url)));
    return [...set].filter(Boolean).sort();
  };

  function renderIzin(s: Settings): string {
    const hosts = knownHosts(s, Object.keys(s.permissions));
    const stateSel = (host: string, kind: string) => {
      const v: string = s.permissions[host]?.[kind] ?? "";
      return `<select data-perm="${kind}" class="perm-${v || "ask"}">
        <option value=""${v === "" ? " selected" : ""}>Tanya</option>
        <option value="allow"${v === "allow" ? " selected" : ""}>Izinkan</option>
        <option value="deny"${v === "deny" ? " selected" : ""}>Tolak</option></select>`;
    };
    return `
      <h2>Izin situs</h2>
      <p class="muted">"Tanya" memakai pertanyaan bawaan WebView2. Kalau sebelumnya kamu sudah menjawab pertanyaan itu, jawabanmu disimpan di profil, jadi aturan di sini baru berlaku setelah data profil dihapus.</p>
      <section class="st-card st-table-wrap">
        <table class="st-table">
          <thead><tr><th>Situs</th>${PERMISSIONS.map(([, l]) => `<th>${l}</th>`).join("")}</tr></thead>
          <tbody>${hosts
            .map((host) => `<tr data-host="${h(host)}"><td class="st-host">${h(host)}</td>${PERMISSIONS.map(([k]) => `<td>${stateSel(host, k)}</td>`).join("")}</tr>`)
            .join("")}</tbody>
        </table>
        <form class="st-inline" data-form="host-add"><input type="text" placeholder="Tambah situs, misalnya meet.google.com" required spellcheck="false"/><button class="btn">${icons.plus}Tambah</button></form>
      </section>`;
  }

  function renderData(s: Settings): string {
    const open = new Set(ctx.app.listWebPanes().filter((p) => p.profile === dataProfile).map((p) => p.host));
    const profileOpts = settings
      .allProfiles()
      .filter((p) => p.id !== "incognito")
      .map((p) => `<option value="${h(p.id)}"${p.id === dataProfile ? " selected" : ""}>${h(p.name)}</option>`)
      .join("");
    return `
      <h2>Data situs</h2>
      <p class="muted">Hapus cookie = logout dari situs itu di profil yang dipilih. Panel situs itu dimuat ulang setelahnya. Situs yang ditambahkan di <b>Situs AI</b> otomatis muncul di sini.</p>
      <section class="st-card">
        <div class="st-row"><span class="st-klabel">Profil</span><select data-field="data-profile">${profileOpts}</select></div>
        <div class="st-list">${knownHosts(s)
          .map(
            (host) => `<div class="st-row" data-host="${h(host)}" data-profile="${h(dataProfile)}">
              <span class="st-host">${h(host)}</span>${open.has(host) ? '<span class="tag accent">terbuka</span>' : ""}<span class="spacer"></span>
              <button class="btn danger" data-act="cookies-clear">Hapus cookie (logout)</button></div>`
          )
          .join("")}</div>
        <form class="st-inline" data-form="cookies-clear">
          <input type="text" name="host" placeholder="Situs lain, misalnya accounts.google.com" required spellcheck="false"/>
          <button class="btn danger">Hapus cookie</button>
        </form>
        <p class="muted">Perlu minimal satu panel AI dengan profil ini sedang terbuka (di jendela mana pun).</p>
      </section>`;
  }

  function renderCadangan(): string {
    return `
      <h2>Ekspor &amp; impor</h2>
      <p class="muted">Untuk pindah komputer, atau mencadangkan pengaturan sebelum mencoba-coba.</p>
      <section class="st-card">
        <h3>Ekspor</h3>
        <p class="muted">Yang ikut: daftar profil (nama &amp; warna), situs AI, izin situs, zoom otomatis, shortcut, pertanyaan buatan sendiri, model Chat API, dan pengaturan lain. <b>Login, cookie, password, API key, dan akun Google Drive tidak ikut</b>, karena dienkripsi oleh Windows dan hanya bisa dibuka di komputer ini.</p>
        <label class="st-row st-check"><input type="checkbox" data-export-ws checked/> Sertakan workspace bernama</label>
        <button class="btn primary" data-act="export-settings">Ekspor ke file…</button>
      </section>
      <section class="st-card">
        <h3>Impor</h3>
        <p class="muted">Pengaturan sekarang akan <b>diganti</b> dengan isi file. Workspace bernama dengan nama yang sama akan ditimpa.</p>
        <button class="btn" data-act="import-settings">Impor dari file…</button>
      </section>
      <section class="st-card">
        <h3>Folder data</h3>
        <p class="muted">Catatan, sesi riset, analisis, dan workspace disimpan sebagai file biasa di <code>Documents\\Brainstorm AI</code>. Folder ini bisa langsung dicadangkan, misalnya lewat Google Drive for desktop.</p>
        <button class="btn" data-act="open-data">Buka folder data</button>
      </section>`;
  }

  async function exportSettings(): Promise<void> {
    if (!inTauri) return ctx.app.toast("Ekspor hanya tersedia di aplikasi desktop");
    const withWs = root.querySelector<HTMLInputElement>("[data-export-ws]")?.checked ?? true;
    const workspaces: { file: string; content: unknown }[] = [];
    if (withWs) {
      for (const meta of await ctx.storage.list("workspaces")) {
        try {
          workspaces.push({ file: meta.name, content: JSON.parse(await ctx.storage.read("workspaces", meta.name)) });
        } catch {
          /* lewati file rusak */
        }
      }
    }
    const date = new Date().toISOString().slice(0, 10);
    const path = await saveDialog({ defaultPath: `brainstorm-ai-pengaturan-${date}.json`, filters: [{ name: "JSON", extensions: ["json"] }] });
    if (!path) return;
    // Data akun Google Drive (email, client secret) tidak ikut diekspor.
    const exported = { ...settings.current, drive: { ...settings.current.drive, clientSecret: "", account: "", lastSync: 0 } };
    const data = { app: "brainstorm-ai", format: 1, exportedAt: new Date().toISOString(), settings: exported, workspaces };
    try {
      await native.writeJsonFile(path, JSON.stringify(data, null, 2));
      ctx.app.toast("Pengaturan diekspor");
    } catch (err) {
      ctx.app.toast(String(err));
    }
  }

  async function importSettings(): Promise<void> {
    if (!inTauri) return ctx.app.toast("Impor hanya tersedia di aplikasi desktop");
    const path = await openDialog({ multiple: false, directory: false, filters: [{ name: "JSON", extensions: ["json"] }] });
    if (!path || Array.isArray(path)) return;
    try {
      const data = JSON.parse(await native.readJsonFile(path));
      if (data?.app !== "brainstorm-ai" || typeof data.settings !== "object") throw new Error("Ini bukan file ekspor Brainstorm AI.");
      const wsCount = Array.isArray(data.workspaces) ? data.workspaces.length : 0;
      if (!confirm(`Ganti pengaturan sekarang dengan isi file ini${wsCount ? ` dan impor ${wsCount} workspace` : ""}?`)) return;
      for (const w of data.workspaces ?? []) {
        const file = String(w.file ?? "");
        if (/^[a-z0-9-]+\.json$/.test(file)) await ctx.storage.write("workspaces", file, JSON.stringify(w.content, null, 2));
      }
      update((s) => {
        const incoming = data.settings as Partial<Settings>;
        const keepDrive = s.drive;
        Object.assign(s, incoming);
        s.drive = { ...keepDrive, clientId: incoming.drive?.clientId || keepDrive.clientId, auto: incoming.drive?.auto ?? keepDrive.auto };
      }, true);
      await settings.saveNow();
      ctx.app.toast("Pengaturan diimpor");
    } catch (err) {
      ctx.app.toast(err instanceof Error ? err.message : String(err));
    }
  }

  function renderShortcut(s: Settings): string {
    const bad = conflicts(s.keymap);
    const badActions = new Set([...bad.values()].flat());
    const groups = [...new Set(ACTIONS.map((a) => a.group))];
    return `
      <h2>Shortcut</h2>
      <p class="muted">Klik <b>+</b> lalu tekan kombinasi tombol. Tekan tombol yang sama dua kali dengan cepat untuk membuat shortcut tombol ganda (misalnya Esc Esc). Shortcut di grup <b>Mode navigasi</b> hanya aktif setelah masuk mode navigasi, jadi boleh memakai tombol tunggal seperti H, J, K, L.</p>
      ${bad.size ? `<p class="st-warn">Ada shortcut yang dipakai lebih dari satu aksi (ditandai merah).</p>` : ""}
      ${groups
        .map(
          (g) => `<section class="st-card"><h3>${g}</h3><div class="st-list">${ACTIONS.filter((a) => a.group === g)
            .map(
              (a) => `<div class="st-row st-key" data-action="${a.id}"><span class="st-klabel">${h(a.label)}</span><span class="spacer"></span>
              <span class="chips">${(s.keymap[a.id] ?? [])
                .map((c, i) => `<span class="chip${badActions.has(a.id) && [...bad].some(([k, v]) => v.includes(a.id) && k.endsWith(`|${c}`)) ? " bad" : ""}">${h(prettyCombo(c))}<button data-act="key-remove" data-i="${i}" title="Hapus">×</button></span>`)
                .join("")}</span>
              <button class="btn small" data-act="key-record">+</button>
              <button class="icon-btn" data-act="key-reset" title="Kembalikan default">${icons.reload}</button></div>`
            )
            .join("")}</div></section>`
        )
        .join("")}
      <button class="btn" data-act="keys-reset-all">Kembalikan semua shortcut ke default</button>`;
  }

  // ------------------------------------------------------------------ events
  const profileIdOf = (t: HTMLElement) => t.closest<HTMLElement>("[data-profile]")?.dataset.profile ?? "";
  const hostOfRow = (t: HTMLElement) => t.closest<HTMLElement>("[data-host]")?.dataset.host ?? "";

  main.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement & HTMLSelectElement;
    if (handleInput(e.target as HTMLInputElement & HTMLTextAreaElement)) return;
    if (t.name === "startup") return update((s) => (s.startup = t.value as Settings["startup"]));
    if (t.dataset.start !== undefined) return update((s) => (s.startPanes[Number(t.dataset.start)] = t.value));
    if (t.dataset.field === "popups") return update((s) => (s.popups = t.value as Settings["popups"]));
    if (t.dataset.pfield) {
      const id = profileIdOf(t);
      return update((s) => {
        const p = s.profiles.find((x) => x.id === id);
        if (!p) return;
        if (t.dataset.pfield === "passwordSave") p.passwordSave = t.checked;
        else if (t.dataset.pfield === "name") p.name = t.value.trim() || p.name;
        else if (t.dataset.pfield === "color") p.color = t.value;
      });
    }
    if (t.dataset.sfield) {
      const i = Number(t.closest<HTMLElement>("[data-site]")!.dataset.site);
      return update((s) => {
        const site = s.sites[i];
        if (t.dataset.sfield === "url") {
          const url = normalizeUrl(t.value);
          if (url) site.url = url;
          else t.classList.add("invalid");
        } else if (t.dataset.sfield === "name") site.name = t.value.trim() || site.name;
        else if (t.dataset.sfield === "color") site.color = t.value;
      });
    }
    if (t.dataset.autozoom) {
      const key = t.dataset.autozoom as "single" | "split";
      return update((s) => (s.autoZoom[key] = Number(t.value)));
    }
    if (t.dataset.field === "data-profile") {
      dataProfile = t.value;
      return renderMain();
    }
    if (t.dataset.perm) {
      const host = hostOfRow(t);
      const kind = t.dataset.perm;
      t.className = `perm-${t.value || "ask"}`;
      return update((s) => {
        const map = { ...(s.permissions[host] ?? {}) };
        if (t.value) map[kind] = t.value as "allow" | "deny";
        else delete map[kind];
        if (Object.keys(map).length) s.permissions[host] = map;
        else delete s.permissions[host];
      });
    }
  });

  main.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const input = form.querySelector("input") as HTMLInputElement;
    switch (form.dataset.form) {
      case "api-key":
        return submitApiKey(form, ctx, renderMain);
      case "profile-add": {
        const name = input.value.trim();
        if (!name) return;
        const palette = ["#f59e0b", "#22c55e", "#ec4899", "#06b6d4", "#a855f7", "#ef4444"];
        update((s) => s.profiles.push({ id: newProfileId(), name, color: palette[s.profiles.length % palette.length], passwordSave: true }), true);
        return;
      }
      case "site-add": {
        const fd = new FormData(form);
        const url = normalizeUrl(String(fd.get("url") ?? ""));
        const name = String(fd.get("name") ?? "").trim();
        if (!url || !name) return ctx.app.toast("URL tidak valid");
        update((s) => s.sites.push({ id: `site-${Date.now().toString(36)}`, name, url, color: "#8b9099" }), true);
        return;
      }
      case "host-add": {
        const host = hostOf(normalizeUrl(input.value) ?? "");
        if (!host) return ctx.app.toast("Situs tidak valid");
        update((s) => (s.permissions[host] = s.permissions[host] ?? {}), true);
        return;
      }
      case "cookies-clear": {
        const fd = new FormData(form);
        const host = hostOf(normalizeUrl(String(fd.get("host") ?? "")) ?? "");
        if (!host) return ctx.app.toast("Situs tidak valid");
        await clearCookies(host, dataProfile);
        return;
      }
    }
  });

  async function clearCookies(host: string, profile: string): Promise<void> {
    if (!confirm(`Hapus cookie ${host} di profil ${settings.profile(profile).name}? Kamu akan logout dari situs itu.`)) return;
    try {
      const n = await native.clearSiteCookies(host, profile);
      ctx.app.toast(`${n ?? 0} cookie ${host} dihapus`);
      ctx.app.reloadPanesWithProfile(profile);
    } catch (err) {
      ctx.app.toast(String(err));
    }
  }

  main.addEventListener("click", async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!btn) return;
    const act = btn.dataset.act!;
    const pid = profileIdOf(btn);
    if (await handleClick(act, btn, main, ctx, renderMain)) return;

    switch (act) {
      case "export-settings":
        return exportSettings();
      case "import-settings":
        return importSettings();
      case "open-data":
        return void ctx.storage.openDataDir();
      case "start-add":
        return update((s) => s.startPanes.push(s.sites[0]?.id ?? ""), true);
      case "start-remove":
        return update((s) => s.startPanes.splice(Number(btn.dataset.i), 1), true);
      case "profile-use":
        ctx.app.setWindowProfile(pid);
        return renderMain();
      case "profile-window":
        void native.newWindow(pid);
        return;
      case "profile-default":
        return update((s) => (s.defaultProfile = pid), true);
      case "profile-remove": {
        const p = settings.profile(pid);
        if (!confirm(`Hapus profil "${p.name}" beserta semua login, password, dan datanya?`)) return;
        try {
          await native.removeProfile(pid);
        } catch (err) {
          // Profil yang belum pernah dipakai belum punya data; tetap boleh dihapus dari daftar.
          if (String(err).includes("masih dipakai")) return ctx.app.toast(String(err));
        }
        if (ctx.app.windowProfile() === pid) ctx.app.setWindowProfile("default");
        return update((s) => {
          s.profiles = s.profiles.filter((x) => x.id !== pid);
          if (s.defaultProfile === pid) s.defaultProfile = "default";
        }, true);
      }
      case "profile-clear": {
        const p = settings.profile(pid);
        if (!confirm(`Hapus SEMUA data profil "${p.name}"? Kamu akan logout dari semua situs, dan password tersimpan ikut terhapus.`)) return;
        try {
          await native.clearProfileData(pid);
          ctx.app.toast(`Data profil ${p.name} dihapus`);
          ctx.app.reloadPanesWithProfile(pid);
        } catch (err) {
          ctx.app.toast(String(err));
        }
        return;
      }
      case "site-up":
      case "site-down": {
        const i = Number(btn.closest<HTMLElement>("[data-site]")!.dataset.site);
        const j = act === "site-up" ? i - 1 : i + 1;
        return update((s) => {
          if (j < 0 || j >= s.sites.length) return;
          [s.sites[i], s.sites[j]] = [s.sites[j], s.sites[i]];
        }, true);
      }
      case "site-remove": {
        const i = Number(btn.closest<HTMLElement>("[data-site]")!.dataset.site);
        return update((s) => s.sites.splice(i, 1), true);
      }
      case "sites-reset":
        if (!confirm("Kembalikan daftar situs ke bawaan?")) return;
        return update((s) => (s.sites = settingsDefaultSites()), true);
      case "cookies-clear":
        return clearCookies(hostOfRow(btn), pid);
      case "key-remove": {
        const action = btn.closest<HTMLElement>("[data-action]")!.dataset.action!;
        return update((s) => s.keymap[action]?.splice(Number(btn.dataset.i), 1), true);
      }
      case "key-reset": {
        const action = btn.closest<HTMLElement>("[data-action]")!.dataset.action!;
        return update((s) => (s.keymap[action] = [...(DEFAULT_KEYMAP[action] ?? [])]), true);
      }
      case "keys-reset-all":
        if (!confirm("Kembalikan semua shortcut ke default?")) return;
        return update((s) => (s.keymap = structuredClone(DEFAULT_KEYMAP)), true);
      case "key-record": {
        const action = btn.closest<HTMLElement>("[data-action]")!.dataset.action!;
        if (recording?.button === btn) return stopRecording();
        startRecording(action, btn);
        return;
      }
    }
  });

  // ------------------------------------------------------------------ rekam shortcut
  function setRecordingFlag(on: boolean): void {
    (window as unknown as { __babRecording?: boolean }).__babRecording = on;
  }

  function startRecording(action: string, button: HTMLElement): void {
    stopRecording();
    recording = { action, button, first: null };
    button.textContent = "Tekan tombol…";
    button.classList.add("recording");
    setRecordingFlag(true);
    window.addEventListener("keydown", onRecordKey, true);
  }

  function stopRecording(): void {
    if (!recording) return;
    window.clearTimeout(recording.timer);
    recording.button.textContent = "+";
    recording.button.classList.remove("recording");
    recording = null;
    setRecordingFlag(false);
    window.removeEventListener("keydown", onRecordKey, true);
  }

  function commit(combo: string): void {
    if (!recording) return;
    const action = recording.action;
    stopRecording();
    update((s) => {
      const list = s.keymap[action] ?? (s.keymap[action] = []);
      if (!list.includes(combo)) list.push(combo);
    }, true);
  }

  function onRecordKey(e: KeyboardEvent): void {
    if (!recording) return;
    const combo = comboOf(e);
    if (!combo) return; // baru tombol modifier
    e.preventDefault();
    e.stopPropagation();
    if (recording.first === combo) return commit(`${combo} ${combo}`);
    recording.first = combo;
    recording.button.textContent = prettyCombo(combo) + " …";
    window.clearTimeout(recording.timer);
    recording.timer = window.setTimeout(() => commit(combo), 500);
  }

  const unsubscribe = settings.subscribe(() => {
    if (!selfUpdate) renderMain();
  });

  renderMain();

  return {
    destroy: () => {
      stopRecording();
      unsubscribe();
    },
    onPanesChanged: () => {
      if (section === "data" || section === "izin") {
        const active = document.activeElement;
        if (!active || !main.contains(active)) renderMain();
      }
    },
  };
}

function settingsDefaultSites() {
  return structuredClone(SITES);
}

export const settingsModule: ModuleDef = {
  id: "settings",
  name: "Pengaturan",
  description: "Profil, password, situs, izin, zoom, dan shortcut",
  icon: icons.gear,
  create,
};
