import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";

import { hostOf, normalizeUrl } from "../config/sites";
import { ACTIONS, hintFor, KeyMatcher } from "../core/keys";
import { equalize, newId, paneOrder, presetLayout, PRESETS, removePane, splitPane, swapPanes } from "../core/layout";
import { current, inTauri, native, storage, type Bounds } from "../core/native";
import { settings } from "../core/settings";
import type { LayoutNode, Pane, PaneContent, Workspace } from "../core/types";
import { MODULES, moduleById } from "../modules/registry";
import type { AppApi, ModuleContext, ModuleInstance, WebPaneInfo } from "../modules/types";
import { openChooser, promptText, quickKey, type ChooserItem } from "./chooser";
import { el, escapeHtml, icons } from "./icons";
import { renderLauncher, type LaunchChoice, type QuickItem } from "./launcher";
import { Palette, type Command } from "./palette";
import { toast } from "./toast";

interface PaneView {
  root: HTMLElement;
  header: HTMLElement;
  body: HTMLElement;
  mountedKey: string;
  module?: ModuleInstance;
}

/** Status child webview (panel AI) di sisi native. */
interface NativeState {
  created: boolean;
  visible: boolean;
  bounds: string;
  url: string;
  zoom: number;
  queue: Promise<unknown>;
}

type Dir = "left" | "right" | "up" | "down";

/** Workspace bernama yang disimpan di Documents\Brainstorm AI\workspaces. */
interface SavedWorkspace {
  file: string;
  name: string;
  savedAt: number;
  workspace: Workspace;
}

function slugFile(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "workspace"}.json`;
}

/** Salinan workspace dengan id panel baru, supaya bisa dibuka di beberapa jendela sekaligus. */
function remapIds(ws: Workspace): Workspace {
  const map = new Map(Object.keys(ws.panes).map((id) => [id, newId()]));
  const remap = (n: LayoutNode): LayoutNode =>
    n.type === "pane" ? { type: "pane", paneId: map.get(n.paneId)! } : { ...n, children: n.children.map(remap) };
  return {
    ...ws,
    layout: remap(ws.layout),
    panes: Object.fromEntries(Object.values(ws.panes).map((p) => [map.get(p.id)!, { ...structuredClone(p), id: map.get(p.id)! }])),
    activePaneId: map.get(ws.activePaneId) ?? map.values().next().value!,
    zoomedPaneId: ws.zoomedPaneId ? map.get(ws.zoomedPaneId) ?? null : null,
    previousLayouts: undefined,
  };
}

const ZOOM_STEPS = [0.5, 0.6, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

/** Isi panel dari "spec": id situs, "module:<id>", atau "" (panel kosong). */
function contentFromSpec(spec: string): PaneContent {
  if (spec.startsWith("module:")) return { kind: "module", moduleId: spec.slice(7) };
  const s = settings.site(spec);
  return s ? { kind: "web", siteId: s.id, url: s.url, title: s.name } : { kind: "empty" };
}

/** Daftar "isi cepat": situs AI, lalu modul, lalu panel kosong. Nomornya mengikuti urutan di Pengaturan → Situs AI. */
export function quickItems(): QuickItem[] {
  const items: QuickItem[] = [
    ...settings.current.sites.map((s) => ({ spec: s.id, label: s.name, color: s.color, note: s.note, kind: "site" as const })),
    ...MODULES.map((m) => ({ spec: `module:${m.id}`, label: m.name, icon: m.icon, kind: "module" as const })),
    { spec: "", label: "Panel kosong", kind: "empty" as const },
  ];
  return items.map((it, i) => ({ ...it, key: quickKey(i) }));
}

export function defaultWorkspace(profile: string): Workspace {
  const specs = settings.current.startPanes.slice(0, 6);
  if (specs.length === 0) specs.push("");
  const ids = specs.map(() => newId());
  const panes: Record<string, Pane> = {};
  ids.forEach((id, i) => (panes[id] = { id, content: contentFromSpec(specs[i]) }));
  return { version: 1, layout: presetLayout(ids.length, ids), panes, activePaneId: ids[0], zoomedPaneId: null, profile };
}

export class App {
  private views = new Map<string, PaneView>();
  private nat = new Map<string, NativeState>();
  private area: HTMLElement;
  private status: HTMLElement;
  private profileChip: HTMLElement;
  private palette: Palette;
  private matcher = new KeyMatcher(settings.current.keymap);
  private nav = false;
  private overlay = false;
  private dragging = false;
  private syncQueued = false;
  private saveTimer: number | undefined;
  private resizeObs: ResizeObserver;
  /** Zoom manual per panel (Ctrl+= / Ctrl+-). Dihapus saat layout berganti antara satu panel ↔ terbagi. */
  private manualZoom = new Map<string, number>();
  private zoomMode: "single" | "split" | "" = "";
  /** Nomor permintaan fokus terakhir: hanya permintaan terbaru yang dijalankan. */
  private focusSeq = 0;
  private savedWorkspaces: SavedWorkspace[] = [];
  private lastFocusAt = 0;

  constructor(private root: HTMLElement, private ws: Workspace) {
    ws.profile = current.profile;
    root.innerHTML = "";
    root.appendChild(this.buildTitlebar());
    this.area = el("main", { class: "area" });
    root.appendChild(this.area);
    this.status = root.querySelector(".tb-status")!;
    this.profileChip = root.querySelector(".tb-profile")!;

    this.palette = new Palette(
      (q) => this.commands(q),
      (open, willRun) => this.setOverlay(open, !willRun),
      () => this.applyFocus()
    );

    this.resizeObs = new ResizeObserver(() => this.scheduleSync());
    this.resizeObs.observe(this.area);
    window.addEventListener("resize", () => this.scheduleSync());
    window.addEventListener("beforeunload", () => this.saveNow());
    document.addEventListener("keydown", (e) => this.onKeydown(e), true);

    settings.subscribe(() => {
      this.matcher.keymap = settings.current.keymap;
      this.render();
    });

    if (inTauri) {
      // Saat kembali ke app (Alt+Tab, klik taskbar), pastikan keyboard masuk ke panel aktif yang terlihat.
      void getCurrentWindow().onFocusChanged(({ payload: focused }) => {
        if (focused && Date.now() - this.lastFocusAt > 600) this.applyFocus();
      });
      void listen<{ window: string; pane: string; action: string }>("pane-signal", (ev) => {
        if (ev.payload.window === current.window) this.runAction(ev.payload.action, ev.payload.pane);
      });
      void listen<{ window: string; pane: string; url: string }>("pane-loaded", (ev) => {
        if (ev.payload.window === current.window) this.onPaneLoaded(ev.payload.pane, ev.payload.url);
      });
    }

    this.render();
    void this.refreshSaved();
  }

  /** Shortcut aktif untuk sebuah aksi (mengikuti Pengaturan → Shortcut). */
  private hint(action: string, all = false): string {
    return hintFor(settings.current.keymap, action, all);
  }

  // ------------------------------------------------------------------ keyboard
  private onKeydown(e: KeyboardEvent): void {
    if ((window as unknown as { __babRecording?: boolean }).__babRecording) return;
    const action = this.matcher.match(e, this.nav);
    if (this.palette.isOpen || this.overlay) {
      if (action === "palette" && this.palette.isOpen) {
        e.preventDefault();
        this.palette.close();
      }
      return;
    }
    if (action) {
      e.preventDefault();
      e.stopPropagation();
      this.runAction(action);
      return;
    }
    const typing = (e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable]");
    // Panel kosong aktif: tombol cepat (1–9, 0, A–Z) langsung mengisi panel.
    if (!this.nav && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
      const pane = this.ws.panes[this.ws.activePaneId];
      if (pane?.content.kind === "empty") {
        const item = quickItems().find((i) => i.key === e.key.toUpperCase());
        if (item) {
          e.preventDefault();
          this.launch(pane.id, { type: "spec", spec: item.spec });
          return;
        }
      }
    }
    // Mode navigasi: tahan tombol ketik supaya tidak masuk ke kolom mana pun.
    if (this.nav && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  private setNav(on: boolean): void {
    if (this.nav === on) return;
    this.nav = on;
    this.root.classList.toggle("nav-mode", on);
    void native.setNav(on);
    if (on) {
      (document.activeElement as HTMLElement | null)?.blur?.();
      const dirs = ["left", "up", "down", "right"].map((d) => this.hint(`nav-${d}`)).filter(Boolean).join(" ");
      const parts = [
        "Mode navigasi",
        dirs && `${dirs} pindah`,
        this.hint("nav-swap-left") && `${this.hint("nav-swap-left")} dst. tukar`,
        this.hint("nav-insert") && `${this.hint("nav-insert")} mengetik`,
        this.hint("nav-exit") && `${this.hint("nav-exit")} keluar`,
      ].filter(Boolean);
      toast(parts.join(" · "), 4000);
    }
  }

  // ------------------------------------------------------------------ title bar
  private buildTitlebar(): HTMLElement {
    const tb = el("header", { class: "titlebar" });
    tb.innerHTML = `
      <div class="tb-brand" data-tauri-drag-region><span class="tb-mark"></span>Brainstorm<span class="tb-profile"></span><span class="tb-nav">NAVIGASI</span></div>
      <div class="tb-drag" data-tauri-drag-region><span class="tb-status"></span></div>
      <div class="tb-actions">
        <button class="tb-btn" data-act="palette" title="Perintah">${icons.search}<span class="tb-hint"></span></button>
        <button class="tb-btn" data-act="layout" title="Layout">${icons.grid}</button>
        <button class="tb-btn" data-act="settings" title="Pengaturan">${icons.gear}</button>
        <span class="tb-sep"></span>
        <button class="tb-win" data-act="min" title="Minimize">${icons.winMin}</button>
        <button class="tb-win" data-act="max" title="Maximize">${icons.winMax}</button>
        <button class="tb-win close" data-act="quit" title="Tutup">${icons.close}</button>
      </div>`;
    tb.addEventListener("click", (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
      if (!act) return;
      const win = inTauri ? getCurrentWindow() : null;
      if (act === "palette") this.palette.open();
      else if (act === "layout") this.palette.open("layout ");
      else if (act === "settings") this.openModule("settings");
      else if (act === "hidden") this.chooseHidden();
      else if (act === "restore") this.restoreLayout();
      else if (act === "workspaces") void this.chooseWorkspace();
      else if (act === "min") void win?.minimize();
      else if (act === "max") void win?.toggleMaximize();
      else if (act === "quit") {
        this.saveNow();
        void win?.close();
      }
    });
    return tb;
  }

  private renderTitlebar(): void {
    const p = settings.profile(this.ws.profile ?? "default");
    const show = p.id !== "default";
    this.profileChip.innerHTML = show ? `<span class="dot" style="background:${p.color}"></span>${escapeHtml(p.name)}` : "";
    this.profileChip.classList.toggle("hidden", !show);
    this.root.querySelector(".tb-hint")!.textContent = this.hint("palette");

    const order = paneOrder(this.ws.layout);
    const hidden = this.hiddenIds().length;
    const canRestore = (this.ws.previousLayouts?.length ?? 0) > 0;
    this.status.innerHTML =
      (this.ws.name ? `<button class="tb-ws" data-act="workspaces" title="Workspace bernama">${escapeHtml(this.ws.name)}</button> · ` : "") +
      `<span data-tauri-drag-region>${order.length} panel${this.ws.zoomedPaneId ? " · mode fokus" : ""}</span>` +
      (hidden > 0
        ? ` · <button class="tb-link" data-act="hidden" title="${escapeHtml(this.hint("hidden-panes"))}">${hidden} tersembunyi</button>`
        : "") +
      (canRestore
        ? ` · <button class="tb-link" data-act="restore" title="${escapeHtml(this.hint("restore-layout"))}">kembalikan layout</button>`
        : "");
  }

  // ------------------------------------------------------------------ rendering
  private visibleIds(): string[] {
    return this.ws.zoomedPaneId ? [this.ws.zoomedPaneId] : paneOrder(this.ws.layout);
  }

  private hiddenIds(): string[] {
    const order = paneOrder(this.ws.layout);
    return Object.keys(this.ws.panes).filter((id) => !order.includes(id));
  }

  private render(): void {
    for (const [id, view] of this.views) {
      if (!this.ws.panes[id]) {
        view.module?.destroy();
        view.root.remove();
        this.views.delete(id);
      }
    }
    const node: LayoutNode = this.ws.zoomedPaneId ? { type: "pane", paneId: this.ws.zoomedPaneId } : this.ws.layout;
    this.area.replaceChildren(this.buildNode(node));
    this.area.classList.toggle("zoomed", !!this.ws.zoomedPaneId);

    const order = paneOrder(this.ws.layout);
    for (const [id, view] of this.views) this.renderHeader(id, view, order.indexOf(id) + 1);
    this.renderTitlebar();

    // Zoom otomatis: satu panel → 100%, layar terbagi → 80% (bisa diatur di Pengaturan → Umum).
    const mode = this.visibleIds().length > 1 ? "split" : "single";
    if (mode !== this.zoomMode) {
      this.zoomMode = mode;
      this.manualZoom.clear();
    }

    for (const view of this.views.values()) view.module?.onPanesChanged?.();
    this.scheduleSync();
  }

  private buildNode(node: LayoutNode): HTMLElement {
    if (node.type === "pane") return this.ensureView(node.paneId).root;
    const box = el("div", { class: `split ${node.dir}` });
    const childEls: HTMLElement[] = [];
    node.children.forEach((child, i) => {
      const c = this.buildNode(child);
      c.style.flex = `${node.sizes[i]} 1 0px`;
      childEls.push(c);
      if (i > 0) box.appendChild(this.buildGutter(node, i - 1, box, childEls));
      box.appendChild(c);
    });
    return box;
  }

  private buildGutter(node: Extract<LayoutNode, { type: "split" }>, i: number, box: HTMLElement, childEls: HTMLElement[]): HTMLElement {
    const g = el("div", { class: `gutter ${node.dir}`, title: "Geser untuk mengubah ukuran · klik dua kali untuk menyamakan" });
    g.addEventListener("dblclick", () => this.equalizeAll());
    g.addEventListener("pointerdown", (down) => {
      down.preventDefault();
      g.setPointerCapture(down.pointerId);
      this.dragging = true;
      this.syncNative(); // sembunyikan panel AI sementara supaya drag tidak "tertelan" webview
      const pair = node.sizes[i] + node.sizes[i + 1];
      const before = node.sizes.slice(0, i).reduce((a, b) => a + b, 0);
      const move = (e: PointerEvent) => {
        const r = box.getBoundingClientRect();
        const pos = node.dir === "row" ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height;
        const total = node.sizes.reduce((a, b) => a + b, 0);
        const a = Math.max(8, Math.min(pair - 8, pos * total - before));
        node.sizes[i] = a;
        node.sizes[i + 1] = pair - a;
        childEls[i].style.flex = `${node.sizes[i]} 1 0px`;
        childEls[i + 1].style.flex = `${node.sizes[i + 1]} 1 0px`;
      };
      const up = () => {
        g.removeEventListener("pointermove", move);
        g.removeEventListener("pointerup", up);
        g.removeEventListener("pointercancel", up);
        this.dragging = false;
        this.save();
        this.scheduleSync();
      };
      g.addEventListener("pointermove", move);
      g.addEventListener("pointerup", up);
      g.addEventListener("pointercancel", up);
    });
    return g;
  }

  /** Seret header panel ke panel lain untuk menukar posisinya. */
  private enableHeaderDrag(paneId: string, header: HTMLElement): void {
    header.addEventListener("pointerdown", (down) => {
      if ((down.target as HTMLElement).closest("button") || down.button !== 0 || this.ws.zoomedPaneId) return;
      const startX = down.clientX;
      const startY = down.clientY;
      header.setPointerCapture(down.pointerId);
      let active = false;
      let target: string | null = null;
      const clearTarget = () => this.area.querySelectorAll(".drop-target").forEach((n) => n.classList.remove("drop-target"));
      const move = (e: PointerEvent) => {
        if (!active) {
          if (Math.hypot(e.clientX - startX, e.clientY - startY) < 8) return;
          active = true;
          this.dragging = true;
          this.syncNative();
          this.root.classList.add("pane-dragging");
          this.views.get(paneId)?.root.classList.add("drag-source");
        }
        const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".pane");
        const id = hit?.dataset.pane ?? null;
        target = id && id !== paneId ? id : null;
        clearTarget();
        if (target) this.views.get(target)?.root.classList.add("drop-target");
      };
      const up = () => {
        header.removeEventListener("pointermove", move);
        header.removeEventListener("pointerup", up);
        header.removeEventListener("pointercancel", up);
        if (!active) return;
        clearTarget();
        this.root.classList.remove("pane-dragging");
        this.views.get(paneId)?.root.classList.remove("drag-source");
        this.dragging = false;
        if (target) this.swapWith(paneId, target);
        else this.scheduleSync();
      };
      header.addEventListener("pointermove", move);
      header.addEventListener("pointerup", up);
      header.addEventListener("pointercancel", up);
    });
  }

  private ensureView(paneId: string): PaneView {
    let view = this.views.get(paneId);
    if (!view) {
      const root = el("section", { class: "pane", "data-pane": paneId });
      const header = el("div", { class: "pane-header", title: "Seret ke panel lain untuk menukar posisi · klik dua kali untuk memperbesar" });
      const body = el("div", { class: "pane-body" });
      root.append(header, body);
      root.addEventListener("mousedown", () => {
        if (this.nav) this.setNav(false);
        this.setActive(paneId);
      });
      header.addEventListener("click", (e) => {
        const act = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
        if (act) this.paneAction(paneId, act);
      });
      header.addEventListener("dblclick", (e) => {
        if (!(e.target as HTMLElement).closest("button")) this.toggleMaximize(paneId);
      });
      this.enableHeaderDrag(paneId, header);
      this.resizeObs.observe(body);
      view = { root, header, body, mountedKey: "" };
      this.views.set(paneId, view);
    }
    this.mountContent(paneId, view);
    return view;
  }

  private mountContent(paneId: string, view: PaneView): void {
    const c = this.ws.panes[paneId].content;
    const items = c.kind === "empty" ? quickItems() : [];
    const key =
      c.kind === "module"
        ? `module:${c.moduleId}`
        : c.kind === "empty"
          ? `empty:${items.map((i) => `${i.spec}=${i.label}`).join(",")}`
          : "web";
    if (view.mountedKey === key) return;

    view.module?.destroy();
    view.module = undefined;
    view.body.innerHTML = "";
    view.mountedKey = key;
    view.root.dataset.kind = c.kind;

    if (c.kind === "empty") {
      renderLauncher(view.body, items, (choice) => this.launch(paneId, choice));
    } else if (c.kind === "web") {
      view.body.appendChild(el("div", { class: "web-placeholder" }, `<span>${escapeHtml(c.title)}</span>`));
    } else {
      const def = moduleById(c.moduleId);
      if (!def) {
        view.body.innerHTML = `<div class="web-placeholder"><span>Modul "${escapeHtml(c.moduleId)}" tidak ditemukan</span></div>`;
        return;
      }
      const host = el("div", { class: `module module-${def.id}` });
      view.body.appendChild(host);
      view.module = def.create(host, this.moduleContext(paneId));
    }
  }

  private paneProfile(pane: Pane): string {
    return (pane.content.kind === "web" && pane.content.profile) || this.ws.profile || "default";
  }

  private renderHeader(paneId: string, view: PaneView, number: number): void {
    const pane = this.ws.panes[paneId];
    const c = pane.content;
    const maximized = this.ws.zoomedPaneId === paneId;
    const color = c.kind === "web" ? settings.site(c.siteId)?.color ?? "#8b9099" : "transparent";
    const btn = (act: string, icon: string, title: string) =>
      `<button class="ph-btn" data-act="${act}" title="${escapeHtml(title)}">${icon}</button>`;
    const withKey = (label: string, action: string) => (this.hint(action) ? `${label} (${this.hint(action)})` : label);

    let tools = "";
    if (c.kind === "web") {
      tools += btn("back", icons.back, "Kembali") + btn("reload", icons.reload, "Muat ulang") + btn("external", icons.external, "Buka di browser");
    }
    tools +=
      btn("maximize", maximized ? icons.minimizeZoom : icons.maximize, withKey(maximized ? "Kembalikan" : "Perbesar", "maximize")) +
      btn("swap", icons.swap, withKey("Ganti isi panel", "open-in-pane")) +
      btn("close", icons.close, withKey("Tutup panel", "close"));

    let profileChip = "";
    if (c.kind === "web") {
      const p = settings.profile(this.paneProfile(pane));
      if (p.id !== (this.ws.profile ?? "default")) {
        profileChip = `<span class="ph-profile" style="--pc:${p.color}">${escapeHtml(p.name)}</span>`;
      }
    }

    view.header.innerHTML = `
      <span class="ph-num">${number > 0 ? number : "·"}</span>
      ${c.kind === "web" ? `<span class="dot" style="background:${color}"></span>` : ""}
      <span class="ph-title">${escapeHtml(this.paneTitle(pane))}</span>
      ${profileChip}
      ${c.kind === "web" ? `<span class="ph-host">${escapeHtml(hostOf(c.url))}</span>` : ""}
      <span class="ph-tools">${tools}</span>`;
    view.root.classList.toggle("active", paneId === this.ws.activePaneId);
  }

  private paneTitle(pane: Pane): string {
    const c = pane.content;
    if (c.kind === "web") return c.title;
    if (c.kind === "module") return moduleById(c.moduleId)?.name ?? c.moduleId;
    return "Panel kosong";
  }

  // ------------------------------------------------------------------ native webviews
  private setOverlay(open: boolean, refocus = true): void {
    this.overlay = open;
    if (open) {
      this.focusSeq++; // batalkan permintaan fokus ke panel yang belum sempat jalan
      void native.focus(null);
    }
    this.syncNative();
    if (!open && refocus) this.applyFocus();
  }

  /**
   * Arahkan keyboard ke panel aktif. Dijalankan setelah semua perubahan tampilan selesai,
   * dan tidak pernah memfokuskan panel AI yang sedang tersembunyi (kalau itu terjadi,
   * Windows terus mengembalikan keyboard ke panel tersembunyi itu sampai jendela diklik).
   */
  private applyFocus(): void {
    const seq = ++this.focusSeq;
    requestAnimationFrame(() => {
      if (seq !== this.focusSeq) return;
      this.syncNative();
      this.lastFocusAt = Date.now();
      const id = this.ws.activePaneId;
      const pane = this.ws.panes[id];
      const st = this.nat.get(id);
      const webVisible =
        pane?.content.kind === "web" && !!st?.created && !this.overlay && !this.dragging && this.visibleIds().includes(id);
      if (this.overlay || this.palette.isOpen) return void native.focus(null);
      if (webVisible) {
        this.enqueue(id, () => (seq === this.focusSeq ? native.focus(id) : Promise.resolve()));
      } else {
        void native.focus(null);
        if (!this.nav) this.views.get(id)?.module?.focus?.();
      }
    });
  }

  /** Buka jendela pilih cepat; panel AI disembunyikan sementara karena webview native selalu di atas. */
  private chooser(title: string, items: ChooserItem[], onChoose: (values: string[]) => void, multi?: number): void {
    this.setOverlay(true);
    openChooser({
      title,
      items,
      multi,
      onDone: (values) => {
        this.setOverlay(false, !values);
        if (values) onChoose(values);
      },
    });
  }

  private scheduleSync(): void {
    if (this.syncQueued) return;
    this.syncQueued = true;
    requestAnimationFrame(() => {
      this.syncQueued = false;
      this.syncNative();
    });
  }

  private natState(id: string): NativeState {
    let st = this.nat.get(id);
    if (!st) {
      st = { created: false, visible: false, bounds: "", url: "", zoom: 0, queue: Promise.resolve() };
      this.nat.set(id, st);
    }
    return st;
  }

  /** Antrekan perintah native per panel supaya urutannya terjaga (buat → atur ukuran → tampil). */
  private enqueue(id: string, fn: () => Promise<unknown>): void {
    const st = this.natState(id);
    st.queue = st.queue.then(fn).catch((err) => {
      console.error(err);
      toast(String(err));
    });
  }

  private autoZoom(): number {
    const z = settings.current.autoZoom;
    return this.visibleIds().length > 1 ? z.split : z.single;
  }

  private paneZoom(id: string): number {
    return this.manualZoom.get(id) ?? this.autoZoom();
  }

  /** Samakan posisi, visibilitas, dan zoom webview native dengan layout di shell. */
  private syncNative(): void {
    const visible = new Set(this.visibleIds());
    const hideAll = this.overlay || this.dragging;
    for (const pane of Object.values(this.ws.panes)) {
      if (pane.content.kind !== "web") continue;
      const content = pane.content;
      const view = this.views.get(pane.id);
      const st = this.natState(pane.id);
      const show = !hideAll && visible.has(pane.id) && !!view?.body.isConnected;

      if (show && view) {
        const r = view.body.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        const b: Bounds = { x: r.left, y: r.top, width: r.width, height: r.height };
        const key = `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.width)},${Math.round(b.height)}`;
        const zoom = this.paneZoom(pane.id);
        if (!st.created) {
          Object.assign(st, { created: true, visible: true, bounds: key, url: content.url, zoom });
          const profile = this.paneProfile(pane);
          this.enqueue(pane.id, () => native.open(pane.id, content.url, profile, zoom, b));
          if (this.nav) this.enqueue(pane.id, () => native.setNav(true));
        } else {
          if (st.bounds !== key) {
            st.bounds = key;
            this.enqueue(pane.id, () => native.setBounds(pane.id, b));
          }
          if (!st.visible) {
            st.visible = true;
            this.enqueue(pane.id, () => native.setVisible(pane.id, true));
          }
          if (st.zoom !== zoom) {
            st.zoom = zoom;
            this.enqueue(pane.id, () => native.setZoom(pane.id, zoom));
          }
        }
      } else if (st.created && st.visible) {
        st.visible = false;
        this.enqueue(pane.id, () => native.setVisible(pane.id, false));
      }
    }
  }

  private closeNative(id: string): void {
    const st = this.nat.get(id);
    if (!st) return;
    if (st.created) this.enqueue(id, () => native.close(id));
    // Pertahankan antrean supaya pembukaan ulang menunggu penutupan selesai.
    this.nat.set(id, { created: false, visible: false, bounds: "", url: "", zoom: 0, queue: st.queue });
  }

  private onPaneLoaded(paneId: string, url: string): void {
    const pane = this.ws.panes[paneId];
    if (!pane || pane.content.kind !== "web" || !/^https?:/.test(url)) return;
    pane.content.url = url;
    this.natState(paneId).url = url;
    const hostEl = this.views.get(paneId)?.header.querySelector(".ph-host");
    if (hostEl) hostEl.textContent = hostOf(url);
    this.save();
  }

  // ------------------------------------------------------------------ actions
  runAction(action: string, sourcePane?: string): void {
    const target = sourcePane && this.ws.panes[sourcePane] ? sourcePane : this.ws.activePaneId;
    const fromPane = !!sourcePane;
    if (action.startsWith("focus-")) return this.focusIndex(Number(action.slice(6)));
    if (action.startsWith("layout-")) return this.applyPreset(Number(action.slice(7)));
    if (action.startsWith("new-pane-")) {
      const item = quickItems()[Number(action.slice(9)) - 1];
      if (item) this.newPaneWith(target, item.spec);
      return;
    }
    const swap = /^(?:nav-)?swap-(left|right|up|down)$/.exec(action);
    if (swap) return this.swapDir(swap[1] as Dir);
    switch (action) {
      case "palette":
        return this.palette.toggle();
      case "settings":
        return this.openModule("settings");
      case "relay":
        return this.openModule("relay");
      case "nav-enter":
        if (fromPane) this.setActive(target);
        return this.setNav(true);
      case "nav-exit":
        return this.setNav(false);
      case "nav-insert":
        return this.leaveNavAndType(target, fromPane);
      case "nav-left":
      case "nav-right":
      case "nav-up":
      case "nav-down":
        return this.moveDir(action.slice(4) as Dir);
      case "nav-maximize":
      case "maximize":
        return this.toggleMaximize(target);
      case "nav-equalize":
      case "equalize":
        return this.equalizeAll();
      case "nav-new":
      case "new-pane":
        return this.chooseNewPane(target);
      case "nav-open":
      case "open-in-pane":
        return this.chooseContent(target);
      case "restore-layout":
        return this.restoreLayout();
      case "workspaces":
        return void this.chooseWorkspace();
      case "hidden-panes":
        return this.chooseHidden();
      case "next":
        return this.cycle(1);
      case "prev":
        return this.cycle(-1);
      case "close":
        return this.closePane(target);
      case "split-right":
        this.split(target, "row");
        return;
      case "split-down":
        this.split(target, "col");
        return;
      case "new-window":
        void native.newWindow();
        return;
      case "new-incognito":
        void native.newWindow("incognito");
        return;
      case "page-zoom-in":
        return this.pageZoom(target, 1);
      case "page-zoom-out":
        return this.pageZoom(target, -1);
      case "page-zoom-reset":
        return this.pageZoom(target, 0);
      case "active":
        if (sourcePane) this.setActive(sourcePane);
        return;
    }
  }

  private leaveNavAndType(paneId: string, fromPane: boolean): void {
    this.setNav(false);
    const pane = this.ws.panes[paneId];
    if (!pane) return;
    if (pane.content.kind === "web") {
      if (!fromPane) this.enqueue(paneId, () => native.focusInput(paneId));
    } else {
      this.applyFocus();
    }
  }

  /** Panel terdekat di arah tertentu (berdasarkan posisi di layar, bukan nomor). */
  private neighbor(dir: Dir): string | null {
    const cur = this.views.get(this.ws.activePaneId)?.root.getBoundingClientRect();
    if (!cur) return null;
    let best: { id: string; score: number } | null = null;
    for (const id of paneOrder(this.ws.layout)) {
      if (id === this.ws.activePaneId) continue;
      const r = this.views.get(id)?.root.getBoundingClientRect();
      if (!r) continue;
      let gap: number, overlap: number, ortho: number;
      if (dir === "right" || dir === "left") {
        gap = dir === "right" ? r.left - cur.right : cur.left - r.right;
        overlap = Math.min(cur.bottom, r.bottom) - Math.max(cur.top, r.top);
        ortho = Math.abs(r.top + r.height / 2 - (cur.top + cur.height / 2));
      } else {
        gap = dir === "down" ? r.top - cur.bottom : cur.top - r.bottom;
        overlap = Math.min(cur.right, r.right) - Math.max(cur.left, r.left);
        ortho = Math.abs(r.left + r.width / 2 - (cur.left + cur.width / 2));
      }
      if (gap < -4) continue;
      const score = Math.max(0, gap) + (overlap > 0 ? 0 : 100000) + ortho * 0.3;
      if (!best || score < best.score) best = { id, score };
    }
    return best?.id ?? null;
  }

  private moveDir(dir: Dir): void {
    if (this.ws.zoomedPaneId) return this.cycle(dir === "left" || dir === "up" ? -1 : 1);
    const id = this.neighbor(dir);
    if (id) this.focusPane(id);
  }

  private swapDir(dir: Dir): void {
    if (this.ws.zoomedPaneId) return toast("Keluar dari mode fokus dulu untuk menukar panel");
    const other = this.neighbor(dir);
    if (other) this.swapWith(this.ws.activePaneId, other);
  }

  /** Tukar posisi dua panel. Panel yang dipindah tetap aktif. */
  private swapWith(a: string, b: string): void {
    this.ws.layout = swapPanes(this.ws.layout, a, b);
    this.ws.activePaneId = a;
    this.render();
    this.save();
    this.focusPane(a);
  }

  private paneAction(paneId: string, act: string): void {
    const pane = this.ws.panes[paneId];
    if (act === "maximize") this.toggleMaximize(paneId);
    else if (act === "close") this.closePane(paneId);
    else if (act === "swap") this.chooseContent(paneId);
    else if (pane.content.kind === "web") {
      if (act === "back") void native.back(paneId);
      else if (act === "reload") void native.reload(paneId);
      else if (act === "external") void (inTauri ? openUrl(pane.content.url) : window.open(pane.content.url));
    }
  }

  private launch(paneId: string, choice: LaunchChoice): void {
    if (choice.type === "spec") this.setContent(paneId, contentFromSpec(choice.spec));
    else this.setContent(paneId, { kind: "web", siteId: "custom", url: choice.url, title: hostOf(choice.url) });
    this.focusPane(paneId);
  }

  private quickChooserItems(): ChooserItem[] {
    return quickItems().map((i) => ({ value: i.spec, label: i.label, key: i.key, color: i.color, icon: i.icon }));
  }

  /** Panel baru di samping panel aktif, berisi pilihan dari jendela pilih cepat. */
  private chooseNewPane(from: string): void {
    this.chooser("Panel baru berisi…", this.quickChooserItems(), ([spec]) => this.newPaneWith(from, spec));
  }

  private chooseContent(paneId: string): void {
    const title = `Ganti isi panel ${paneOrder(this.ws.layout).indexOf(paneId) + 1} dengan…`;
    this.chooser(title, this.quickChooserItems(), ([spec]) => this.launch(paneId, { type: "spec", spec }));
  }

  private newPaneWith(from: string, spec: string): void {
    const id = this.split(from, this.autoDir(from));
    this.launch(id, { type: "spec", spec });
  }

  /** Bagi ke arah sisi yang lebih panjang: panel lebar → ke kanan, panel tinggi → ke bawah. */
  private autoDir(paneId: string): "row" | "col" {
    const r = this.views.get(paneId)?.root.getBoundingClientRect();
    return r && r.height > r.width ? "col" : "row";
  }

  private setContent(paneId: string, content: PaneContent): void {
    const pane = this.ws.panes[paneId];
    if (!pane) return;
    const prev = pane.content;
    if (prev.kind === "web" && content.kind === "web" && (prev.profile ?? "") === (content.profile ?? "")) {
      const st = this.nat.get(paneId);
      if (st?.created) {
        st.url = content.url;
        this.enqueue(paneId, () => native.navigate(paneId, content.url));
      }
    } else if (prev.kind === "web") {
      this.closeNative(paneId);
    }
    pane.content = content;
    const view = this.views.get(paneId);
    if (view) {
      const placeholder = view.body.querySelector(".web-placeholder span");
      if (placeholder && content.kind === "web") placeholder.textContent = content.title;
      this.mountContent(paneId, view);
    }
    this.render();
    this.save();
  }

  setActive(paneId: string): void {
    if (!this.ws.panes[paneId] || this.ws.activePaneId === paneId) return;
    this.ws.activePaneId = paneId;
    for (const [id, view] of this.views) view.root.classList.toggle("active", id === paneId);
    this.save();
  }

  focusPane(paneId: string): void {
    const pane = this.ws.panes[paneId];
    if (!pane) return;
    if (!this.visibleIds().includes(paneId)) {
      if (this.ws.zoomedPaneId && paneOrder(this.ws.layout).includes(paneId)) this.ws.zoomedPaneId = paneId;
      this.render();
    }
    this.setActive(paneId);
    // Di mode navigasi, panel AI otomatis melepas kursor dari kolom ketik (lihat inject.js).
    this.applyFocus();
  }

  private focusIndex(n: number): void {
    const id = paneOrder(this.ws.layout)[n - 1];
    if (id) this.focusPane(id);
  }

  private cycle(delta: number): void {
    const order = paneOrder(this.ws.layout);
    const i = order.indexOf(this.ws.activePaneId);
    this.focusIndex(((i + delta + order.length) % order.length) + 1);
  }

  private toggleMaximize(paneId: string): void {
    this.ws.zoomedPaneId = this.ws.zoomedPaneId ? null : paneId;
    this.ws.activePaneId = paneId;
    this.render();
    this.save();
    this.focusPane(paneId);
  }

  private equalizeAll(): void {
    this.ws.layout = equalize(this.ws.layout);
    this.render();
    this.save();
    toast("Ukuran panel disamakan");
  }

  private split(paneId: string, dir: "row" | "col"): string {
    const id = newId();
    this.ws.panes[id] = { id, content: { kind: "empty" } };
    this.ws.layout = splitPane(this.ws.layout, paneId, dir, id);
    this.ws.zoomedPaneId = null;
    this.ws.activePaneId = id;
    this.render();
    this.save();
    this.applyFocus();
    return id;
  }

  private closePane(paneId: string): void {
    const pane = this.ws.panes[paneId];
    if (!pane) return;
    if (pane.content.kind === "web") this.closeNative(paneId);
    const idx = paneOrder(this.ws.layout).indexOf(paneId);
    delete this.ws.panes[paneId];
    let layout = removePane(this.ws.layout, paneId);
    if (!layout) {
      const id = newId();
      this.ws.panes[id] = { id, content: { kind: "empty" } };
      layout = { type: "pane", paneId: id };
    }
    this.ws.layout = layout;
    if (this.ws.zoomedPaneId === paneId) this.ws.zoomedPaneId = null;
    const remaining = paneOrder(layout);
    this.ws.activePaneId = remaining[Math.max(0, Math.min(idx, remaining.length - 1))];
    this.render();
    this.save();
    this.focusPane(this.ws.activePaneId);
  }

  // ------------------------------------------------------------------ layout & panel tersembunyi
  /** Ganti layout. Layout lama disimpan supaya bisa dikembalikan persis seperti semula. */
  private setLayout(next: LayoutNode, message?: string): void {
    this.ws.previousLayouts = [...(this.ws.previousLayouts ?? []), this.ws.layout].slice(-10);
    this.ws.layout = next;
    this.ws.zoomedPaneId = null;
    const order = paneOrder(next);
    if (!order.includes(this.ws.activePaneId)) this.ws.activePaneId = order[0];
    this.render();
    this.save();
    this.focusPane(this.ws.activePaneId);
    const hidden = this.hiddenIds().length;
    const tips = [
      message,
      hidden > 0 && `${hidden} panel disembunyikan`,
      hidden > 0 && this.hint("hidden-panes") && `${this.hint("hidden-panes")} pilih panel tersembunyi`,
      this.hint("restore-layout") && `${this.hint("restore-layout")} kembalikan layout`,
    ].filter(Boolean);
    toast(tips.join(" · "), 4500);
  }

  private applyPreset(n: number): void {
    if (!PRESETS.includes(n as (typeof PRESETS)[number])) return;
    const active = this.ws.activePaneId;
    // Layout 1 panel = panel yang sedang aktif saja.
    if (n === 1) return this.setLayout({ type: "pane", paneId: active }, "Layout 1 panel");

    const visible = paneOrder(this.ws.layout);
    const all = [...visible, ...this.hiddenIds()];
    const build = (ids: string[]) => {
      const chosen = [...ids];
      while (chosen.length < n) {
        const id = newId();
        this.ws.panes[id] = { id, content: { kind: "empty" } };
        chosen.push(id);
      }
      this.setLayout(presetLayout(n, chosen), `Layout ${n} panel`);
    };
    if (all.length <= n) return build(all);

    // Lebih banyak panel daripada slot: pilih panel mana yang ditampilkan.
    const preselect = new Set([...new Set([active, ...visible])].slice(0, n));
    const items: ChooserItem[] = all.map((id, i) => {
      const p = this.ws.panes[id];
      const color = p.content.kind === "web" ? settings.site(p.content.siteId)?.color : undefined;
      return {
        value: id,
        label: this.paneTitle(p),
        sub: visible.includes(id) ? `panel ${visible.indexOf(id) + 1}` : "tersembunyi",
        key: quickKey(i),
        color,
        checked: preselect.has(id),
      };
    });
    this.chooser(`Layout ${n} panel: pilih panel yang ditampilkan`, items, (ids) => build(ids), n);
  }

  private restoreLayout(): void {
    const stack = this.ws.previousLayouts ?? [];
    while (stack.length) {
      let prev: LayoutNode | null = stack.pop()!;
      // Buang panel yang sudah ditutup sejak itu.
      for (const id of paneOrder(prev)) if (!this.ws.panes[id] && prev) prev = removePane(prev, id);
      if (!prev) continue;
      this.ws.layout = prev;
      this.ws.zoomedPaneId = null;
      const order = paneOrder(prev);
      if (!order.includes(this.ws.activePaneId)) this.ws.activePaneId = order[0];
      this.ws.previousLayouts = stack;
      // Panel kosong yang sempat dibuat untuk mengisi slot layout tidak perlu disimpan.
      for (const id of this.hiddenIds()) if (this.ws.panes[id].content.kind === "empty") delete this.ws.panes[id];
      this.render();
      this.save();
      this.focusPane(this.ws.activePaneId);
      const hidden = this.hiddenIds().length;
      toast(`Layout dikembalikan${hidden ? ` · ${hidden} panel lain tersembunyi` : ""}`);
      return;
    }
    this.ws.previousLayouts = [];
    toast("Tidak ada layout sebelumnya");
  }

  private chooseHidden(): void {
    const hidden = this.hiddenIds();
    if (!hidden.length) return toast("Tidak ada panel tersembunyi");
    const items: ChooserItem[] = hidden.map((id, i) => {
      const p = this.ws.panes[id];
      return {
        value: id,
        label: this.paneTitle(p),
        key: quickKey(i),
        color: p.content.kind === "web" ? settings.site(p.content.siteId)?.color : undefined,
      };
    });
    this.chooser("Tampilkan panel tersembunyi (muncul di samping panel aktif)", items, ([id]) => this.showHidden(id));
  }

  /** Tampilkan panel tersembunyi di samping panel aktif. Posisinya bisa diatur lagi dengan tukar/seret. */
  private showHidden(id: string): void {
    const from = this.ws.activePaneId;
    this.ws.layout = splitPane(this.ws.layout, from, this.autoDir(from), id);
    this.ws.zoomedPaneId = null;
    this.ws.activePaneId = id;
    this.render();
    this.save();
    this.focusPane(id);
  }

  private closeHidden(): void {
    for (const id of this.hiddenIds()) {
      if (this.ws.panes[id].content.kind === "web") this.closeNative(id);
      delete this.ws.panes[id];
    }
    this.render();
    this.save();
  }

  private openModule(moduleId: string): void {
    // Pengaturan selalu dibuka dalam mode fokus (layar penuh).
    const fullscreen = moduleId === "settings";
    const existing = this.visibleIds()
      .concat(paneOrder(this.ws.layout))
      .find((id) => {
        const c = this.ws.panes[id].content;
        return c.kind === "module" && c.moduleId === moduleId;
      });
    let target = existing;
    if (!target) {
      const active = this.ws.panes[this.ws.activePaneId];
      const empty = paneOrder(this.ws.layout).find((id) => this.ws.panes[id].content.kind === "empty");
      target = active.content.kind === "empty" ? active.id : empty ?? this.split(active.id, this.autoDir(active.id));
      this.setContent(target, { kind: "module", moduleId });
    }
    if (fullscreen && this.ws.zoomedPaneId !== target) {
      this.ws.zoomedPaneId = target;
      this.render();
      this.save();
    }
    this.focusPane(target);
  }

  // ------------------------------------------------------------------ workspace bernama
  private async refreshSaved(): Promise<void> {
    try {
      const metas = (await storage.list("workspaces")).filter((m) => m.name.endsWith(".json"));
      const list: SavedWorkspace[] = [];
      for (const m of metas) {
        try {
          const data = JSON.parse(await storage.read("workspaces", m.name));
          if (data?.workspace?.layout) list.push({ file: m.name, name: String(data.name ?? m.name), savedAt: Number(data.savedAt ?? 0), workspace: data.workspace });
        } catch {
          /* file rusak dilewati */
        }
      }
      this.savedWorkspaces = list.sort((a, b) => a.name.localeCompare(b.name));
    } catch (e) {
      console.error(e);
    }
  }

  private async writeWorkspace(name: string): Promise<void> {
    const snapshot: Workspace = structuredClone(this.ws);
    delete snapshot.previousLayouts;
    snapshot.name = name;
    const existing = this.savedWorkspaces.find((w) => w.name === name);
    const file = existing?.file ?? slugFile(name);
    await storage.write("workspaces", file, JSON.stringify({ name, savedAt: Date.now(), workspace: snapshot }, null, 2));
    this.ws.name = name;
    this.renderTitlebar();
    this.save();
    await this.refreshSaved();
    toast(existing ? `Workspace "${name}" diperbarui` : `Workspace "${name}" disimpan`);
  }

  private saveWorkspaceAs(): void {
    this.setOverlay(true);
    promptText({
      title: "Simpan susunan panel ini sebagai workspace",
      placeholder: "Nama, misalnya Riset SEO",
      value: this.ws.name ?? "",
      onDone: (name) => {
        this.setOverlay(false);
        if (name) void this.writeWorkspace(name);
      },
    });
  }

  private async chooseWorkspace(): Promise<void> {
    await this.refreshSaved();
    const items: ChooserItem[] = [
      ...(this.ws.name ? [{ value: "__save", label: `Simpan perubahan ke "${this.ws.name}"`, key: "S" }] : []),
      { value: "__saveas", label: "Simpan sebagai workspace baru…", key: "N" },
      ...this.savedWorkspaces.map((w, i) => ({
        value: w.file,
        label: w.name,
        sub: `${paneOrder(w.workspace.layout).length} panel · ${new Date(w.savedAt).toLocaleDateString("id-ID", { dateStyle: "medium" })}`,
        key: quickKey(i),
      })),
    ];
    this.chooser("Workspace", items, ([value]) => {
      if (value === "__save") return void this.writeWorkspace(this.ws.name!);
      if (value === "__saveas") return this.saveWorkspaceAs();
      const saved = this.savedWorkspaces.find((w) => w.file === value);
      if (saved) this.workspaceActions(saved);
    });
  }

  private workspaceActions(saved: SavedWorkspace): void {
    const items: ChooserItem[] = [
      { value: "here", label: "Buka di jendela ini", sub: "panel yang sekarang terbuka akan diganti", key: "1" },
      { value: "new", label: "Buka di jendela baru", key: "2" },
      { value: "delete", label: "Hapus workspace ini", key: "3" },
    ];
    this.chooser(`Workspace "${saved.name}"`, items, async ([value]) => {
      if (value === "here") this.openWorkspaceHere(saved);
      else if (value === "new") {
        const next = remapIds(saved.workspace);
        next.name = saved.name;
        void native.newWindow(next.profile ?? this.ws.profile, JSON.stringify(next));
      } else if (value === "delete") {
        if (!confirm(`Hapus workspace "${saved.name}"? File-nya dipindah ke folder trash.`)) return;
        await storage.trash("workspaces", saved.file);
        if (this.ws.name === saved.name) {
          delete this.ws.name;
          this.renderTitlebar();
          this.save();
        }
        await this.refreshSaved();
        toast(`Workspace "${saved.name}" dihapus`);
      }
    });
  }

  private openWorkspaceHere(saved: SavedWorkspace): void {
    for (const pane of Object.values(this.ws.panes)) if (pane.content.kind === "web") this.closeNative(pane.id);
    const next = remapIds(saved.workspace);
    next.name = saved.name;
    const profile = next.profile ?? this.ws.profile ?? "default";
    if (profile !== this.ws.profile) {
      current.profile = profile;
      void native.setWindowProfile(profile);
    }
    next.profile = profile;
    this.ws = next;
    this.manualZoom.clear();
    this.zoomMode = "";
    this.render();
    this.save();
    this.focusPane(this.ws.activePaneId);
    toast(`Workspace "${saved.name}" dibuka`);
  }

  // ------------------------------------------------------------------ profil & zoom
  private setPaneProfile(paneId: string, profile: string | undefined): void {
    const pane = this.ws.panes[paneId];
    if (pane?.content.kind !== "web") return;
    const next = { ...pane.content, profile: profile === this.ws.profile ? undefined : profile };
    this.closeNative(paneId);
    pane.content = next;
    this.render();
    this.save();
  }

  private setWindowProfile(profile: string): void {
    if (profile === this.ws.profile) return;
    this.ws.profile = profile;
    current.profile = profile;
    void native.setWindowProfile(profile);
    for (const pane of Object.values(this.ws.panes)) {
      if (pane.content.kind === "web" && !pane.content.profile) this.closeNative(pane.id);
    }
    this.render();
    this.save();
    toast(`Profil jendela: ${settings.profile(profile).name}`);
  }

  /** Zoom manual panel aktif. Kembali ke otomatis saat layout berganti satu panel ↔ terbagi. */
  private pageZoom(paneId: string, dir: -1 | 0 | 1): void {
    const pane = this.ws.panes[paneId];
    if (pane?.content.kind !== "web") return toast("Zoom halaman hanya untuk panel situs");
    if (dir === 0) this.manualZoom.delete(paneId);
    else {
      const cur = this.paneZoom(paneId);
      const idx = ZOOM_STEPS.findIndex((z) => z >= cur - 0.001);
      const base = idx < 0 ? ZOOM_STEPS.length - 1 : idx;
      this.manualZoom.set(paneId, ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, base + dir))]);
    }
    this.syncNative();
    const z = Math.round(this.paneZoom(paneId) * 100);
    toast(dir === 0 ? `Zoom otomatis: ${z}%` : `Zoom panel: ${z}% (kembali otomatis saat layout berubah)`);
  }

  // ------------------------------------------------------------------ palette commands
  private commands(query: string): Command[] {
    const out: Command[] = [];
    const active = this.ws.activePaneId;
    const order = paneOrder(this.ws.layout);
    const hint = (a: string) => this.hint(a) || undefined;

    const url = /\./.test(query) ? normalizeUrl(query) : null;
    if (url) {
      out.push({ id: `url:${url}`, group: "Buka", title: `Buka ${hostOf(url)} di panel aktif`, run: () => this.launch(active, { type: "url", url }) });
    }

    // Panel tersembunyi paling atas supaya mudah ditemukan.
    const hidden = this.hiddenIds();
    for (const id of hidden) {
      out.push({ id: `hidden:${id}`, group: "Panel tersembunyi", title: `Tampilkan: ${this.paneTitle(this.ws.panes[id])}`, run: () => this.showHidden(id) });
    }
    if (hidden.length) {
      out.push({ id: "close-hidden", group: "Panel tersembunyi", title: `Tutup semua panel tersembunyi (${hidden.length})`, run: () => this.closeHidden() });
    }
    if (this.ws.previousLayouts?.length) {
      out.push({ id: "restore", group: "Panel tersembunyi", title: "Kembalikan layout sebelumnya", hint: hint("restore-layout"), run: () => this.restoreLayout() });
    }

    order.forEach((id, i) =>
      out.push({
        id: `focus:${id}`,
        group: "Pindah panel",
        title: `${i + 1}. ${this.paneTitle(this.ws.panes[id])}`,
        hint: i < 9 ? hint(`focus-${i + 1}`) : undefined,
        run: () => this.focusPane(id),
      })
    );

    quickItems().forEach((it, i) => {
      out.push({ id: `open:${it.spec}`, group: "Buka di panel aktif", title: it.label, run: () => this.launch(active, { type: "spec", spec: it.spec }) });
      out.push({
        id: `new:${it.spec}`,
        group: "Panel baru",
        title: `Panel baru: ${it.label}`,
        hint: i < 9 ? hint(`new-pane-${i + 1}`) : undefined,
        run: () => this.newPaneWith(active, it.spec),
      });
    });

    const maximized = !!this.ws.zoomedPaneId;
    const activePane = this.ws.panes[active];
    out.push(
      { id: "nav", group: "Panel aktif", title: "Masuk mode navigasi", hint: hint("nav-enter"), run: () => this.setNav(true) },
      { id: "max", group: "Panel aktif", title: maximized ? "Kembalikan ukuran panel" : "Perbesar panel (mode fokus)", hint: hint("maximize"), run: () => this.toggleMaximize(active) },
      { id: "split-r", group: "Panel aktif", title: "Bagi ke kanan", hint: hint("split-right"), run: () => this.split(active, "row") },
      { id: "split-d", group: "Panel aktif", title: "Bagi ke bawah", hint: hint("split-down"), run: () => this.split(active, "col") },
      { id: "close", group: "Panel aktif", title: "Tutup panel", hint: hint("close"), run: () => this.closePane(active) }
    );
    for (const id of order) {
      if (id === active) continue;
      out.push({
        id: `swap:${id}`,
        group: "Panel aktif",
        title: `Tukar posisi dengan panel ${order.indexOf(id) + 1} (${this.paneTitle(this.ws.panes[id])})`,
        run: () => this.swapWith(active, id),
      });
    }
    if (activePane?.content.kind === "web") {
      out.push(
        { id: "reload", group: "Panel aktif", title: "Muat ulang", run: () => void native.reload(active) },
        { id: "external", group: "Panel aktif", title: "Buka di browser", run: () => this.paneAction(active, "external") }
      );
      const cur = this.paneProfile(activePane);
      for (const p of settings.allProfiles()) {
        if (p.id === cur) continue;
        out.push({ id: `pp:${p.id}`, group: "Profil panel aktif", title: `Pakai profil ${p.name} di panel ini`, run: () => this.setPaneProfile(active, p.id) });
      }
    }

    out.push({ id: "equalize", group: "Layout", title: "Samakan ukuran semua panel", hint: hint("equalize"), run: () => this.equalizeAll() });
    for (const n of PRESETS) {
      out.push({ id: `layout:${n}`, group: "Layout", title: `Layout ${n} panel`, hint: hint(`layout-${n}`), run: () => this.applyPreset(n) });
    }

    out.push(
      { id: "ws-choose", group: "Workspace", title: "Workspace bernama…", hint: hint("workspaces"), run: () => void this.chooseWorkspace() },
      { id: "ws-saveas", group: "Workspace", title: "Simpan susunan ini sebagai workspace…", run: () => this.saveWorkspaceAs() }
    );
    if (this.ws.name) {
      const name = this.ws.name;
      out.push({ id: "ws-save", group: "Workspace", title: `Simpan perubahan ke "${name}"`, run: () => void this.writeWorkspace(name) });
    }
    for (const w of this.savedWorkspaces) {
      out.push({ id: `ws-open:${w.file}`, group: "Workspace", title: `Buka workspace "${w.name}" di jendela ini`, run: () => this.openWorkspaceHere(w) });
      out.push({
        id: `ws-new:${w.file}`,
        group: "Workspace",
        title: `Buka workspace "${w.name}" di jendela baru`,
        run: () => {
          const next = remapIds(w.workspace);
          next.name = w.name;
          void native.newWindow(next.profile ?? this.ws.profile, JSON.stringify(next));
        },
      });
    }

    out.push({ id: "win-new", group: "Jendela", title: "Jendela baru", hint: hint("new-window"), run: () => void native.newWindow() });
    for (const p of settings.allProfiles()) {
      out.push({ id: `win-new:${p.id}`, group: "Jendela", title: `Jendela baru dengan profil ${p.name}`, hint: p.id === "incognito" ? hint("new-incognito") : undefined, run: () => void native.newWindow(p.id) });
    }
    for (const p of settings.allProfiles()) {
      if (p.id === this.ws.profile) continue;
      out.push({ id: `wp:${p.id}`, group: "Jendela", title: `Ganti profil jendela ini ke ${p.name}`, run: () => this.setWindowProfile(p.id) });
    }

    out.push(
      { id: "settings", group: "Aplikasi", title: "Pengaturan", hint: hint("settings"), run: () => this.openModule("settings") },
      { id: "relay", group: "Aplikasi", title: "Diskusi & Audit", hint: hint("relay"), run: () => this.openModule("relay") },
      ...MODULES.filter((m) => m.id !== "settings" && m.id !== "relay").map((m) => ({
        id: m.id,
        group: "Aplikasi",
        title: `${m.name} — ${m.description}`,
        run: () => this.openModule(m.id),
      })),
      { id: "folder", group: "Aplikasi", title: "Buka folder data (Documents\\Brainstorm AI)", run: () => void storage.openDataDir() }
    );

    // Semua shortcut, supaya tidak perlu bolak-balik ke Pengaturan. Pilih untuk menjalankannya.
    for (const a of ACTIONS) {
      out.push({ id: `key:${a.id}`, group: `Shortcut · ${a.group}`, title: a.label, hint: this.hint(a.id, true) || "—", run: () => this.runAction(a.id) });
    }
    return out;
  }

  // ------------------------------------------------------------------ modules
  private appApi: AppApi = {
    listWebPanes: (): WebPaneInfo[] =>
      paneOrder(this.ws.layout)
        .map((id, i) => ({ pane: this.ws.panes[id], number: i + 1 }))
        .filter((x) => x.pane.content.kind === "web")
        .map((x) => ({
          id: x.pane.id,
          number: x.number,
          title: this.paneTitle(x.pane),
          host: x.pane.content.kind === "web" ? hostOf(x.pane.content.url) : "",
          profile: this.paneProfile(x.pane),
        })),
    focusPane: (id) => this.focusPane(id),
    toast: (m) => toast(m),
    windowProfile: () => this.ws.profile ?? "default",
    setWindowProfile: (p) => this.setWindowProfile(p),
    reloadPanesWithProfile: (profile) => {
      for (const p of Object.values(this.ws.panes)) {
        if (p.content.kind === "web" && this.paneProfile(p) === profile && this.nat.get(p.id)?.created) {
          void native.reload(p.id);
        }
      }
    },
    hint: (action) => this.hint(action),
    openBeside: (paneId, url) => {
      const id = this.split(paneId, this.autoDir(paneId));
      this.launch(id, { type: "url", url });
    },
    listAiPanes: () =>
      paneOrder(this.ws.layout)
        .map((id, i) => ({ pane: this.ws.panes[id], number: i + 1 }))
        .filter((x) => x.pane.content.kind === "web" || (x.pane.content.kind === "module" && x.pane.content.moduleId === "apichat"))
        .map((x) => ({
          id: x.pane.id,
          number: x.number,
          title: this.views.get(x.pane.id)?.module?.label?.() ?? this.paneTitle(x.pane),
          kind: x.pane.content.kind === "web" ? ("web" as const) : ("api" as const),
        })),
    listModulePanes: (moduleId) =>
      paneOrder(this.ws.layout)
        .map((id, i) => ({ pane: this.ws.panes[id], number: i + 1 }))
        .filter((x) => x.pane.content.kind === "module" && x.pane.content.moduleId === moduleId)
        .map((x) => ({ id: x.pane.id, number: x.number })),
    deliverText: (paneId, text) => {
      const ok = this.views.get(paneId)?.module?.receiveText?.(text) ?? false;
      if (ok) this.focusPane(paneId);
      return ok;
    },
    openModuleBeside: (paneId, moduleId, state) => {
      const id = this.split(paneId, this.autoDir(paneId));
      this.setContent(id, { kind: "module", moduleId, state });
      this.focusPane(id);
    },
  };

  private moduleContext(paneId: string): ModuleContext {
    return {
      paneId,
      getState: <T>() => {
        const c = this.ws.panes[paneId]?.content;
        return c?.kind === "module" ? (c.state as T | undefined) : undefined;
      },
      setState: (state) => {
        const c = this.ws.panes[paneId]?.content;
        if (c?.kind === "module") {
          c.state = state;
          this.save();
        }
      },
      storage,
      app: this.appApi,
    };
  }

  // ------------------------------------------------------------------ persistence
  private save(): void {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.saveNow(), 400);
  }

  private saveNow(): void {
    window.clearTimeout(this.saveTimer);
    void storage.workspaceSave(JSON.stringify(this.ws)).catch((e) => console.error("gagal simpan workspace", e));
  }
}

/** Muat workspace window ini; kalau belum ada atau rusak, pakai isi awal dari Pengaturan. */
export async function loadWorkspace(): Promise<Workspace> {
  try {
    const raw = await storage.workspaceLoad();
    if (raw) {
      const ws = JSON.parse(raw) as Workspace;
      const ids = paneOrder(ws.layout);
      if (ws.version === 1 && ids.length > 0 && ids.every((id) => ws.panes[id])) {
        if (!ws.panes[ws.activePaneId]) ws.activePaneId = ids[0];
        if (ws.zoomedPaneId && !ws.panes[ws.zoomedPaneId]) ws.zoomedPaneId = null;
        return ws;
      }
    }
  } catch (e) {
    console.error("workspace rusak, memakai default", e);
  }
  return defaultWorkspace(current.profile);
}
