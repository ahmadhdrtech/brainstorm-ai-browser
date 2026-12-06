/** Isi sebuah panel. */
export type PaneContent =
  | { kind: "empty" }
  /** profile: kosong = ikut profil window. */
  | { kind: "web"; siteId: string; url: string; title: string; profile?: string }
  | { kind: "module"; moduleId: string; state?: unknown };

export interface Pane {
  id: string;
  content: PaneContent;
}

/** Layout berbentuk pohon: panel tunggal, atau pembagian baris/kolom berisi node lain. */
export type LayoutNode =
  | { type: "pane"; paneId: string }
  | { type: "split"; dir: "row" | "col"; sizes: number[]; children: LayoutNode[] };

export interface Workspace {
  version: 1;
  layout: LayoutNode;
  /** Semua panel, termasuk yang sedang "diparkir" (tidak tampil di layout tapi tetap hidup). */
  panes: Record<string, Pane>;
  activePaneId: string;
  zoomedPaneId: string | null;
  /** Profil default window ini. */
  profile?: string;
  /** Nama workspace bernama yang terakhir disimpan/dibuka di jendela ini. */
  name?: string;
  /** Layout sebelum diganti preset (untuk "Kembalikan layout sebelumnya"). Paling baru di akhir. */
  previousLayouts?: LayoutNode[];
}
