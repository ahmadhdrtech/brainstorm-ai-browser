// Visualisasi — peta pikiran (mind map) dari outline Markdown.
// Sumbernya bisa outline yang ditulis sendiri / dibuat AI, catatan, sesi Diskusi & Audit,
// matriks Analisis, atau tabel Perbandingan. Semua sumber diubah dulu menjadi outline
// (judul + daftar bertingkat) yang bisa diedit, lalu digambar sebagai SVG.
// Klik simpul untuk melipat/membuka cabangnya, seret untuk menggeser, roda mouse untuk zoom.

import { escapeHtml, icons } from "../../ui/icons";
import { blankMatrix } from "../analysis/analysis";
import { parseComparison, results } from "../compare/compare";
import { stampName, titleOf } from "../notes/notes";
import { statusLabel, upgradeSession } from "../relay/relay";
import { safeFileName, saveBinaryFile, saveTextFile } from "../shared/export";
import { aiPaneOptions, sendToAi } from "../shared/send";
import type { ModuleContext, ModuleDef, ModuleInstance } from "../types";

type Layout = "right" | "both";

interface MindMap {
  version: 1;
  title: string;
  outline: string;
  layout: Layout;
  /** Path simpul yang dilipat, misalnya "0.2.1". */
  collapsed: string[];
  aiPane: string | null;
  created: number;
}

export interface MNode {
  text: string;
  children: MNode[];
}

const h = escapeHtml;
const BRANCH_COLORS = ["#8aa4ff", "#5fd38a", "#f5b04f", "#ff7eb6", "#4fd1c5", "#c58bff", "#ff9f6b", "#a3d95f"];

function blank(): MindMap {
  return { version: 1, title: "", outline: "", layout: "both", collapsed: [], aiPane: null, created: Date.now() };
}

// ------------------------------------------------------------------ outline → pohon

/** Ubah Markdown (heading dan daftar bertingkat) menjadi pohon. Paragraf biasa diabaikan. */
export function parseOutline(md: string, fallbackTitle = "Topik"): MNode {
  const root: MNode = { text: "", children: [] };
  // Tumpukan [level, node]. Heading: level 0..5 (# = 0). Butir daftar: 100 + (indentasi / 2),
  // jadi selalu berada di bawah heading terakhir.
  const stack: { level: number; node: MNode }[] = [{ level: -1, node: root }];
  let fence = false;
  const clean = (s: string) =>
    s
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_`~]/g, "")
      .replace(/^\[[ xX]\]\s*/, "")
      .trim();
  for (const raw of md.split("\n")) {
    if (/^\s*```/.test(raw)) {
      fence = !fence;
      continue;
    }
    if (fence || !raw.trim()) continue;
    let level: number;
    let text: string;
    const hm = /^(#{1,6})\s+(.*)$/.exec(raw);
    const lm = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/.exec(raw);
    if (hm) {
      level = hm[1].length - 1;
      text = clean(hm[2]);
    } else if (lm) {
      level = 100 + Math.floor(lm[1].replace(/\t/g, "  ").length / 2);
      text = clean(lm[2]);
    } else continue;
    if (!text) continue;
    while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
    const node: MNode = { text, children: [] };
    stack[stack.length - 1].node.children.push(node);
    stack.push({ level, node });
  }
  // Satu heading teratas → itu akarnya. Kalau tidak, buat akar dari judul.
  if (root.children.length === 1) return root.children[0];
  return { text: fallbackTitle, children: root.children };
}

// ------------------------------------------------------------------ sumber → outline

const short = (s: string, n = 90) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

async function outlineFrom(ctx: ModuleContext, kind: string, name: string): Promise<{ title: string; outline: string }> {
  const raw = await ctx.storage.read(kind as "notes", name);
  if (kind === "notes") return { title: titleOf(raw), outline: raw };
  if (kind === "relay") {
    const s = upgradeSession(JSON.parse(raw));
    const title = s.title.trim() || titleOf(s.topic) || "Sesi riset";
    const lines = [`# ${short(title, 70)}`];
    for (const st of ["verified", "contradicted", "unverifiable", "unchecked"] as const) {
      const cs = s.claims.filter((c) => c.status === st && c.text.trim());
      if (!cs.length) continue;
      lines.push(`- ${statusLabel(st)} (${cs.length})`, ...cs.map((c) => `  - ${short(c.text)}`));
    }
    const audits = s.audits.filter((a) => a.result.trim());
    if (audits.length) lines.push("- Audit", ...audits.map((a) => `  - ${a.auditor.trim() || "Auditor"}`));
    if (s.conclusion.trim()) lines.push("- Kesimpulan", `  - ${short(s.conclusion, 140)}`);
    return { title, outline: lines.join("\n") };
  }
  if (kind === "analysis") {
    const m = { ...blankMatrix(), ...JSON.parse(raw) };
    const title = m.title.trim() || titleOf(m.question) || "Analisis hipotesis";
    const lines = [`# ${short(m.question.trim() || title, 80)}`];
    const score = (id: string) => {
      const sum = m.evidence.reduce((acc: number, ev: { ratings: Record<string, string> }) => acc + (ev.ratings[id] === "-" ? 1 : ev.ratings[id] === "--" ? 2 : 0), 0);
      return sum;
    };
    m.hypotheses.forEach((hy: { id: string; text: string }, i: number) => {
      lines.push(`- H${i + 1}: ${short(hy.text || "(kosong)", 70)} · skor ${score(hy.id)}`);
      const against = m.evidence.filter((ev: { ratings: Record<string, string> }) => ev.ratings[hy.id] === "-" || ev.ratings[hy.id] === "--");
      const support = m.evidence.filter((ev: { ratings: Record<string, string> }) => ev.ratings[hy.id] === "+" || ev.ratings[hy.id] === "++");
      if (against.length) lines.push("  - Dibantah", ...against.map((ev: { text: string }) => `    - ${short(ev.text, 70)}`));
      if (support.length) lines.push("  - Didukung", ...support.map((ev: { text: string }) => `    - ${short(ev.text, 70)}`));
    });
    return { title, outline: lines.join("\n") };
  }
  // compare
  const c = parseComparison(raw);
  const title = c.title.trim() || short(c.goal, 60) || "Perbandingan";
  const res = results(c);
  const lines = [`# ${short(c.goal.trim() || title, 80)}`];
  for (const r of [...res].sort((a, b) => a.rank - b.rank)) {
    lines.push(`- #${r.rank} ${r.option.name.trim() || "Opsi"} · ${r.percent.toFixed(0)}%${r.failed.length ? " (gugur)" : ""}`);
    for (const cr of c.criteria) {
      const v = c.scores[`${cr.id}:${r.option.id}`] ?? 0;
      if (v) lines.push(`  - ${short(cr.name || "kriteria", 50)}: ${v}/5`);
    }
  }
  return { title, outline: lines.join("\n") };
}

// ------------------------------------------------------------------ tata letak

interface Placed {
  node: MNode;
  path: string;
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
  side: 1 | -1;
  color: string;
  parent: Placed | null;
  hasHidden: boolean;
}

const FONT = '13px "Segoe UI", system-ui, sans-serif';
const ROOT_FONT = '600 16px "Segoe UI", system-ui, sans-serif';
let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(s: string, font: string): number {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return s.length * 7;
  measureCtx.font = font;
  return measureCtx.measureText(s).width;
}

function wrap(text: string, font: string, max: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (textWidth(next, font) > max && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  if (lines.length > 4) {
    lines.length = 4;
    lines[3] = `${lines[3].replace(/\s+\S*$/, "")}…`;
  }
  return lines;
}

function layoutTree(root: MNode, layout: Layout, collapsed: Set<string>): Placed[] {
  const out: Placed[] = [];
  const GAP_X = 46;
  const GAP_Y = 10;
  const LINE_H = 17;

  const make = (node: MNode, path: string, depth: number, parent: Placed | null, side: 1 | -1, color: string): Placed => {
    const isRoot = depth === 0;
    const font = isRoot ? ROOT_FONT : FONT;
    const lines = wrap(node.text, font, isRoot ? 240 : 220);
    const w = Math.max(...lines.map((l) => textWidth(l, font))) + (isRoot ? 32 : 22);
    const hh = lines.length * (isRoot ? 20 : LINE_H) + (isRoot ? 20 : 12);
    return { node, path, depth, x: 0, y: 0, w, h: hh, lines, side, color, parent, hasHidden: collapsed.has(path) && node.children.length > 0 };
  };

  /** Atur satu sisi: kembalikan tinggi total subpohon dan isi posisi y relatif. */
  const place = (p: Placed, top: number): number => {
    const kids = collapsed.has(p.path) ? [] : p.node.children;
    if (!kids.length) {
      p.y = top + p.h / 2;
      out.push(p);
      return p.h;
    }
    let y = top;
    const placedKids: Placed[] = [];
    kids.forEach((k, i) => {
      const color = p.depth === 0 ? BRANCH_COLORS[i % BRANCH_COLORS.length] : p.color;
      const kp = make(k, `${p.path}.${i}`, p.depth + 1, p, p.side, color);
      const hgt = place(kp, y);
      placedKids.push(kp);
      y += hgt + GAP_Y;
    });
    const total = Math.max(p.h, y - GAP_Y - top);
    const first = placedKids[0].y;
    const last = placedKids[placedKids.length - 1].y;
    p.y = (first + last) / 2;
    if (total > y - GAP_Y - top) {
      // simpul induk lebih tinggi dari anak-anaknya: geser anak ke tengah
      const shift = (total - (y - GAP_Y - top)) / 2;
      const moveDown = (q: Placed) => {
        q.y += shift;
      };
      out.filter((q) => q.path.startsWith(`${p.path}.`)).forEach(moveDown);
      p.y += shift;
    }
    out.push(p);
    return total;
  };

  const rootP = make(root, "0", 0, null, 1, "#e4e5e8");
  const kids = collapsed.has("0") ? [] : root.children;
  if (layout === "right" || kids.length < 2) {
    place(rootP, 0);
  } else {
    // Dua sisi: bagi cabang utama ke kanan dan kiri dengan tinggi yang seimbang.
    const size = (n: MNode): number => 1 + n.children.reduce((s, c) => s + size(c), 0);
    const total = kids.reduce((s, k) => s + size(k), 0);
    let acc = 0;
    let split = kids.length;
    for (let i = 0; i < kids.length; i++) {
      acc += size(kids[i]);
      if (acc >= total / 2) {
        split = i + 1;
        break;
      }
    }
    split = Math.min(Math.max(split, 1), kids.length - 1);
    const sides: [MNode[], 1 | -1, number][] = [
      [kids.slice(0, split), 1, 0],
      [kids.slice(split), -1, split],
    ];
    const heights: number[] = [];
    for (const [group, side, offset] of sides) {
      let y = 0;
      group.forEach((k, j) => {
        const i = offset + j;
        const kp = make(k, `0.${i}`, 1, rootP, side, BRANCH_COLORS[i % BRANCH_COLORS.length]);
        y += place(kp, y) + GAP_Y;
      });
      heights.push(y - GAP_Y);
    }
    // Ratakan kedua sisi di sekitar y = 0
    sides.forEach(([, side], gi) => {
      const shift = -heights[gi] / 2;
      out.filter((q) => q.depth > 0 && q.side === side).forEach((q) => (q.y += shift));
    });
    rootP.y = 0;
    out.push(rootP);
  }

  // Posisi x per kedalaman (per sisi): lebar maksimum simpul di kedalaman sebelumnya.
  for (const side of [1, -1] as const) {
    const maxW: number[] = [];
    for (const p of out) if (p.depth > 0 && p.side === side) maxW[p.depth] = Math.max(maxW[p.depth] ?? 0, p.w);
    maxW[0] = rootP.w;
    const colX: number[] = [0];
    for (let d = 1; d < maxW.length; d++) colX[d] = colX[d - 1] + (d === 1 ? maxW[0] / 2 : maxW[d - 1]) + GAP_X;
    for (const p of out) {
      if (p.depth === 0) p.x = -p.w / 2;
      else if (p.side === side) p.x = side === 1 ? colX[p.depth] : -colX[p.depth] - p.w;
    }
  }
  return out;
}

function svgFor(placed: Placed[], theme: "dark" | "light", pad = 30): { svg: string; width: number; height: number } {
  const minX = Math.min(...placed.map((p) => p.x)) - pad;
  const maxX = Math.max(...placed.map((p) => p.x + p.w)) + pad;
  const minY = Math.min(...placed.map((p) => p.y - p.h / 2)) - pad;
  const maxY = Math.max(...placed.map((p) => p.y + p.h / 2)) + pad;
  const width = Math.ceil(maxX - minX);
  const height = Math.ceil(maxY - minY);
  const bg = theme === "dark" ? "#0d0e10" : "#ffffff";
  const text = theme === "dark" ? "#e4e5e8" : "#1b1d21";
  const nodeFill = theme === "dark" ? "#16181c" : "#f6f7f9";
  const links: string[] = [];
  const nodes: string[] = [];
  for (const p of placed) {
    if (p.parent) {
      const q = p.parent;
      const x1 = p.side === 1 ? q.x + q.w : q.x;
      const x2 = p.side === 1 ? p.x : p.x + p.w;
      const y1 = q.y;
      const y2 = p.y;
      const mx = (x1 + x2) / 2;
      links.push(
        `<path d="M${x1 - minX},${y1 - minY} C${mx - minX},${y1 - minY} ${mx - minX},${y2 - minY} ${x2 - minX},${y2 - minY}" fill="none" stroke="${p.color}" stroke-opacity="0.75" stroke-width="${p.depth === 1 ? 2.4 : 1.6}"/>`
      );
    }
    const isRoot = p.depth === 0;
    const x = p.x - minX;
    const y = p.y - minY - p.h / 2;
    const fill = isRoot ? (theme === "dark" ? "#20243a" : "#e9edff") : p.depth === 1 ? p.color : nodeFill;
    const fillOpacity = p.depth === 1 ? 0.16 : 1;
    const stroke = isRoot ? "#8aa4ff" : p.color;
    const lh = isRoot ? 20 : 17;
    const font = isRoot ? 'font-size="16" font-weight="600"' : `font-size="13"${p.depth === 1 ? ' font-weight="600"' : ""}`;
    const tspans = p.lines
      .map((l, i) => `<tspan x="${x + p.w / 2}" y="${y + (isRoot ? 10 : 6) + lh * (i + 0.78)}">${h(l)}</tspan>`)
      .join("");
    nodes.push(
      `<g class="mm-node" data-path="${p.path}"${p.node.children.length ? ' style="cursor:pointer"' : ""}>
        <rect x="${x}" y="${y}" width="${p.w}" height="${p.h}" rx="${isRoot ? 12 : 8}" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="${isRoot ? 2 : 1.2}"/>
        <text text-anchor="middle" fill="${text}" ${font} font-family="Segoe UI, system-ui, sans-serif">${tspans}</text>
        ${
          p.hasHidden
            ? `<circle cx="${p.side === 1 ? x + p.w : x}" cy="${p.y - minY}" r="9" fill="${p.color}"/><text x="${p.side === 1 ? x + p.w : x}" y="${p.y - minY + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="${bg}" font-family="Segoe UI, sans-serif">${countAll(p.node)}</text>`
            : ""
        }
      </g>`
    );
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<rect width="100%" height="100%" fill="${bg}"/>
${links.join("\n")}
${nodes.join("\n")}
</svg>`;
  return { svg, width, height };
}

function countAll(n: MNode): number {
  return n.children.reduce((s, c) => s + 1 + countAll(c), 0);
}

// ------------------------------------------------------------------ modul

function create(root: HTMLElement, ctx: ModuleContext): ModuleInstance {
  const st = ctx.getState<{ file?: string; editing?: boolean }>() ?? {};
  let fileName = st.file ?? "";
  let editing = st.editing ?? true;
  let m = blank();
  let saveTimer: number | undefined;
  let view = { x: 0, y: 0, k: 1 };
  let drawTimer: number | undefined;

  const persist = () => ctx.setState({ file: fileName || undefined, editing });
  const save = () => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void saveNow(), 700);
  };
  const saveNow = async () => {
    window.clearTimeout(saveTimer);
    if (!m.outline.trim() && !m.title.trim()) return;
    if (!fileName) {
      fileName = stampName("json", "peta-");
      persist();
    }
    await ctx.storage.write("maps", fileName, JSON.stringify(m, null, 2));
  };

  const tree = () => parseOutline(m.outline, m.title.trim() || "Topik");

  function draw(fit = false): void {
    const host = root.querySelector<HTMLElement>(".mm-canvas");
    if (!host) return;
    if (!m.outline.trim()) {
      host.innerHTML = `<div class="mm-empty muted">Tulis outline di kiri (judul dengan <b>#</b>, cabang dengan <b>-</b>, sub-cabang dengan spasi di depan),<br>atau ambil dari catatan, sesi Diskusi &amp; Audit, analisis, atau perbandingan.</div>`;
      return;
    }
    const placed = layoutTree(tree(), m.layout, new Set(m.collapsed));
    const { svg, width, height } = svgFor(placed, "dark");
    host.innerHTML = `<div class="mm-stage">${svg}</div>`;
    const stage = host.querySelector<HTMLElement>(".mm-stage")!;
    if (fit) {
      const r = host.getBoundingClientRect();
      const k = Math.min(1.4, Math.max(0.2, Math.min((r.width - 20) / width, (r.height - 20) / height)));
      view = { k, x: (r.width - width * k) / 2, y: (r.height - height * k) / 2 };
    }
    stage.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
  }

  const applyView = () => {
    const stage = root.querySelector<HTMLElement>(".mm-stage");
    if (stage) stage.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
  };

  async function render(): Promise<void> {
    const kinds = ["maps", "notes", "relay", "analysis", "compare"] as const;
    const [saved, notes, relay, analysis, compare] = await Promise.all(
      kinds.map(async (k) => (await ctx.storage.list(k)).filter((x) => x.name.endsWith(k === "notes" ? ".md" : ".json")).slice(0, 40))
    );
    const noteTitles = await Promise.all(notes.map(async (n) => ({ name: n.name, title: titleOf(await ctx.storage.read("notes", n.name)) })));
    const opt = (k: string, items: { name: string; title?: string }[], label: string, re: RegExp) =>
      items.length
        ? `<optgroup label="${label}">${items.map((x) => `<option value="${k}|${h(x.name)}">${h(x.title ?? x.name.replace(re, ""))}</option>`).join("")}</optgroup>`
        : "";
    root.innerHTML = `
      <div class="relay mindmap${editing ? " editing" : ""}">
        <div class="mod-toolbar">
          <input class="rl-title" data-f="title" placeholder="Judul peta pikiran" value="${h(m.title)}" />
          <select class="rl-sessions" data-act-select="open" title="Buka peta sebelumnya">
            <option value="">Peta tersimpan…</option>
            ${saved.map((x) => `<option value="${h(x.name)}"${x.name === fileName ? " selected" : ""}>${h(x.name.replace(/^peta-|\.json$/g, ""))}</option>`).join("")}
          </select>
          <button class="icon-btn" data-act="new" title="Peta baru">${icons.plus}</button>
        </div>
        <div class="mm-bar rl-inline wrap">
          <button class="btn small${editing ? " active" : ""}" data-act="toggle-edit">${icons.edit}Outline</button>
          <select data-act-select="import" title="Ambil outline dari…"><option value="">Ambil dari…</option>
            ${opt("notes", noteTitles, "Catatan", /\.md$/)}${opt("relay", relay, "Sesi Diskusi & Audit", /^(relay|riset)-|\.json$/g)}${opt("analysis", analysis, "Analisis", /^analisis-|\.json$/g)}${opt("compare", compare, "Perbandingan", /^banding-|\.json$/g)}
          </select>
          <div class="seg"><button data-layout="both"${m.layout === "both" ? ' class="active"' : ""}>Dua sisi</button><button data-layout="right"${m.layout === "right" ? ' class="active"' : ""}>Ke kanan</button></div>
          <button class="btn small" data-act="fit" title="Pas di layar">${icons.maximize}Pas</button>
          <button class="btn small" data-act="expand" title="Buka semua cabang">Buka semua</button>
          <span class="spacer"></span>
          <button class="btn small" data-act="export-png">${icons.download}PNG</button>
          <button class="btn small" data-act="export-svg">SVG</button>
        </div>
        <div class="mm-body">
          <div class="mm-side">
            <textarea class="mono" data-f="outline" spellcheck="false" placeholder="# Topik utama&#10;- Cabang 1&#10;  - Detail&#10;- Cabang 2">${h(m.outline)}</textarea>
            <div class="rl-inline wrap"><select data-f="aiPane">${aiPaneOptions(ctx, m.aiPane)}</select>
              <button class="btn small" data-act="ask-ai" title="Minta AI membuat outline dari diskusi di panel itu">${icons.copy}Minta AI buat outline</button></div>
            <p class="muted small">Tempel jawaban AI (daftar bertingkat) di kotak outline. Klik simpul di peta untuk melipat cabang.</p>
          </div>
          <div class="mm-canvas"></div>
        </div>
      </div>`;
    draw(true);
  }

  const load = async (name: string) => {
    try {
      m = { ...blank(), ...JSON.parse(await ctx.storage.read("maps", name)) };
      fileName = name;
      persist();
    } catch {
      ctx.app.toast("Peta tidak bisa dibuka");
    }
    await render();
  };

  // ---- interaksi kanvas: geser, zoom, lipat
  let drag: { x: number; y: number; vx: number; vy: number; moved: boolean } | null = null;
  root.addEventListener("pointerdown", (e) => {
    const canvas = (e.target as HTMLElement).closest(".mm-canvas");
    if (!canvas || e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
    (canvas as HTMLElement).setPointerCapture(e.pointerId);
  });
  root.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    view.x = drag.vx + dx;
    view.y = drag.vy + dy;
    applyView();
  });
  root.addEventListener("pointerup", (e) => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    if (moved) return;
    // klik tanpa geser = lipat/buka simpul
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<SVGGElement>(".mm-node");
    const path = hit?.dataset.path;
    if (!path) return;
    const set = new Set(m.collapsed);
    if (set.has(path)) set.delete(path);
    else set.add(path);
    m.collapsed = [...set];
    save();
    draw();
  });
  root.addEventListener(
    "wheel",
    (e) => {
      const canvas = (e.target as HTMLElement).closest<HTMLElement>(".mm-canvas");
      if (!canvas) return;
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      const px = e.clientX - r.left;
      const py = e.clientY - r.top;
      const k = Math.min(3, Math.max(0.15, view.k * Math.exp(-e.deltaY * 0.0015)));
      view.x = px - ((px - view.x) * k) / view.k;
      view.y = py - ((py - view.y) * k) / view.k;
      view.k = k;
      applyView();
    },
    { passive: false }
  );

  root.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement & HTMLTextAreaElement;
    if (t.dataset.f === "title") m.title = t.value;
    else if (t.dataset.f === "outline") {
      m.outline = t.value;
      m.collapsed = [];
      window.clearTimeout(drawTimer);
      drawTimer = window.setTimeout(() => draw(true), 350);
    } else return;
    save();
  });

  root.addEventListener("change", async (e) => {
    const t = e.target as HTMLSelectElement;
    if (t.dataset.actSelect === "open" && t.value) {
      await saveNow();
      return load(t.value);
    }
    if (t.dataset.actSelect === "import" && t.value) {
      const [kind, ...rest] = t.value.split("|");
      try {
        const got = await outlineFrom(ctx, kind, rest.join("|"));
        if (m.outline.trim() && !confirm("Ganti outline sekarang dengan isi dari sumber ini?")) return void render();
        m.outline = got.outline;
        m.title = got.title;
        m.collapsed = [];
        save();
      } catch {
        ctx.app.toast("Sumber tidak bisa dibaca");
      }
      return void render();
    }
    if (t.dataset.f === "aiPane") {
      m.aiPane = t.value || null;
      save();
    }
  });

  root.addEventListener("click", async (e) => {
    const el = e.target as HTMLElement;
    const lay = el.closest<HTMLElement>("[data-layout]");
    if (lay) {
      m.layout = lay.dataset.layout as Layout;
      save();
      return void render();
    }
    const btn = el.closest<HTMLElement>("[data-act]");
    if (!btn) return;
    const name = safeFileName(m.title || tree().text, "peta-pikiran");
    try {
      switch (btn.dataset.act) {
        case "toggle-edit":
          editing = !editing;
          persist();
          return void render();
        case "fit":
          return draw(true);
        case "expand":
          m.collapsed = [];
          save();
          return draw(true);
        case "export-svg": {
          if (!m.outline.trim()) return;
          const { svg } = svgFor(layoutTree(tree(), m.layout, new Set(m.collapsed)), "light");
          if (await saveTextFile(name, "svg", "Gambar SVG", `<?xml version="1.0" encoding="UTF-8"?>\n${svg}`)) ctx.app.toast("Peta disimpan sebagai SVG");
          return;
        }
        case "export-png": {
          if (!m.outline.trim()) return;
          const b64 = await svgToPngBase64(svgFor(layoutTree(tree(), m.layout, new Set(m.collapsed)), "light"));
          if (await saveBinaryFile(name, "png", "Gambar PNG", b64, "image/png")) ctx.app.toast("Peta disimpan sebagai PNG");
          return;
        }
        case "ask-ai":
          return sendToAi(
            ctx,
            `Buat outline peta pikiran (mind map) dari diskusi kita${m.title.trim() ? ` tentang "${m.title.trim()}"` : ""}.
Format WAJIB, tanpa teks lain:
# Topik utama
- Cabang utama
  - Sub-cabang
    - Detail
Aturan: 4–7 cabang utama, maksimal 4 tingkat, tiap simpul maksimal 8 kata. Tandai klaim yang belum terverifikasi dengan "(perlu dicek)".`,
            m.aiPane
          );
        case "new":
          await saveNow();
          fileName = "";
          m = blank();
          editing = true;
          persist();
          return void render();
        default:
          return;
      }
    } catch (err) {
      ctx.app.toast(`Gagal: ${err}`);
    }
  });

  const ro = new ResizeObserver(() => {
    window.clearTimeout(drawTimer);
    drawTimer = window.setTimeout(() => draw(true), 150);
  });

  void (async () => {
    if (fileName) await load(fileName);
    else await render();
    ro.observe(root);
  })();

  return {
    destroy: () => {
      ro.disconnect();
      void saveNow();
    },
    focus: () => root.querySelector<HTMLTextAreaElement>('[data-f="outline"]')?.focus(),
    onPanesChanged: () => {
      const sel = root.querySelector<HTMLSelectElement>('select[data-f="aiPane"]');
      if (sel) sel.innerHTML = aiPaneOptions(ctx, m.aiPane);
    },
  };
}

/** Render SVG ke PNG (2× supaya tajam) lewat canvas. */
function svgToPngBase64({ svg, width, height }: { svg: string; width: number; height: number }): Promise<string> {
  return new Promise((resolve, reject) => {
    const scale = Math.min(2, 8000 / Math.max(width, height));
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const c2 = canvas.getContext("2d");
      if (!c2) return reject(new Error("canvas tidak tersedia"));
      c2.scale(scale, scale);
      c2.drawImage(img, 0, 0);
      resolve(canvas.toDataURL("image/png").split(",")[1]);
    };
    img.onerror = () => reject(new Error("gagal merender gambar"));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

export const mindmapModule: ModuleDef = {
  id: "mindmap",
  name: "Visualisasi",
  description: "Peta pikiran dari outline, catatan, sesi riset, analisis, atau perbandingan",
  icon: icons.mindmap,
  create,
};
