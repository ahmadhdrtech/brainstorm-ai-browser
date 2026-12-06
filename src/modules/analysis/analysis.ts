// Analisis — matriks hipotesis tandingan (Analysis of Competing Hypotheses, Richards Heuer).
// Idenya: jangan cari bukti yang MENDUKUNG satu jawaban favorit. Tulis beberapa hipotesis,
// nilai setiap bukti terhadap SEMUA hipotesis, lalu lihat hipotesis mana yang paling sedikit DIBANTAH.
// Bukti yang nilainya sama untuk semua hipotesis tidak membantu membedakan (tidak diagnostik).

import { copyText } from "../../core/native";
import { escapeHtml, icons } from "../../ui/icons";
import { stampName, titleOf } from "../notes/notes";
import type { ModuleContext, ModuleDef, ModuleInstance } from "../types";

type Rating = "" | "++" | "+" | "0" | "-" | "--";
type Cred = "high" | "medium" | "low";

interface Evidence {
  id: string;
  text: string;
  source: string;
  cred: Cred;
  ratings: Record<string, Rating>; // id hipotesis → penilaian
}

interface Matrix {
  version: 1;
  title: string;
  question: string;
  hypotheses: { id: string; text: string }[];
  evidence: Evidence[];
  aiPane: string | null;
  created: number;
}

const RATINGS: [Rating, string][] = [
  ["", "·"],
  ["++", "++"],
  ["+", "+"],
  ["0", "0"],
  ["-", "−"],
  ["--", "−−"],
];
const CREDS: [Cred, string, number][] = [
  ["high", "Tinggi", 1],
  ["medium", "Sedang", 0.7],
  ["low", "Rendah", 0.4],
];
const h = escapeHtml;
const uid = () => Math.random().toString(36).slice(2, 9);
const credWeight = (c: Cred) => CREDS.find(([k]) => k === c)?.[2] ?? 1;

function blank(): Matrix {
  return {
    version: 1,
    title: "",
    question: "",
    hypotheses: [
      { id: uid(), text: "" },
      { id: uid(), text: "" },
      { id: uid(), text: "" },
    ],
    evidence: [],
    aiPane: null,
    created: Date.now(),
  };
}

/** Skor ketidakkonsistenan per hipotesis: − = 1, −− = 2, dikali bobot kredibilitas bukti. Makin kecil makin kuat. */
function scores(m: Matrix): Record<string, number> {
  const out: Record<string, number> = {};
  for (const hy of m.hypotheses) {
    out[hy.id] = m.evidence.reduce((sum, ev) => {
      const r = ev.ratings[hy.id] ?? "";
      const base = r === "-" ? 1 : r === "--" ? 2 : 0;
      return sum + base * credWeight(ev.cred);
    }, 0);
  }
  return out;
}

/** Bukti tidak diagnostik: sudah dinilai untuk semua hipotesis dan nilainya sama semua. */
function notDiagnostic(m: Matrix, ev: Evidence): boolean {
  const vals = m.hypotheses.map((hy) => ev.ratings[hy.id] ?? "");
  return m.hypotheses.length > 1 && vals.every((v) => v !== "") && vals.every((v) => v === vals[0]);
}

function toMarkdown(m: Matrix): string {
  const hs = m.hypotheses;
  const sc = scores(m);
  const cell = (v: string) => v.replace(/\|/g, "\\|").replace(/\n/g, " ");
  const lines = [
    `**Pertanyaan:** ${m.question.trim() || "-"}`,
    "",
    ...hs.map((hy, i) => `- **H${i + 1}:** ${hy.text.trim() || "(kosong)"}`),
    "",
    `| Bukti | Kredibilitas | ${hs.map((_, i) => `H${i + 1}`).join(" | ")} |`,
    `|---|---|${hs.map(() => "---").join("|")}|`,
    ...m.evidence.map(
      (ev) =>
        `| ${cell(ev.text)}${ev.source.trim() ? ` (${cell(ev.source)})` : ""} | ${CREDS.find(([k]) => k === ev.cred)?.[1]} | ${hs
          .map((hy) => ev.ratings[hy.id] || "·")
          .join(" | ")} |`
    ),
    `| **Skor ketidakkonsistenan** (makin kecil makin kuat) | | ${hs.map((hy) => sc[hy.id].toFixed(1)).join(" | ")} |`,
  ];
  return lines.join("\n");
}

function create(root: HTMLElement, ctx: ModuleContext): ModuleInstance {
  let fileName = ctx.getState<{ file?: string }>()?.file ?? "";
  let m = blank();
  let saveTimer: number | undefined;

  const save = () => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void saveNow(), 700);
  };
  const saveNow = async () => {
    window.clearTimeout(saveTimer);
    const has = m.question.trim() || m.evidence.length || m.hypotheses.some((x) => x.text.trim());
    if (!has) return;
    if (!fileName) {
      fileName = stampName("json", "analisis-");
      ctx.setState({ file: fileName });
    }
    await ctx.storage.write("analysis", fileName, JSON.stringify(m, null, 2));
  };

  const paneOptions = () => {
    const panes = ctx.app.listWebPanes();
    return `<option value="">— pilih panel AI —</option>${panes
      .map((p) => `<option value="${p.id}"${p.id === m.aiPane ? " selected" : ""}>Panel ${p.number} · ${h(p.title)}</option>`)
      .join("")}`;
  };

  function renderScores(): void {
    const sc = scores(m);
    const vals = m.hypotheses.map((hy) => sc[hy.id]);
    const min = Math.min(...vals);
    const rated = m.evidence.some((ev) => Object.values(ev.ratings).some(Boolean));
    root.querySelectorAll<HTMLElement>("[data-score]").forEach((td) => {
      const v = sc[td.dataset.score!] ?? 0;
      td.textContent = v.toFixed(1);
      td.classList.toggle("best", rated && v === min && vals.filter((x) => x === min).length < vals.length);
    });
    root.querySelectorAll<HTMLElement>("tr[data-ev]").forEach((tr) => {
      const ev = m.evidence.find((e) => e.id === tr.dataset.ev);
      tr.classList.toggle("nondiag", !!ev && notDiagnostic(m, ev));
    });
  }

  async function render(): Promise<void> {
    const saved = (await ctx.storage.list("analysis")).filter((x) => x.name.endsWith(".json")).slice(0, 60);
    const relay = (await ctx.storage.list("relay")).filter((x) => x.name.endsWith(".json")).slice(0, 30);
    const hs = m.hypotheses;
    const ratingSel = (ev: Evidence, hid: string) => {
      const v = ev.ratings[hid] ?? "";
      return `<select data-rate="${hid}" class="rate r${v === "" ? "x" : v.replace(/-/g, "m").replace(/\+/g, "p")}">${RATINGS.map(
        ([k, l]) => `<option value="${k}"${k === v ? " selected" : ""}>${l}</option>`
      ).join("")}</select>`;
    };
    root.innerHTML = `
      <div class="relay analysis">
        <div class="mod-toolbar">
          <input class="rl-title" data-f="title" placeholder="Judul analisis" value="${h(m.title)}" />
          <select class="rl-sessions" data-act-select="open" title="Buka analisis sebelumnya">
            <option value="">Analisis tersimpan…</option>
            ${saved.map((x) => `<option value="${h(x.name)}"${x.name === fileName ? " selected" : ""}>${h(x.name.replace(/^analisis-|\.json$/g, ""))}</option>`).join("")}
          </select>
          <button class="icon-btn" data-act="new" title="Analisis baru">${icons.plus}</button>
          <button class="icon-btn" data-act="export" title="Ekspor ke Catatan">${icons.save}</button>
        </div>
        <div class="relay-scroll">
          <p class="relay-help">Tulis beberapa hipotesis yang bersaing, lalu nilai <b>setiap bukti terhadap semua hipotesis</b>. Hipotesis terkuat adalah yang <b>paling sedikit dibantah</b> bukti (skor paling kecil), bukan yang paling banyak didukung. Baris abu-abu = bukti yang tidak membantu membedakan hipotesis.</p>
          <label class="rl-label">Pertanyaan</label>
          <textarea data-f="question" rows="2" placeholder="Misalnya: kenapa trafik organik website turun 40% bulan ini?">${h(m.question)}</textarea>
          <label class="rl-label">Hipotesis</label>
          <div class="hyp-list">${hs
            .map(
              (hy, i) => `<div class="rl-inline" data-hyp="${hy.id}"><span class="rl-num">H${i + 1}</span>
              <input data-h="text" value="${h(hy.text)}" placeholder="Penjelasan yang mungkin"/>
              <button class="icon-btn danger" data-act="hyp-del" title="Hapus hipotesis">${icons.trash}</button></div>`
            )
            .join("")}</div>
          <div class="rl-actions"><button class="btn" data-act="hyp-add">${icons.plus}Hipotesis</button></div>

          <div class="rl-inline wrap"><label class="rl-label">Bukti</label><span class="spacer"></span>
            <button class="btn primary" data-act="ev-add">${icons.plus}Bukti</button>
            ${
              relay.length
                ? `<select data-act-select="import" title="Ambil klaim dari sesi Diskusi & Audit"><option value="">Ambil klaim dari sesi Diskusi & Audit…</option>${relay
                    .map((x) => `<option value="${h(x.name)}">${h(x.name.replace(/^(relay|riset)-|\.json$/g, ""))}</option>`)
                    .join("")}</select>`
                : ""
            }
          </div>
          <p class="muted small">Nilai: <b>++</b> sangat konsisten · <b>+</b> konsisten · <b>0</b> netral / tidak relevan · <b>−</b> tidak konsisten · <b>−−</b> sangat tidak konsisten (membantah).</p>
          <div class="ach-wrap"><table class="ach">
            <thead><tr><th class="ev-col">Bukti &amp; sumber</th><th>Kredibilitas</th>${hs.map((_, i) => `<th>H${i + 1}</th>`).join("")}<th></th></tr></thead>
            <tbody>${
              m.evidence.length
                ? m.evidence
                    .map(
                      (ev) => `<tr data-ev="${ev.id}">
                  <td class="ev-col"><textarea data-e="text" rows="2" placeholder="Bukti / fakta / data">${h(ev.text)}</textarea>
                    <input data-e="source" value="${h(ev.source)}" placeholder="Sumber" spellcheck="false"/></td>
                  <td><select data-e="cred">${CREDS.map(([k, l]) => `<option value="${k}"${k === ev.cred ? " selected" : ""}>${l}</option>`).join("")}</select></td>
                  ${hs.map((hy) => `<td>${ratingSel(ev, hy.id)}</td>`).join("")}
                  <td><button class="icon-btn danger" data-act="ev-del" title="Hapus bukti">${icons.trash}</button></td></tr>`
                    )
                    .join("")
                : `<tr><td colspan="${hs.length + 3}" class="muted small">Belum ada bukti. Tambahkan bukti, atau ambil klaim dari sesi Diskusi & Audit.</td></tr>`
            }</tbody>
            <tfoot><tr><td class="ev-col"><b>Skor ketidakkonsistenan</b><br><span class="muted small">− = 1, −− = 2, dikali kredibilitas. Makin kecil makin kuat.</span></td><td></td>${hs
              .map((hy) => `<td data-score="${hy.id}" class="score"></td>`)
              .join("")}<td></td></tr></tfoot>
          </table></div>

          <div class="rl-inline wrap"><label class="rl-label">Minta AI mengkritik matriks</label><select data-f="aiPane">${paneOptions()}</select>
            <button class="btn" data-act="ask-ai">${icons.copy}Salin &amp; buka panel</button></div>
        </div>
      </div>`;
    renderScores();
  }

  const load = async (name: string) => {
    try {
      m = { ...blank(), ...JSON.parse(await ctx.storage.read("analysis", name)) };
      fileName = name;
      ctx.setState({ file: name });
    } catch {
      ctx.app.toast("Analisis tidak bisa dibuka");
    }
    await render();
  };

  const evOf = (el: HTMLElement) => m.evidence.find((e) => e.id === el.closest<HTMLElement>("[data-ev]")?.dataset.ev);

  root.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement & HTMLTextAreaElement;
    if (t.dataset.f === "title" || t.dataset.f === "question") m[t.dataset.f] = t.value;
    else if (t.dataset.h) {
      const hy = m.hypotheses.find((x) => x.id === t.closest<HTMLElement>("[data-hyp]")?.dataset.hyp);
      if (hy) hy.text = t.value;
    } else if (t.dataset.e === "text" || t.dataset.e === "source") {
      const ev = evOf(t);
      if (ev) ev[t.dataset.e] = t.value;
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
      try {
        const session = JSON.parse(await ctx.storage.read("relay", t.value));
        const claims: { text?: string; source?: string; status?: string }[] = session.claims ?? [];
        const added = claims.filter((c) => c.text?.trim());
        for (const c of added) {
          m.evidence.push({
            id: uid(),
            text: c.text!.trim(),
            source: c.source ?? "",
            cred: c.status === "verified" ? "high" : c.status === "contradicted" || c.status === "unverifiable" ? "low" : "medium",
            ratings: {},
          });
        }
        if (!m.question.trim() && session.topic) m.question = String(session.topic);
        ctx.app.toast(added.length ? `${added.length} klaim ditambahkan sebagai bukti` : "Sesi itu belum punya klaim");
      } catch {
        ctx.app.toast("Sesi tidak bisa dibaca");
      }
      save();
      return render();
    }
    if (t.dataset.f === "aiPane") m.aiPane = t.value || null;
    else if (t.dataset.e === "cred") {
      const ev = evOf(t);
      if (ev) ev.cred = t.value as Cred;
      renderScores();
    } else if (t.dataset.rate) {
      const ev = evOf(t);
      if (ev) ev.ratings[t.dataset.rate] = t.value as Rating;
      t.className = `rate r${t.value === "" ? "x" : t.value.replace(/-/g, "m").replace(/\+/g, "p")}`;
      renderScores();
    } else return;
    save();
  });

  root.addEventListener("click", async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!btn) return;
    switch (btn.dataset.act) {
      case "hyp-add":
        m.hypotheses.push({ id: uid(), text: "" });
        break;
      case "hyp-del": {
        const id = btn.closest<HTMLElement>("[data-hyp]")?.dataset.hyp;
        if (m.hypotheses.length <= 2) return ctx.app.toast("Minimal dua hipotesis supaya bisa dibandingkan");
        m.hypotheses = m.hypotheses.filter((x) => x.id !== id);
        break;
      }
      case "ev-add":
        m.evidence.push({ id: uid(), text: "", source: "", cred: "medium", ratings: {} });
        break;
      case "ev-del": {
        const ev = evOf(btn);
        m.evidence = m.evidence.filter((x) => x !== ev);
        break;
      }
      case "ask-ai": {
        const prompt = `Saya sedang menganalisis pertanyaan ini dengan metode Analysis of Competing Hypotheses (ACH):

${toMarkdown(m)}

Tolong kritik matriks ini:
1. Apakah ada hipotesis penting yang belum ada?
2. Apakah penilaian konsistensi saya (++, +, 0, −, −−) ada yang keliru? Jelaskan.
3. Bukti apa yang belum ada tapi bisa paling efektif membedakan hipotesis-hipotesis ini? Sebutkan cara mencarinya.
Jangan mengarang sumber; kalau sesuatu tidak bisa kamu verifikasi, katakan begitu.`;
        await copyText(prompt);
        const pane = ctx.app.listWebPanes().find((p) => p.id === m.aiPane);
        if (pane) {
          ctx.app.focusPane(pane.id);
          ctx.app.toast(`Disalin. Klik kolom chat di panel ${pane.number}, lalu Ctrl+V dan kirim.`);
        } else ctx.app.toast("Disalin ke clipboard. Pilih panel AI supaya bisa langsung pindah.");
        return;
      }
      case "new":
        await saveNow();
        fileName = "";
        ctx.setState({});
        m = blank();
        break;
      case "export": {
        const title = m.title.trim() || titleOf(m.question) || "Analisis hipotesis";
        await ctx.storage.write("notes", stampName("md"), `# ${title}\n\n${toMarkdown(m)}\n`);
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
    focus: () => root.querySelector<HTMLTextAreaElement>('[data-f="question"]')?.focus(),
    onPanesChanged: () => {
      const sel = root.querySelector<HTMLSelectElement>('select[data-f="aiPane"]');
      if (sel) sel.innerHTML = paneOptions();
    },
  };
}

export const analysisModule: ModuleDef = {
  id: "analysis",
  name: "Analisis",
  description: "Matriks hipotesis tandingan (ACH): bandingkan beberapa penjelasan terhadap bukti",
  icon: icons.grid,
  create,
};
