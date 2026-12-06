// Perbandingan — tabel keputusan berbobot (weighted decision matrix).
// Bandingkan beberapa opsi (vendor, tools, strategi) dengan kriteria yang diberi bobot.
// Skor 1–5 per sel ("makin tinggi makin baik"; untuk kriteria biaya, opsi termurah diberi skor tertinggi).
// Kriteria "wajib" menggugurkan opsi yang skornya 1–2 di kriteria itu, berapa pun totalnya.

import { escapeHtml, icons } from "../../ui/icons";
import { stampName } from "../notes/notes";
import { aiPaneOptions, mdCell, sendToAi, uid } from "../shared/send";
import type { ModuleContext, ModuleDef, ModuleInstance } from "../types";

export interface CmpOption {
  id: string;
  name: string;
  note: string;
}

export interface CmpCriterion {
  id: string;
  name: string;
  /** 1 (kurang penting) – 5 (sangat penting) */
  weight: number;
  /** Opsi dengan skor 1–2 di kriteria wajib dianggap gugur. */
  must: boolean;
}

export interface Comparison {
  version: 1;
  title: string;
  goal: string;
  options: CmpOption[];
  criteria: CmpCriterion[];
  /** `${criterionId}:${optionId}` → skor 1–5 (0 = belum dinilai) */
  scores: Record<string, number>;
  aiPane: string | null;
  created: number;
}

export interface OptionResult {
  option: CmpOption;
  /** 0–100, dari bobot × skor dibagi nilai maksimum. */
  percent: number;
  /** Jumlah kriteria yang belum dinilai untuk opsi ini. */
  missing: number;
  /** Nama kriteria wajib yang skornya 1–2. */
  failed: string[];
  rank: number;
}

const h = escapeHtml;
const key = (c: string, o: string) => `${c}:${o}`;

export function blankComparison(): Comparison {
  return {
    version: 1,
    title: "",
    goal: "",
    options: [
      { id: uid(), name: "", note: "" },
      { id: uid(), name: "", note: "" },
    ],
    criteria: [
      { id: uid(), name: "", weight: 3, must: false },
      { id: uid(), name: "", weight: 3, must: false },
    ],
    scores: {},
    aiPane: null,
    created: Date.now(),
  };
}

export function parseComparison(raw: string): Comparison {
  const c = { ...blankComparison(), ...JSON.parse(raw) } as Comparison;
  c.scores ??= {};
  return c;
}

/** Hitung total berbobot dan peringkat. Opsi gugur selalu di bawah opsi yang lolos. */
export function results(c: Comparison): OptionResult[] {
  const maxTotal = c.criteria.reduce((s, cr) => s + cr.weight * 5, 0);
  const out = c.options.map((o) => {
    let total = 0;
    let missing = 0;
    const failed: string[] = [];
    for (const cr of c.criteria) {
      const v = c.scores[key(cr.id, o.id)] ?? 0;
      if (!v) missing++;
      total += cr.weight * v;
      if (cr.must && v > 0 && v <= 2) failed.push(cr.name.trim() || "kriteria wajib");
    }
    return { option: o, percent: maxTotal ? (total / maxTotal) * 100 : 0, missing, failed, rank: 0 };
  });
  const sorted = [...out].sort((a, b) => Number(a.failed.length > 0) - Number(b.failed.length > 0) || b.percent - a.percent);
  sorted.forEach((r, i) => (r.rank = i + 1));
  return out;
}

/** Kriteria yang paling membedakan dua opsi teratas (selisih bobot × skor terbesar). */
function decider(c: Comparison, a: CmpOption, b: CmpOption): CmpCriterion | null {
  let best: CmpCriterion | null = null;
  let gap = 0;
  for (const cr of c.criteria) {
    const d = cr.weight * ((c.scores[key(cr.id, a.id)] ?? 0) - (c.scores[key(cr.id, b.id)] ?? 0));
    if (d > gap) {
      gap = d;
      best = cr;
    }
  }
  return best;
}

export function comparisonMarkdown(c: Comparison): string {
  const res = results(c);
  const name = (o: CmpOption, i: number) => mdCell(o.name.trim() || `Opsi ${i + 1}`);
  const lines = [
    c.goal.trim() ? `**Tujuan keputusan:** ${c.goal.trim()}\n` : "",
    `| Kriteria | Bobot | ${c.options.map(name).join(" | ")} |`,
    `|---|---|${c.options.map(() => "---").join("|")}|`,
    ...c.criteria.map(
      (cr) =>
        `| ${mdCell(cr.name.trim() || "(tanpa nama)")}${cr.must ? " (wajib)" : ""} | ${cr.weight} | ${c.options
          .map((o) => String(c.scores[key(cr.id, o.id)] || "·"))
          .join(" | ")} |`
    ),
    `| **Total (%)** | | ${res.map((r) => `**${r.percent.toFixed(0)}**${r.failed.length ? " (gugur)" : ""}`).join(" | ")} |`,
    `| **Peringkat** | | ${res.map((r) => String(r.rank)).join(" | ")} |`,
  ];
  const notes = c.options.filter((o) => o.note.trim());
  if (notes.length) {
    lines.push("", "**Catatan & sumber per opsi:**", ...notes.map((o) => `- **${o.name.trim() || "Opsi"}:** ${o.note.trim().replace(/\n/g, " ")}`));
  }
  lines.push("", "_Skor 1–5, makin tinggi makin baik. Total = jumlah (bobot × skor) dibagi nilai maksimum._");
  return lines.filter((l, i) => l !== "" || i > 0).join("\n");
}

function create(root: HTMLElement, ctx: ModuleContext): ModuleInstance {
  let fileName = ctx.getState<{ file?: string }>()?.file ?? "";
  let c = blankComparison();
  let saveTimer: number | undefined;

  const save = () => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void saveNow(), 700);
  };
  const saveNow = async () => {
    window.clearTimeout(saveTimer);
    const has = c.goal.trim() || c.title.trim() || c.options.some((o) => o.name.trim()) || c.criteria.some((x) => x.name.trim());
    if (!has) return;
    if (!fileName) {
      fileName = stampName("json", "banding-");
      ctx.setState({ file: fileName });
    }
    await ctx.storage.write("compare", fileName, JSON.stringify(c, null, 2));
  };

  function renderResults(): void {
    const res = results(c);
    const scored = res.some((r) => r.missing < c.criteria.length);
    for (const r of res) {
      const td = root.querySelector<HTMLElement>(`[data-total="${r.option.id}"]`);
      if (!td) continue;
      td.innerHTML = scored
        ? `<b>${r.percent.toFixed(0)}%</b><span class="cmp-rank">#${r.rank}</span>${
            r.failed.length ? `<span class="cmp-fail" title="Skor 1–2 di kriteria wajib: ${h(r.failed.join(", "))}">gugur</span>` : ""
          }${r.missing ? `<span class="muted small">${r.missing} belum dinilai</span>` : ""}`
        : '<span class="muted">—</span>';
      td.classList.toggle("best", scored && r.rank === 1 && !r.failed.length);
    }
    const summary = root.querySelector<HTMLElement>(".cmp-summary");
    if (!summary) return;
    const ranked = [...res].sort((a, b) => a.rank - b.rank);
    const [first, second] = ranked;
    if (!scored || !first) {
      summary.innerHTML = "";
      return;
    }
    const nm = (r: OptionResult) => h(r.option.name.trim() || "opsi tanpa nama");
    const parts = [`Unggul sementara: <b>${nm(first)}</b> (${first.percent.toFixed(0)}%).`];
    if (first.failed.length) parts.push("Semua opsi gugur di kriteria wajib — longgarkan kriteria atau cari opsi lain.");
    if (second && !first.failed.length) {
      const gap = first.percent - second.percent;
      const d = decider(c, first.option, second.option);
      if (gap < 5) parts.push(`Selisih dengan <b>${nm(second)}</b> tipis (${gap.toFixed(1)} poin): ubah sedikit bobot, hasilnya bisa berbalik.`);
      if (d) parts.push(`Pembeda terbesar: <b>${h(d.name.trim() || "kriteria tanpa nama")}</b>.`);
    }
    if (res.some((r) => r.missing)) parts.push("Masih ada sel yang belum dinilai.");
    summary.innerHTML = parts.join(" ");
  }

  async function render(): Promise<void> {
    const saved = (await ctx.storage.list("compare")).filter((x) => x.name.endsWith(".json")).slice(0, 60);
    const scoreSel = (cr: CmpCriterion, o: CmpOption) => {
      const v = c.scores[key(cr.id, o.id)] ?? 0;
      return `<select class="cmp-score s${v}" data-score="${cr.id}" data-opt="${o.id}">${[0, 1, 2, 3, 4, 5]
        .map((n) => `<option value="${n}"${n === v ? " selected" : ""}>${n || "·"}</option>`)
        .join("")}</select>`;
    };
    root.innerHTML = `
      <div class="relay analysis compare">
        <div class="mod-toolbar">
          <input class="rl-title" data-f="title" placeholder="Judul perbandingan" value="${h(c.title)}" />
          <select class="rl-sessions" data-act-select="open" title="Buka perbandingan sebelumnya">
            <option value="">Perbandingan tersimpan…</option>
            ${saved.map((x) => `<option value="${h(x.name)}"${x.name === fileName ? " selected" : ""}>${h(x.name.replace(/^banding-|\.json$/g, ""))}</option>`).join("")}
          </select>
          <button class="icon-btn" data-act="new" title="Perbandingan baru">${icons.plus}</button>
          <button class="icon-btn" data-act="export" title="Ekspor ke Catatan">${icons.save}</button>
        </div>
        <div class="relay-scroll">
          <p class="relay-help">Tulis opsi yang mau dibandingkan dan kriteria penilaiannya. Beri <b>bobot</b> (1–5) sesuai pentingnya kriteria, lalu nilai tiap opsi <b>1–5, makin tinggi makin baik</b>. Untuk kriteria seperti harga, opsi paling murah diberi skor tertinggi. Centang <b>wajib</b> kalau opsi dengan skor 1–2 di kriteria itu langsung gugur.</p>
          <label class="rl-label">Tujuan keputusan</label>
          <textarea data-f="goal" rows="2" placeholder="Misalnya: memilih tools email marketing untuk toko online dengan 3.000 pelanggan">${h(c.goal)}</textarea>
          <div class="rl-inline wrap">
            <button class="btn" data-act="opt-add">${icons.plus}Opsi</button>
            <button class="btn" data-act="cr-add">${icons.plus}Kriteria</button>
          </div>
          <div class="ach-wrap"><table class="ach cmp">
            <thead><tr><th class="cr-col">Kriteria</th><th>Bobot</th><th>Wajib</th>${c.options
              .map(
                (o, i) => `<th class="opt-col" data-optcol="${o.id}"><div class="cmp-opt"><input data-o="name" value="${h(o.name)}" placeholder="Opsi ${i + 1}"/>
                <button class="icon-btn danger" data-act="opt-del" title="Hapus opsi">${icons.trash}</button></div></th>`
              )
              .join("")}</tr></thead>
            <tbody>${c.criteria
              .map(
                (cr) => `<tr data-cr="${cr.id}">
                <td class="cr-col"><div class="cmp-cr"><input data-c="name" value="${h(cr.name)}" placeholder="Misalnya: harga per bulan"/>
                  <button class="icon-btn danger" data-act="cr-del" title="Hapus kriteria">${icons.trash}</button></div></td>
                <td><select data-c="weight">${[1, 2, 3, 4, 5].map((n) => `<option value="${n}"${n === cr.weight ? " selected" : ""}>${n}</option>`).join("")}</select></td>
                <td class="center"><input type="checkbox" data-c="must"${cr.must ? " checked" : ""} title="Opsi dengan skor 1–2 di sini gugur"/></td>
                ${c.options.map((o) => `<td class="center">${scoreSel(cr, o)}</td>`).join("")}</tr>`
              )
              .join("")}</tbody>
            <tfoot>
              <tr><td class="cr-col"><b>Total berbobot</b><br><span class="muted small">jumlah (bobot × skor) ÷ nilai maksimum</span></td><td></td><td></td>${c.options
                .map((o) => `<td class="score cmp-total" data-total="${o.id}"></td>`)
                .join("")}</tr>
              <tr><td class="cr-col"><b>Catatan &amp; sumber</b></td><td></td><td></td>${c.options
                .map((o) => `<td data-optnote="${o.id}"><textarea data-o="note" rows="3" placeholder="Harga, link, kelebihan/kekurangan">${h(o.note)}</textarea></td>`)
                .join("")}</tr>
            </tfoot>
          </table></div>
          <p class="cmp-summary"></p>
          <div class="rl-inline wrap"><label class="rl-label">Minta bantuan AI</label><select data-f="aiPane">${aiPaneOptions(ctx, c.aiPane)}</select>
            <button class="btn" data-act="ask-fill">${icons.copy}Minta AI menilai</button>
            <button class="btn" data-act="ask-critique">${icons.copy}Minta AI mengkritik</button></div>
          <p class="muted small">Skor dari AI tetap perlu kamu cek: minta AI menyertakan alasan dan sumber, lalu verifikasi angka penting (harga, batas paket) di situs resminya.</p>
        </div>
      </div>`;
    renderResults();
  }

  const load = async (name: string) => {
    try {
      c = parseComparison(await ctx.storage.read("compare", name));
      fileName = name;
      ctx.setState({ file: name });
    } catch {
      ctx.app.toast("Perbandingan tidak bisa dibuka");
    }
    await render();
  };

  const crOf = (el: HTMLElement) => c.criteria.find((x) => x.id === el.closest<HTMLElement>("[data-cr]")?.dataset.cr);
  const optOf = (el: HTMLElement) => {
    const id = el.closest<HTMLElement>("[data-optcol], [data-optnote]");
    return c.options.find((o) => o.id === (id?.dataset.optcol ?? id?.dataset.optnote));
  };

  root.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement & HTMLTextAreaElement;
    if (t.dataset.f === "title" || t.dataset.f === "goal") c[t.dataset.f] = t.value;
    else if (t.dataset.o === "name" || t.dataset.o === "note") {
      const o = optOf(t);
      if (o) o[t.dataset.o] = t.value;
    } else if (t.dataset.c === "name") {
      const cr = crOf(t);
      if (cr) cr.name = t.value;
    } else return;
    save();
  });

  root.addEventListener("change", async (e) => {
    const t = e.target as HTMLSelectElement & HTMLInputElement;
    if (t.dataset.actSelect === "open" && t.value) {
      await saveNow();
      return load(t.value);
    }
    if (t.dataset.f === "aiPane") c.aiPane = t.value || null;
    else if (t.dataset.score && t.dataset.opt) {
      const v = Number(t.value);
      c.scores[key(t.dataset.score, t.dataset.opt)] = v;
      t.className = `cmp-score s${v}`;
      renderResults();
    } else if (t.dataset.c === "weight" || t.dataset.c === "must") {
      const cr = crOf(t);
      if (!cr) return;
      if (t.dataset.c === "weight") cr.weight = Number(t.value);
      else cr.must = t.checked;
      renderResults();
    } else return;
    save();
  });

  root.addEventListener("click", async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!btn) return;
    switch (btn.dataset.act) {
      case "opt-add":
        if (c.options.length >= 8) return ctx.app.toast("Maksimal 8 opsi supaya tabel tetap terbaca");
        c.options.push({ id: uid(), name: "", note: "" });
        break;
      case "opt-del": {
        const o = optOf(btn);
        if (c.options.length <= 2) return ctx.app.toast("Minimal dua opsi supaya bisa dibandingkan");
        c.options = c.options.filter((x) => x !== o);
        break;
      }
      case "cr-add":
        c.criteria.push({ id: uid(), name: "", weight: 3, must: false });
        break;
      case "cr-del": {
        const cr = crOf(btn);
        c.criteria = c.criteria.filter((x) => x !== cr);
        break;
      }
      case "ask-fill":
        return sendToAi(
          ctx,
          `Saya sedang membandingkan beberapa opsi dengan tabel keputusan berbobot.

${comparisonMarkdown(c)}

Tolong nilai setiap opsi untuk setiap kriteria dengan skor 1–5 (makin tinggi makin baik; untuk kriteria biaya, yang termurah skornya tertinggi).
Jawab dengan tabel Markdown yang sama (kolom: Kriteria, lalu satu kolom per opsi), lalu di bawahnya jelaskan alasan setiap skor beserta sumbernya (link).
Kalau data suatu opsi tidak kamu ketahui pasti atau mungkin sudah berubah (misalnya harga), tulis "perlu dicek" dan jangan menebak.`,
          c.aiPane
        );
      case "ask-critique":
        return sendToAi(
          ctx,
          `Ini tabel keputusan berbobot saya.

${comparisonMarkdown(c)}

Tolong kritik tabel ini:
1. Kriteria penting apa yang belum ada untuk tujuan ini?
2. Apakah bobotnya masuk akal? Mana yang terlalu tinggi atau terlalu rendah, dan kenapa?
3. Skor mana yang tampak tidak konsisten atau perlu bukti tambahan?
4. Opsi lain apa yang layak dipertimbangkan?
Jangan mengarang data atau sumber; kalau tidak yakin, katakan begitu.`,
          c.aiPane
        );
      case "new":
        await saveNow();
        fileName = "";
        ctx.setState({});
        c = blankComparison();
        break;
      case "export": {
        const title = c.title.trim() || c.goal.trim().slice(0, 80) || "Perbandingan opsi";
        await ctx.storage.write("notes", stampName("md"), `# ${title}\n\n${comparisonMarkdown(c)}\n`);
        return ctx.app.toast("Diekspor ke Catatan");
      }
      default:
        return;
    }
    save();
    void render();
  });

  void (async () => {
    if (fileName) await load(fileName);
    else await render();
  })();

  return {
    destroy: () => void saveNow(),
    focus: () => root.querySelector<HTMLTextAreaElement>('[data-f="goal"]')?.focus(),
    onPanesChanged: () => {
      const sel = root.querySelector<HTMLSelectElement>('select[data-f="aiPane"]');
      if (sel) sel.innerHTML = aiPaneOptions(ctx, c.aiPane);
    },
  };
}

export const compareModule: ModuleDef = {
  id: "compare",
  name: "Perbandingan",
  description: "Tabel keputusan berbobot: bandingkan opsi dengan kriteria dan skor",
  icon: icons.scale,
  create,
};
