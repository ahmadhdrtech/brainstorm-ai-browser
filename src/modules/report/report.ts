// Dokumentasi — menyusun hasil riset menjadi laporan yang rapi.
// Bahan: sesi Diskusi & Audit, matriks Analisis, tabel Perbandingan, dan Catatan.
// App menyusun draf Markdown dari bahan itu (klaim + status verifikasi, hasil audit,
// yang masih perlu dicek, daftar sumber). Draf bisa diedit bebas, dirapikan dengan
// bantuan AI, lalu diekspor ke Word (.docx), PDF (lewat dialog cetak), HTML, atau Markdown.

import { escapeHtml, icons } from "../../ui/icons";
import { achMarkdown, blankMatrix } from "../analysis/analysis";
import { comparisonMarkdown, parseComparison } from "../compare/compare";
import { renderMarkdown, stampName, titleOf } from "../notes/notes";
import { STATUS, statusLabel, upgradeSession, type Session } from "../relay/relay";
import { markdownToDocxBase64, markdownToHtmlDocument, printMarkdown, safeFileName, saveBinaryFile, saveTextFile } from "../shared/export";
import { aiPaneOptions, mdCell, sendToAi } from "../shared/send";
import type { ModuleContext, ModuleDef, ModuleInstance } from "../types";

type SourceKind = "relay" | "analysis" | "compare" | "notes";

interface ReportSource {
  kind: SourceKind;
  name: string;
}

interface Include {
  claims: boolean;
  audits: boolean;
  openItems: boolean;
  sources: boolean;
  transcript: boolean;
}

interface Report {
  version: 1;
  title: string;
  author: string;
  sources: ReportSource[];
  include: Include;
  markdown: string;
  /** true kalau draf sudah diedit tangan (jangan ditimpa tanpa konfirmasi). */
  edited: boolean;
  aiPane: string | null;
  created: number;
}

const KIND_LABEL: Record<SourceKind, string> = {
  relay: "Sesi Diskusi & Audit",
  analysis: "Analisis",
  compare: "Perbandingan",
  notes: "Catatan",
};
const PREFIX: Record<SourceKind, RegExp> = {
  relay: /^(relay|riset)-|\.json$/g,
  analysis: /^analisis-|\.json$/g,
  compare: /^banding-|\.json$/g,
  notes: /\.md$/g,
};

const h = escapeHtml;

function blank(): Report {
  return {
    version: 1,
    title: "",
    author: "",
    sources: [],
    include: { claims: true, audits: true, openItems: true, sources: true, transcript: false },
    markdown: "",
    edited: false,
    aiPane: null,
    created: Date.now(),
  };
}

/** Turunkan level heading Markdown (# → ##) supaya isi catatan pas di bawah bagian laporan. */
function demote(md: string, by = 2): string {
  let fence = false;
  return md
    .split("\n")
    .map((line) => {
      if (/^\s*```/.test(line)) fence = !fence;
      if (fence) return line;
      const m = /^(#{1,6})\s/.exec(line);
      return m ? `${"#".repeat(Math.min(6, m[1].length + by))}${line.slice(m[1].length)}` : line;
    })
    .join("\n");
}

const URL_RE = /https?:\/\/[^\s)<>\]|"']+/g;

interface Loaded {
  kind: SourceKind;
  name: string;
  title: string;
  relay?: Session;
  md?: string;
}

async function loadSource(ctx: ModuleContext, src: ReportSource): Promise<Loaded | null> {
  try {
    const raw = await ctx.storage.read(src.kind, src.name);
    if (src.kind === "relay") {
      const s = upgradeSession(JSON.parse(raw));
      return { ...src, title: s.title.trim() || titleOf(s.topic) || "Sesi riset", relay: s };
    }
    if (src.kind === "analysis") {
      const m = { ...blankMatrix(), ...JSON.parse(raw) };
      return { ...src, title: m.title.trim() || titleOf(m.question) || "Analisis hipotesis", md: achMarkdown(m) };
    }
    if (src.kind === "compare") {
      const c = parseComparison(raw);
      return { ...src, title: c.title.trim() || c.goal.trim().slice(0, 80) || "Perbandingan opsi", md: comparisonMarkdown(c) };
    }
    const lines = raw.split("\n");
    const first = lines.findIndex((l) => l.trim());
    const body = first >= 0 && /^#\s/.test(lines[first]) ? lines.slice(first + 1).join("\n").trim() : raw.trim();
    return { ...src, title: titleOf(raw), md: demote(body) };
  } catch {
    return null;
  }
}

/** Susun draf laporan dari bahan. */
async function buildDraft(ctx: ModuleContext, r: Report): Promise<string> {
  const loaded = (await Promise.all(r.sources.map((s) => loadSource(ctx, s)))).filter((x): x is Loaded => !!x);
  const sessions = loaded.filter((l) => l.relay);
  const title = r.title.trim() || sessions[0]?.title || loaded[0]?.title || "Laporan riset";
  const date = new Date().toLocaleDateString("id-ID", { dateStyle: "long" });
  const out: string[] = [`# ${title}`, "", `_${date}${r.author.trim() ? ` · ${r.author.trim()}` : ""} · disusun dengan Brainstorm AI_`, ""];

  out.push("## Ringkasan", "", "_Tulis 3–5 kalimat: pertanyaan yang dijawab, temuan utama, dan rekomendasi. Bisa juga minta AI merapikan draf ini._", "");

  const topics = sessions.map((l) => l.relay!.topic.trim()).filter(Boolean);
  if (topics.length) {
    out.push("## Pertanyaan & tujuan", "");
    for (const t of topics) out.push(topics.length > 1 ? `- ${t.replace(/\n/g, " ")}` : t, "");
    if (topics.length > 1) out.push("");
  }

  out.push("## Temuan", "");
  if (!loaded.length) out.push("_Belum ada bahan. Tambahkan sesi, analisis, perbandingan, atau catatan di bagian Bahan._", "");
  const urls = new Set<string>();
  for (const l of loaded) {
    if (l.relay) {
      const s = l.relay;
      out.push(`### ${l.title}`, "");
      if (r.include.claims && s.claims.length) {
        const order = STATUS.map(([k]) => k);
        const claims = [...s.claims].filter((c) => c.text.trim()).sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
        out.push("| Klaim | Status | Sumber |", "|---|---|---|");
        for (const c of claims) out.push(`| ${mdCell(c.text.trim())} | ${statusLabel(c.status)} | ${mdCell(c.source.trim()) || "-"} |`);
        out.push("");
        const n = (k: string) => s.claims.filter((c) => c.status === k).length;
        out.push(
          `_${s.claims.length} klaim: ${n("verified")} terverifikasi, ${n("contradicted")} bertentangan, ${n("unverifiable")} tidak bisa diverifikasi, ${n("unchecked")} belum dicek._`,
          ""
        );
      }
      if (s.conclusion.trim()) out.push("**Kesimpulan sesi:**", "", s.conclusion.trim(), "");
      for (const c of s.claims) (c.source.match(URL_RE) ?? []).forEach((u) => urls.add(u));
    } else if (l.md) {
      out.push(`### ${KIND_LABEL[l.kind]}: ${l.title}`, "", l.md.trim(), "");
      (l.md.match(URL_RE) ?? []).forEach((u) => urls.add(u));
    }
  }

  const rounds = sessions.flatMap((l) => l.relay!.audits.filter((a) => a.result.trim()).map((a) => ({ ...a, session: l.title })));
  if (r.include.audits && rounds.length) {
    out.push("## Hasil audit", "", "_Audit dilakukan oleh AI yang tidak ikut berdiskusi, supaya penilaiannya independen._", "");
    for (const a of rounds) {
      out.push(`### ${a.auditor.trim() || "Auditor"}${sessions.length > 1 ? ` — ${a.session}` : ""}`, "", demote(a.result.trim(), 3), "");
      (a.result.match(URL_RE) ?? []).forEach((u) => urls.add(u));
    }
  }

  if (r.include.openItems) {
    const open = sessions.flatMap((l) => l.relay!.claims.filter((c) => c.text.trim() && (c.status === "unchecked" || c.status === "unverifiable")));
    if (open.length) {
      out.push("## Yang masih perlu dicek", "");
      for (const c of open) out.push(`- [ ] ${c.text.trim().replace(/\n/g, " ")} _(${statusLabel(c.status).toLowerCase()})_`);
      out.push("");
    }
  }

  if (r.include.sources && urls.size) {
    out.push("## Sumber", "");
    [...urls].sort().forEach((u, i) => out.push(`${i + 1}. ${u}`));
    out.push("");
  }

  if (r.include.transcript) {
    for (const l of sessions.filter((x) => x.relay!.transcript.trim())) {
      out.push(`## Lampiran: transkrip diskusi${sessions.length > 1 ? ` — ${l.title}` : ""}`, "", "```text", l.relay!.transcript.trim(), "```", "");
    }
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

const POLISH_PROMPT = (md: string) => `Rapikan draf laporan riset di bawah ini menjadi laporan yang enak dibaca, dalam bahasa Indonesia yang jelas.

Aturan:
- Jangan menambah fakta, angka, atau sumber baru. Semua isi harus berasal dari draf.
- Pertahankan status verifikasi setiap klaim (Terverifikasi, Bertentangan, Tidak bisa diverifikasi, Belum dicek). Klaim yang belum terverifikasi jangan ditulis seolah-olah fakta.
- Isi bagian "Ringkasan" (3–5 kalimat) berdasarkan isi draf.
- Kalau ada hasil audit yang saling bertentangan, sebutkan perbedaannya.
- Pertahankan daftar sumber dan bagian "Yang masih perlu dicek".
- Jawab HANYA dengan laporan lengkap dalam format Markdown.

--- DRAF ---
${md}`;

function create(root: HTMLElement, ctx: ModuleContext): ModuleInstance {
  const st = ctx.getState<{ file?: string; fromRelay?: string; view?: "edit" | "preview" }>() ?? {};
  let fileName = st.file ?? "";
  let view: "edit" | "preview" = st.view ?? "preview";
  let r = blank();
  let saveTimer: number | undefined;
  let sourcesOpen = true;

  const persist = () => ctx.setState({ file: fileName || undefined, view });
  const save = () => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void saveNow(), 700);
  };
  const saveNow = async () => {
    window.clearTimeout(saveTimer);
    if (!r.markdown.trim() && !r.sources.length && !r.title.trim()) return;
    if (!fileName) {
      fileName = stampName("json", "laporan-");
      persist();
    }
    await ctx.storage.write("reports", fileName, JSON.stringify(r, null, 2));
  };

  const regenerate = async (force = false) => {
    if (r.edited && !force && !confirm("Draf sudah kamu edit. Susun ulang dari bahan akan menimpa editanmu. Lanjutkan?")) return;
    r.markdown = await buildDraft(ctx, r);
    r.edited = false;
    save();
    await render();
  };

  async function render(): Promise<void> {
    const [saved, relay, analysis, compare, notes] = await Promise.all(
      (["reports", "relay", "analysis", "compare", "notes"] as const).map(async (k) =>
        (await ctx.storage.list(k)).filter((x) => x.name.endsWith(k === "notes" ? ".md" : ".json")).slice(0, 60)
      )
    );
    const noteTitles = await Promise.all(notes.slice(0, 40).map(async (n) => ({ name: n.name, title: titleOf(await ctx.storage.read("notes", n.name)) })));
    const label = (s: ReportSource) =>
      s.kind === "notes" ? noteTitles.find((n) => n.name === s.name)?.title ?? s.name : s.name.replace(PREFIX[s.kind], "");
    const has = (k: SourceKind, n: string) => r.sources.some((s) => s.kind === k && s.name === n);
    const group = (k: SourceKind, items: { name: string; title?: string }[]) =>
      items.length
        ? `<optgroup label="${KIND_LABEL[k]}">${items
            .filter((x) => !has(k, x.name))
            .map((x) => `<option value="${k}|${h(x.name)}">${h(x.title ?? x.name.replace(PREFIX[k], ""))}</option>`)
            .join("")}</optgroup>`
        : "";
    const inc = (k: keyof Include, text: string) =>
      `<label class="st-check"><input type="checkbox" data-inc="${k}"${r.include[k] ? " checked" : ""}/> ${text}</label>`;

    root.innerHTML = `
      <div class="relay report">
        <div class="mod-toolbar">
          <input class="rl-title" data-f="title" placeholder="Judul laporan" value="${h(r.title)}" />
          <select class="rl-sessions" data-act-select="open" title="Buka laporan sebelumnya">
            <option value="">Laporan tersimpan…</option>
            ${saved.map((x) => `<option value="${h(x.name)}"${x.name === fileName ? " selected" : ""}>${h(x.name.replace(/^laporan-|\.json$/g, ""))}</option>`).join("")}
          </select>
          <button class="icon-btn" data-act="new" title="Laporan baru">${icons.plus}</button>
        </div>
        <div class="relay-scroll">
          <section class="rp-sources${sourcesOpen ? "" : " closed"}">
            <button class="rp-toggle" data-act="toggle-sources">${sourcesOpen ? icons.down : icons.forward}<b>Bahan laporan</b> <span class="count">${r.sources.length}</span></button>
            <div class="rp-body">
              <div class="rp-chips">${
                r.sources.length
                  ? r.sources
                      .map(
                        (s, i) => `<span class="rp-chip k-${s.kind}"><span class="muted">${KIND_LABEL[s.kind]}</span> ${h(label(s))}
                    <button data-act="src-del" data-i="${i}" title="Keluarkan dari laporan">×</button></span>`
                      )
                      .join("")
                  : '<span class="muted small">Belum ada bahan. Pilih sesi, analisis, perbandingan, atau catatan di bawah.</span>'
              }</div>
              <div class="rl-inline wrap">
                <select data-act-select="add"><option value="">+ Tambah bahan…</option>${group("relay", relay)}${group("analysis", analysis)}${group("compare", compare)}${group("notes", noteTitles)}</select>
                <input class="rp-author" data-f="author" value="${h(r.author)}" placeholder="Penulis (opsional)"/>
              </div>
              <div class="audit-opts">${inc("claims", "Tabel klaim")}${inc("audits", "Hasil audit")}${inc("openItems", "Yang masih perlu dicek")}${inc("sources", "Daftar sumber")}${inc("transcript", "Lampiran transkrip")}</div>
              <div class="rl-actions"><button class="btn primary" data-act="build">${icons.reload}${r.markdown.trim() ? "Susun ulang draf dari bahan" : "Susun draf"}</button>
                ${r.edited ? '<span class="muted small">Draf sudah kamu edit.</span>' : ""}</div>
            </div>
          </section>

          <div class="rl-inline wrap rp-bar">
            <div class="seg"><button data-view="edit"${view === "edit" ? ' class="active"' : ""}>${icons.edit}Tulis</button><button data-view="preview"${view === "preview" ? ' class="active"' : ""}>${icons.eye}Pratinjau</button></div>
            <span class="spacer"></span>
            <button class="btn" data-act="export-docx" title="Simpan sebagai dokumen Word">${icons.download}Word</button>
            <button class="btn" data-act="print" title="Buka di browser untuk dicetak atau disimpan sebagai PDF">${icons.download}PDF / cetak</button>
            <button class="btn" data-act="export-html" title="Simpan sebagai halaman HTML">HTML</button>
            <button class="btn" data-act="export-md" title="Simpan sebagai Markdown">.md</button>
            <button class="btn" data-act="to-notes" title="Salin laporan ke Catatan">${icons.save}Catatan</button>
          </div>
          ${
            view === "edit"
              ? `<textarea class="rp-editor mono" data-f="markdown" spellcheck="false" placeholder="Susun draf dari bahan, atau tulis laporan langsung di sini (Markdown).">${h(r.markdown)}</textarea>`
              : `<div class="rp-preview md">${r.markdown.trim() ? "" : '<p class="muted">Belum ada isi. Tambahkan bahan lalu tekan <b>Susun draf</b>.</p>'}</div>`
          }
          <div class="rl-inline wrap"><label class="rl-label">Rapikan dengan AI</label><select data-f="aiPane">${aiPaneOptions(ctx, r.aiPane)}</select>
            <button class="btn" data-act="polish">${icons.copy}Kirim draf ke panel AI</button></div>
          <p class="muted small">AI diminta merapikan bahasa tanpa menambah fakta. Tempel hasilnya di mode <b>Tulis</b> (Ctrl+A lalu Ctrl+V), lalu baca ulang: pastikan status klaim dan sumbernya tidak berubah.</p>
        </div>
      </div>`;
    const pv = root.querySelector<HTMLElement>(".rp-preview");
    if (pv && r.markdown.trim()) renderMarkdown(pv, r.markdown);
  }

  const load = async (name: string) => {
    try {
      r = { ...blank(), ...JSON.parse(await ctx.storage.read("reports", name)) };
      fileName = name;
      persist();
    } catch {
      ctx.app.toast("Laporan tidak bisa dibuka");
    }
    await render();
  };

  const docTitle = () => r.title.trim() || titleOf(r.markdown) || "Laporan riset";

  root.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement & HTMLTextAreaElement;
    if (t.dataset.f === "title" || t.dataset.f === "author") r[t.dataset.f] = t.value;
    else if (t.dataset.f === "markdown") {
      r.markdown = t.value;
      r.edited = true;
    } else return;
    save();
  });

  root.addEventListener("change", async (e) => {
    const t = e.target as HTMLSelectElement & HTMLInputElement;
    if (t.dataset.actSelect === "open" && t.value) {
      await saveNow();
      return load(t.value);
    }
    if (t.dataset.actSelect === "add" && t.value) {
      const [kind, ...rest] = t.value.split("|");
      r.sources.push({ kind: kind as SourceKind, name: rest.join("|") });
      if (!r.edited || !r.markdown.trim()) return regenerate(true);
      ctx.app.toast("Bahan ditambahkan. Tekan Susun ulang untuk memasukkannya ke draf.");
    } else if (t.dataset.inc) {
      r.include[t.dataset.inc as keyof Include] = t.checked;
      if (!r.edited && r.markdown.trim()) return regenerate(true);
    } else if (t.dataset.f === "aiPane") r.aiPane = t.value || null;
    else return;
    save();
    if (t.dataset.actSelect === "add") void render();
  });

  root.addEventListener("click", async (e) => {
    const el = e.target as HTMLElement;
    const v = el.closest<HTMLElement>("[data-view]");
    if (v) {
      view = v.dataset.view as "edit" | "preview";
      persist();
      return void render();
    }
    const btn = el.closest<HTMLElement>("[data-act]");
    if (!btn) return;
    const name = safeFileName(docTitle(), "laporan");
    try {
      switch (btn.dataset.act) {
        case "toggle-sources":
          sourcesOpen = !sourcesOpen;
          return void render();
        case "src-del":
          r.sources.splice(Number(btn.dataset.i), 1);
          if (!r.edited && r.markdown.trim()) return regenerate(true);
          break;
        case "build":
          return regenerate();
        case "polish":
          if (!r.markdown.trim()) return ctx.app.toast("Draf masih kosong");
          return sendToAi(ctx, POLISH_PROMPT(r.markdown), r.aiPane);
        case "export-md":
          if (await saveTextFile(name, "md", "Markdown", r.markdown)) ctx.app.toast("Laporan disimpan sebagai Markdown");
          return;
        case "export-html":
          if (await saveTextFile(name, "html", "Halaman HTML", markdownToHtmlDocument(docTitle(), r.markdown))) ctx.app.toast("Laporan disimpan sebagai HTML");
          return;
        case "export-docx": {
          ctx.app.toast("Menyiapkan dokumen Word…");
          const b64 = await markdownToDocxBase64(docTitle(), r.markdown);
          if (await saveBinaryFile(name, "docx", "Dokumen Word", b64, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"))
            ctx.app.toast("Laporan disimpan sebagai dokumen Word");
          return;
        }
        case "print":
          await printMarkdown(docTitle(), r.markdown);
          return ctx.app.toast('Laporan dibuka di browser. Pilih printer "Save as PDF" untuk membuat PDF.');
        case "to-notes":
          await ctx.storage.write("notes", stampName("md"), r.markdown);
          return ctx.app.toast("Laporan disalin ke Catatan");
        case "new":
          await saveNow();
          fileName = "";
          r = blank();
          persist();
          break;
        default:
          return;
      }
    } catch (err) {
      return ctx.app.toast(`Gagal: ${err}`);
    }
    save();
    void render();
  });

  void (async () => {
    if (st.fromRelay) {
      // Dibuka dari tombol "Buat laporan" di Diskusi & Audit: laporan baru dengan sesi itu sebagai bahan.
      r = blank();
      r.sources = [{ kind: "relay", name: st.fromRelay }];
      fileName = "";
      r.markdown = await buildDraft(ctx, r);
      await saveNow();
      persist();
      await render();
    } else if (fileName) await load(fileName);
    else await render();
  })();

  return {
    destroy: () => void saveNow(),
    focus: () => root.querySelector<HTMLTextAreaElement>('[data-f="markdown"]')?.focus(),
    onPanesChanged: () => {
      const sel = root.querySelector<HTMLSelectElement>('select[data-f="aiPane"]');
      if (sel) sel.innerHTML = aiPaneOptions(ctx, r.aiPane);
    },
  };
}

export const reportModule: ModuleDef = {
  id: "report",
  name: "Dokumentasi",
  description: "Susun sesi, analisis, perbandingan, dan catatan menjadi laporan Word / PDF",
  icon: icons.report,
  create,
};
