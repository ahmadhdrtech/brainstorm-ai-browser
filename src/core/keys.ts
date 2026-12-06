// Shortcut yang bisa diatur. Logika pencocokan tombol harus sama dengan src-tauri/src/inject.js.

export type Keymap = Record<string, string[]>;

export interface ActionDef {
  id: string;
  label: string;
  group: "Umum" | "Panel" | "Isi panel" | "Layout" | "Jendela" | "Zoom halaman" | "Mode navigasi";
}

const focusActions: ActionDef[] = Array.from({ length: 9 }, (_, i) => ({
  id: `focus-${i + 1}`,
  label: `Lompat ke panel ${i + 1}`,
  group: "Panel",
}));
const quickActions: ActionDef[] = Array.from({ length: 9 }, (_, i) => ({
  id: `new-pane-${i + 1}`,
  label: `Panel baru berisi isi cepat nomor ${i + 1}`,
  group: "Isi panel",
}));
const layoutActions: ActionDef[] = Array.from({ length: 6 }, (_, i) => ({
  id: `layout-${i + 1}`,
  label: `Layout ${i + 1} panel`,
  group: "Layout",
}));

export const ACTIONS: ActionDef[] = [
  { id: "palette", label: "Command palette", group: "Umum" },
  { id: "settings", label: "Buka Pengaturan", group: "Umum" },
  { id: "relay", label: "Buka Diskusi & Audit", group: "Umum" },
  { id: "nav-enter", label: "Masuk mode navigasi (lepas kursor dari kolom ketik)", group: "Mode navigasi" },
  { id: "nav-left", label: "Pindah ke panel kiri", group: "Mode navigasi" },
  { id: "nav-right", label: "Pindah ke panel kanan", group: "Mode navigasi" },
  { id: "nav-up", label: "Pindah ke panel atas", group: "Mode navigasi" },
  { id: "nav-down", label: "Pindah ke panel bawah", group: "Mode navigasi" },
  { id: "nav-insert", label: "Kembali mengetik di panel ini", group: "Mode navigasi" },
  { id: "nav-exit", label: "Keluar dari mode navigasi", group: "Mode navigasi" },
  { id: "nav-swap-left", label: "Tukar panel aktif dengan panel kiri", group: "Mode navigasi" },
  { id: "nav-swap-right", label: "Tukar panel aktif dengan panel kanan", group: "Mode navigasi" },
  { id: "nav-swap-up", label: "Tukar panel aktif dengan panel atas", group: "Mode navigasi" },
  { id: "nav-swap-down", label: "Tukar panel aktif dengan panel bawah", group: "Mode navigasi" },
  { id: "nav-new", label: "Panel baru (pilih isi)", group: "Mode navigasi" },
  { id: "nav-open", label: "Ganti isi panel aktif (pilih isi)", group: "Mode navigasi" },
  { id: "nav-maximize", label: "Perbesar / kembalikan panel", group: "Mode navigasi" },
  { id: "nav-equalize", label: "Samakan ukuran semua panel", group: "Mode navigasi" },
  ...focusActions,
  { id: "next", label: "Panel berikutnya", group: "Panel" },
  { id: "prev", label: "Panel sebelumnya", group: "Panel" },
  { id: "maximize", label: "Perbesar panel aktif / kembalikan", group: "Panel" },
  { id: "swap-left", label: "Tukar panel aktif dengan panel kiri", group: "Panel" },
  { id: "swap-right", label: "Tukar panel aktif dengan panel kanan", group: "Panel" },
  { id: "swap-up", label: "Tukar panel aktif dengan panel atas", group: "Panel" },
  { id: "swap-down", label: "Tukar panel aktif dengan panel bawah", group: "Panel" },
  { id: "split-right", label: "Bagi panel aktif ke kanan", group: "Panel" },
  { id: "split-down", label: "Bagi panel aktif ke bawah", group: "Panel" },
  { id: "close", label: "Tutup panel aktif", group: "Panel" },
  { id: "new-pane", label: "Panel baru (pilih isi)", group: "Isi panel" },
  { id: "open-in-pane", label: "Ganti isi panel aktif (pilih isi)", group: "Isi panel" },
  ...quickActions,
  { id: "equalize", label: "Samakan ukuran semua panel", group: "Layout" },
  ...layoutActions,
  { id: "restore-layout", label: "Kembalikan layout sebelumnya", group: "Layout" },
  { id: "hidden-panes", label: "Pilih panel tersembunyi untuk ditampilkan", group: "Layout" },
  { id: "new-window", label: "Jendela baru", group: "Jendela" },
  { id: "workspaces", label: "Workspace bernama (buka / simpan)", group: "Jendela" },
  { id: "new-incognito", label: "Jendela InPrivate baru", group: "Jendela" },
  { id: "page-zoom-in", label: "Perbesar halaman panel aktif (sementara)", group: "Zoom halaman" },
  { id: "page-zoom-out", label: "Perkecil halaman panel aktif (sementara)", group: "Zoom halaman" },
  { id: "page-zoom-reset", label: "Kembalikan zoom panel aktif ke otomatis", group: "Zoom halaman" },
];

export const DEFAULT_KEYMAP: Keymap = {
  palette: ["Ctrl+K"],
  settings: ["Ctrl+,"],
  relay: ["Ctrl+Shift+L"],
  "nav-enter": ["Escape Escape"],
  "nav-left": ["Ctrl+ArrowLeft", "H"],
  "nav-right": ["Ctrl+ArrowRight", "L"],
  "nav-up": ["Ctrl+ArrowUp", "K"],
  "nav-down": ["Ctrl+ArrowDown", "J"],
  "nav-insert": ["I", "Enter"],
  "nav-exit": ["Escape"],
  "nav-swap-left": ["Shift+H", "Shift+ArrowLeft"],
  "nav-swap-right": ["Shift+L", "Shift+ArrowRight"],
  "nav-swap-up": ["Shift+K", "Shift+ArrowUp"],
  "nav-swap-down": ["Shift+J", "Shift+ArrowDown"],
  "nav-new": ["T"],
  "nav-open": ["O"],
  "nav-maximize": ["F"],
  "nav-equalize": ["="],
  ...Object.fromEntries(focusActions.map((a, i) => [a.id, [`Ctrl+${i + 1}`]])),
  next: ["Ctrl+Tab"],
  prev: ["Ctrl+Shift+Tab"],
  maximize: ["F11", "Ctrl+Shift+F"],
  "swap-left": ["Ctrl+Alt+Shift+ArrowLeft"],
  "swap-right": ["Ctrl+Alt+Shift+ArrowRight"],
  "swap-up": ["Ctrl+Alt+Shift+ArrowUp"],
  "swap-down": ["Ctrl+Alt+Shift+ArrowDown"],
  "new-pane": ["Ctrl+T"],
  "open-in-pane": ["Ctrl+O"],
  ...Object.fromEntries(quickActions.map((a, i) => [a.id, [`Ctrl+Shift+${i + 1}`]])),
  "split-right": ["Ctrl+Shift+D"],
  "split-down": ["Ctrl+Shift+E"],
  close: ["Ctrl+Shift+W"],
  equalize: ["Ctrl+Alt+0"],
  ...Object.fromEntries(layoutActions.map((a, i) => [a.id, [`Ctrl+Alt+${i + 1}`]])),
  "restore-layout": ["Ctrl+Alt+Z"],
  "hidden-panes": ["Ctrl+Alt+H"],
  "new-window": ["Ctrl+N"],
  workspaces: ["Ctrl+Alt+W"],
  "new-incognito": ["Ctrl+Shift+N"],
  "page-zoom-in": ["Ctrl+=", "Ctrl+Shift+="],
  "page-zoom-out": ["Ctrl+-"],
  "page-zoom-reset": ["Ctrl+0"],
};

const CODE_NAMES: Record<string, string> = {
  Equal: "=", Minus: "-", BracketLeft: "[", BracketRight: "]", Comma: ",", Period: ".",
  Slash: "/", Backslash: "\\", Semicolon: ";", Quote: "'", Backquote: "`",
  NumpadAdd: "=", NumpadSubtract: "-", Space: "Space",
};

function keyName(e: KeyboardEvent): string {
  const c = e.code || "";
  if (/^Key[A-Z]$/.test(c)) return c.slice(3);
  if (/^Digit[0-9]$/.test(c)) return c.slice(5);
  if (/^Numpad[0-9]$/.test(c)) return c.slice(6);
  if (CODE_NAMES[c]) return CODE_NAMES[c];
  if (e.key === " ") return "Space";
  return e.key;
}

export function comboOf(e: KeyboardEvent): string | null {
  const k = keyName(e);
  if (!k || ["Control", "Shift", "Alt", "Meta"].includes(k)) return null;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  parts.push(k);
  return parts.join("+");
}

/** Tampilan yang lebih ramah: "Escape Escape" → "Esc Esc", "ArrowLeft" → "←". */
/** Shortcut aktif untuk sebuah aksi, dalam bentuk yang enak dibaca ("" kalau tidak ada). */
export function hintFor(keymap: Keymap, action: string, all = false): string {
  const list = keymap[action] ?? [];
  return (all ? list : list.slice(0, 1)).map(prettyCombo).join(" / ");
}

export function prettyCombo(c: string): string {
  return c
    .replace(/Escape/g, "Esc")
    .replace(/ArrowLeft/g, "←")
    .replace(/ArrowRight/g, "→")
    .replace(/ArrowUp/g, "↑")
    .replace(/ArrowDown/g, "↓")
    .replace(" ", " lalu ");
}

const DOUBLE_MS = 450;

/** Pencocok shortcut dengan dukungan tombol ganda ("Escape Escape"). */
export class KeyMatcher {
  private last: string | null = null;
  private lastTime = 0;

  constructor(public keymap: Keymap) {}

  match(e: KeyboardEvent, nav: boolean): string | null {
    const combo = comboOf(e);
    if (!combo) return null;
    const now = Date.now();
    const pair = this.last === combo && now - this.lastTime < DOUBLE_MS ? `${combo} ${combo}` : null;
    this.last = combo;
    this.lastTime = now;

    const enter = this.keymap["nav-enter"] ?? [];
    let action: string | null = null;
    if (!nav && ((pair && enter.includes(pair)) || enter.includes(combo))) action = "nav-enter";
    if (!action && nav) action = this.find(combo, true);
    if (!action) action = this.find(combo, false);
    if (action) this.last = null;
    return action;
  }

  private find(combo: string, wantNav: boolean): string | null {
    for (const [action, list] of Object.entries(this.keymap)) {
      if (action.startsWith("nav-") !== wantNav || action === "nav-enter") continue;
      if (list.includes(combo)) return action;
    }
    return null;
  }
}

/** Shortcut yang dipakai dua aksi sekaligus (untuk peringatan di Pengaturan). */
export function conflicts(keymap: Keymap): Map<string, string[]> {
  const seen = new Map<string, string[]>();
  for (const [action, list] of Object.entries(keymap)) {
    const scope = action.startsWith("nav-") && action !== "nav-enter" ? "nav" : "global";
    for (const c of list) {
      const key = `${scope}|${c}`;
      seen.set(key, [...(seen.get(key) ?? []), action]);
    }
  }
  return new Map([...seen].filter(([, v]) => v.length > 1));
}
