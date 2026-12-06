import type { LayoutNode } from "./types";

export function newId(): string {
  return "p" + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
}

const leaf = (paneId: string): LayoutNode => ({ type: "pane", paneId });
const split = (dir: "row" | "col", children: LayoutNode[]): LayoutNode => ({
  type: "split",
  dir,
  sizes: children.map(() => 100 / children.length),
  children,
});

/** Urutan panel dari kiri-atas ke kanan-bawah (dipakai untuk nomor 1–9). */
export function paneOrder(node: LayoutNode): string[] {
  if (node.type === "pane") return [node.paneId];
  return node.children.flatMap(paneOrder);
}

export const PRESETS = [1, 2, 3, 4, 5, 6] as const;

/** Buat layout preset untuk n panel dari daftar id (harus berisi minimal n id). */
export function presetLayout(n: number, ids: string[]): LayoutNode {
  const p = ids.map(leaf);
  switch (n) {
    case 1:
      return p[0];
    case 2:
      return split("row", [p[0], p[1]]);
    case 3:
      return split("row", [p[0], p[1], p[2]]);
    case 4:
      return split("col", [split("row", [p[0], p[1]]), split("row", [p[2], p[3]])]);
    case 5:
      return split("col", [split("row", [p[0], p[1], p[2]]), split("row", [p[3], p[4]])]);
    default:
      return split("col", [split("row", [p[0], p[1], p[2]]), split("row", [p[3], p[4], p[5]])]);
  }
}

/** Bagi sebuah panel menjadi dua. Panel baru ditaruh di kanan (row) atau bawah (col). */
export function splitPane(node: LayoutNode, paneId: string, dir: "row" | "col", newPaneId: string): LayoutNode {
  if (node.type === "pane") {
    return node.paneId === paneId ? split(dir, [node, leaf(newPaneId)]) : node;
  }
  const idx = node.children.findIndex((c) => c.type === "pane" && c.paneId === paneId);
  if (idx >= 0 && node.dir === dir) {
    // Satu arah dengan induknya: sisipkan sebagai saudara, bagi ukuran panel asal.
    const children = [...node.children];
    const sizes = [...node.sizes];
    const half = sizes[idx] / 2;
    children.splice(idx + 1, 0, leaf(newPaneId));
    sizes.splice(idx, 1, half, half);
    return { ...node, children, sizes };
  }
  return { ...node, children: node.children.map((c) => splitPane(c, paneId, dir, newPaneId)) };
}

/** Hapus panel dari layout. Mengembalikan null kalau layout jadi kosong. */
export function removePane(node: LayoutNode, paneId: string): LayoutNode | null {
  if (node.type === "pane") return node.paneId === paneId ? null : node;
  const kept: LayoutNode[] = [];
  const sizes: number[] = [];
  node.children.forEach((c, i) => {
    const r = removePane(c, paneId);
    if (r) {
      kept.push(r);
      sizes.push(node.sizes[i]);
    }
  });
  if (kept.length === 0) return null;
  if (kept.length === 1) return kept[0];
  const total = sizes.reduce((a, b) => a + b, 0);
  return { ...node, children: kept, sizes: sizes.map((s) => (s / total) * 100) };
}

/** Ganti satu panel di layout dengan panel lain (posisi & ukuran tetap). */
export function replacePane(node: LayoutNode, oldId: string, newId: string): LayoutNode {
  if (node.type === "pane") return node.paneId === oldId ? leaf(newId) : node;
  return { ...node, children: node.children.map((c) => replacePane(c, oldId, newId)) };
}

export function containsPane(node: LayoutNode, paneId: string): boolean {
  return paneOrder(node).includes(paneId);
}

/** Samakan ukuran semua panel (setiap pembagian dibagi rata). */
export function equalize(node: LayoutNode): LayoutNode {
  if (node.type === "pane") return node;
  return {
    ...node,
    sizes: node.children.map(() => 100 / node.children.length),
    children: node.children.map(equalize),
  };
}

/** Tukar posisi dua panel (ukuran slot tetap). */
export function swapPanes(node: LayoutNode, a: string, b: string): LayoutNode {
  if (node.type === "pane") {
    if (node.paneId === a) return leaf(b);
    if (node.paneId === b) return leaf(a);
    return node;
  }
  return { ...node, children: node.children.map((c) => swapPanes(c, a, b)) };
}
