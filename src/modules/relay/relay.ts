// Diskusi & Audit — alat bantu riset dengan AI, mengikuti alur:
//   1. Diskusi mendalam dengan SATU AI. Kamu yang mengkritik; pertanyaan dipilih dari bank pertanyaan
//      sesuai bagian yang terasa kurang meyakinkan (bukan template yang sama untuk semua).
//   2. Catat klaim penting, lalu verifikasi sendiri atau minta AI melacak sumbernya.
//   3. Audit independen oleh AI LAIN: cari klaim tidak valid, yang terlewat, dan bukti yang membantah.
// Semuanya semi-manual: app menyusun & menyalin teks, kamu yang menempel dan mengirim di situs AI.
// (Id modul tetap "relay" supaya panel dan sesi lama tetap terbuka.)

import { copyText } from "../../core/native";
import { settings } from "../../core/settings";
import { escapeHtml, icons } from "../../ui/icons";
import { stampName, titleOf } from "../notes/notes";
import type { ModuleContext, ModuleDef, ModuleInstance } from "../types";
import {
  buildAuditPrompt,
  claimCheckPrompt,
  DEFAULT_AUDIT,
  fillQuestion,
  QUESTION_GROUPS,
  QUESTIONS,
  type AuditOptions,
} from "./templates";

type ClaimStatus = "unchecked" | "verified" | "contradicted" | "unverifiable";
type Tab = "discuss" | "claims" | "audit";

interface Claim {
  id: string;
  text: string;
  status: ClaimStatus;
  source: string;
  checkedBy: "" | "me" | "ai";
}

interface Session {
  version: 2;
  title: string;
  topic: string;
  focus: string;
  composer: string;
  mainPane: string | null;
  auditPane: string | null;
  claims: Claim[];
  transcript: string;
  audit: AuditOptions;
  auditPrompt: string;
  auditEdited: boolean;
  auditResult: string;
  conclusion: string;
  created: number;
}

const STATUS: [ClaimStatus, string][] = [
  ["unchecked", "Belum dicek"],
  ["verified", "Terverifikasi"],
  ["contradicted", "Bertentangan"],
  ["unverifiable", "Tidak bisa diverifikasi"],
];
const statusLabel = (s: string) => STATUS.find(([k]) => k === s)?.[1] ?? s;
const h = escapeHtml;
const uid = () => Math.random().toString(36).slice(2, 9);

function blank(): Session {
  return {
    version: 2,
    title: "",
    topic: "",
    focus: "",
    composer: "",
    mainPane: null,
    auditPane: null,
    claims: [],
    transcript: "",
    audit: { ...DEFAULT_AUDIT },
    auditPrompt: "",
    auditEdited: false,
    auditResult: "",
    conclusion: "",
    created: Date.now(),
  };
}

/** Sesi Relay lama (v0.1–v0.3) diubah ke format baru supaya tetap bisa dibuka. */
function upgrade(raw: unknown): Session {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (r.version === 2) return { ...blank(), ...(r as Partial<Session>), audit: { ...DEFAULT_AUDIT, ...((r.audit as object) ?? {}) } };
  const steps = (r.steps as { answer?: string }[] | undefined) ?? [];
  return {
    ...blank(),
    title: String(r.title ?? ""),
    topic: String(r.question ?? ""),
    transcript: steps
      .map((s, i) => (s.answer?.trim() ? `--- Jawaban langkah ${i + 1} ---\n${s.answer.trim()}` : ""))
      .filter(Boolean)
      .join("\n\n"),
    created: Number(r.created ?? Date.now()),
  };
}

function create(root: HTMLElement, ctx: ModuleContext): ModuleInstance {
  const st = ctx.getState<{ session?: string; tab?: Tab }>() ?? {};
  let fileName = st.session ?? "";
  let tab: Tab = st.tab ?? "discuss";
  let s = blank();
  let saveTimer: number | undefined;
  let bulkOpen = false;
  let addingQuestion = false;

  const persistState = () => ctx.setState({ session: fileName || undefined, tab });

  const save = () => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void saveNow(), 700);
  };

  const saveNow = async () => {
    window.clearTimeout(saveTimer);
    const has = s.topic.trim() || s.composer.trim() || s.claims.length || s.transcript.trim() || s.conclusion.trim();
    if (!has) return;
    if (!fileName) {
      fileName = stampName("json", "riset-");
      persistState();
    }
    await ctx.storage.write("relay", fileName, JSON.stringify(s, null, 2));
  };

  const webPanes = () => ctx.app.listWebPanes();
  const paneLabel = (id: string | null) => {
    const p = webPanes().find((x) => x.id === id);
    return p ? `panel ${p.number} (${p.title})` : "";
  };
  const paneOptions = (selected: string | null) => {
    const panes = webPanes();
    const missing = selected && !panes.some((p) => p.id === selected);
    return `<option value="">— pilih panel AI —</option>${missing ? `<option value="${selected}" selected>(panel tidak tampil)</option>` : ""}${panes
      .map((p) => `<option value="${p.id}"${p.id === selected ? " selected" : ""}>Panel ${p.number} · ${h(p.title)}</option>`)
      .join("")}`;
  };

  const regenAudit = () => {
    if (s.auditEdited) return;
    s.auditPrompt = buildAuditPrompt(s.topic, s.transcript, s.claims, s.audit, statusLabel);
    const ta = root.querySelector<HTMLTextAreaElement>('[data-f="auditPrompt"]');
    if (ta && document.activeElement !== ta) ta.value = s.auditPrompt;
  };

  /** Salin teks, lalu pindah ke panel AI supaya tinggal Ctrl+V dan kirim. */
  const sendTo = async (text: string, paneId: string | null) => {
    if (!text.trim()) return ctx.app.toast("Belum ada teks untuk disalin");
    await copyText(text);
    const pane = webPanes().find((p) => p.id === paneId);
    if (pane) {
      ctx.app.focusPane(pane.id);
      ctx.app.toast(`Disalin. Klik kolom chat di panel ${pane.number}, lalu Ctrl+V dan kirim.`);
    } else ctx.app.toast("Disalin ke clipboard. Pilih panel AI supaya bisa langsung pindah.");
  };

  // ------------------------------------------------------------------ render
  const chip = (id: string, label: string, title: string, custom = false) =>
    `<span class="q-chip${custom ? " custom" : ""}"><button data-q="${h(id)}" title="${h(title)}">${h(label)}</button>${
      custom ? `<button class="q-del" data-act="q-del" data-id="${h(id)}" title="Hapus pertanyaan ini">×</button>` : ""
    }</span>`;

  function renderDiscuss(): string {
    const custom = settings.current.questions ?? [];
    return `
      <label class="rl-label">Topik &amp; tujuan riset</label>
      <textarea data-f="topic" rows="2" placeholder="Misalnya: faktor ranking Google untuk website sekolah — untuk menentukan prioritas SEO">${h(s.topic)}</textarea>
      <div class="rl-inline"><label class="rl-label">AI untuk diskusi</label><select data-f="mainPane">${paneOptions(s.mainPane)}</select></div>
      <label class="rl-label">Bagian yang terasa kurang meyakinkan <span class="muted">(opsional, tempel dari jawaban AI)</span></label>
      <textarea data-f="focus" rows="2" placeholder="Kalimat atau klaim yang mau digali lebih dalam">${h(s.focus)}</textarea>
      <div class="qbank">
        ${QUESTION_GROUPS.map(
          (g) => `<div class="q-group"><span class="q-title" title="${h(g.hint)}">${h(g.label)}</span>${QUESTIONS.filter((q) => q.group === g.id)
            .map((q) => chip(q.id, q.label, q.text))
            .join("")}</div>`
        ).join("")}
        <div class="q-group"><span class="q-title">Pertanyaan saya</span>${custom.map((q) => chip(q.id, q.label, q.text, true)).join("")}
          <button class="btn small" data-act="q-add">${icons.plus}Tambah</button></div>
        ${
          addingQuestion
            ? `<form class="q-form" data-form="q-add"><input name="label" placeholder="Nama singkat, misalnya Data Indonesia" required/>
               <textarea name="text" rows="2" required placeholder="Isi pertanyaan. Boleh pakai {fokus} dan {topik}."></textarea>
               <div class="rl-actions"><button class="btn primary">Simpan</button><button type="button" class="btn" data-act="q-cancel">Batal</button></div></form>`
            : ""
        }
      </div>
      <label class="rl-label">Pertanyaan berikutnya</label>
      <textarea data-f="composer" rows="6" placeholder="Klik pertanyaan di atas untuk menambahkannya ke sini (boleh lebih dari satu), atau tulis sendiri. Edit dulu sebelum dikirim.">${h(s.composer)}</textarea>
      <div class="rl-actions">
        <button class="btn primary" data-act="send-main">${icons.copy}Salin &amp; buka ${h(paneLabel(s.mainPane) || "panel AI")}</button>
        <button class="btn" data-act="clear-composer">Kosongkan</button>
      </div>
      <p class="relay-help">Tips: setelah AI menjawab, pakai <b>Daftar klaim</b> lalu tempel hasilnya di tab <b>Klaim</b>. Klaim yang meragukan bisa kamu cek sendiri dengan tombol <b>Cari sendiri</b>.</p>`;
  }

  function claimCounts(): string {
    return STATUS.map(([k, l]) => `<span class="tag st-${k}">${l}: ${s.claims.filter((c) => c.status === k).length}</span>`).join(" ");
  }

  function renderClaims(): string {
    return `
      <div class="rl-inline wrap"><button class="btn primary" data-act="claim-add">${icons.plus}Klaim</button>
        <button class="btn" data-act="bulk-toggle">Tempel daftar klaim</button><span class="spacer"></span><span class="claim-counts">${claimCounts()}</span></div>
      ${
        bulkOpen
          ? `<div class="bulk"><textarea data-bulk rows="5" placeholder="Satu klaim per baris. Tip: di tab Diskusi, kirim pertanyaan &quot;Daftar klaim&quot; ke AI, lalu tempel jawabannya di sini."></textarea>
             <div class="rl-actions"><button class="btn primary" data-act="bulk-add">Tambahkan</button><button class="btn" data-act="bulk-toggle">Batal</button></div></div>`
          : ""
      }
      <div class="claims">${
        s.claims.length
          ? s.claims
              .map(
                (c) => `<div class="claim st-${c.status}" data-claim="${c.id}">
            <textarea data-c="text" rows="2" placeholder="Klaim">${h(c.text)}</textarea>
            <div class="rl-inline wrap">
              <select data-c="status">${STATUS.map(([k, l]) => `<option value="${k}"${k === c.status ? " selected" : ""}>${l}</option>`).join("")}</select>
              <select data-c="checkedBy"><option value="">dicek oleh…</option><option value="me"${c.checkedBy === "me" ? " selected" : ""}>Saya sendiri</option><option value="ai"${c.checkedBy === "ai" ? " selected" : ""}>AI</option></select>
              <input data-c="source" value="${h(c.source)}" placeholder="Sumber (link / judul)" spellcheck="false"/>
              <button class="btn small" data-act="claim-ask" title="Minta AI diskusi melacak sumber klaim ini">Tanya AI</button>
              <button class="btn small" data-act="claim-search" title="Buka pencarian Google di panel baru">Cari sendiri</button>
              <button class="icon-btn danger" data-act="claim-del" title="Hapus">${icons.trash}</button>
            </div></div>`
              )
              .join("")
          : '<p class="muted small">Belum ada klaim. Catat klaim penting dari diskusi supaya bisa dicek satu per satu.</p>'
      }</div>`;
  }

  function renderAudit(): string {
    regenAudit();
    const same = s.auditPane && s.auditPane === s.mainPane;
    const opt = (k: keyof AuditOptions, label: string) =>
      `<label class="st-check"><input type="checkbox" data-o="${k}"${s.audit[k] ? " checked" : ""}/> ${label}</label>`;
    return `
      <p class="relay-help">Kirim hasil diskusi ke AI <b>lain</b> yang tidak ikut berdiskusi, supaya penilaiannya independen. Status verifikasimu tidak disertakan secara default, supaya auditor tidak ikut terpengaruh.</p>
      <div class="rl-inline"><label class="rl-label">AI auditor</label><select data-f="auditPane">${paneOptions(s.auditPane)}</select></div>
      ${same ? '<p class="st-warn">Auditor sebaiknya AI yang berbeda dari AI diskusi.</p>' : ""}
      <label class="rl-label">Transkrip diskusi</label>
      <textarea data-f="transcript" rows="7" placeholder="Salin percakapan dari panel AI diskusi (tombol copy di tiap jawaban, atau blok semua teks percakapan), lalu tempel di sini.">${h(s.transcript)}</textarea>
      <div class="audit-opts">
        ${opt("invalid", "Klaim tidak valid")}${opt("missing", "Yang terlewat")}${opt("counter", "Bukti yang membantah")}${opt("bias", "Asumsi &amp; bias")}
        ${opt("includeClaims", `Sertakan daftar klaim (${s.claims.length})`)}${opt("includeStatus", "Sertakan status verifikasi saya")}
      </div>
      <label class="rl-label">Prompt audit ${s.auditEdited ? '<button class="btn small" data-act="audit-reset">Kembalikan otomatis</button>' : ""}</label>
      <textarea data-f="auditPrompt" rows="7" spellcheck="false" class="mono">${h(s.auditPrompt)}</textarea>
      <div class="rl-actions"><button class="btn primary" data-act="send-audit">${icons.copy}Salin &amp; buka ${h(paneLabel(s.auditPane) || "panel auditor")}</button></div>
      <label class="rl-label">Hasil audit</label>
      <textarea data-f="auditResult" rows="5" placeholder="Tempel jawaban auditor di sini">${h(s.auditResult)}</textarea>
      <label class="rl-label">Kesimpulan saya</label>
      <textarea data-f="conclusion" rows="4" placeholder="Apa yang kamu yakini setelah diskusi dan audit, dan apa yang masih perlu dicek">${h(s.conclusion)}</textarea>`;
  }

  async function render(): Promise<void> {
    const sessions = (await ctx.storage.list("relay")).filter((m) => m.name.endsWith(".json")).slice(0, 60);
    const body = tab === "discuss" ? renderDiscuss() : tab === "claims" ? renderClaims() : renderAudit();
    const scroll = root.querySelector(".relay-scroll")?.scrollTop ?? 0;
    root.innerHTML = `
      <div class="relay">
        <div class="mod-toolbar">
          <input class="rl-title" data-f="title" placeholder="Judul sesi riset" value="${h(s.title)}" />
          <select class="rl-sessions" title="Buka sesi sebelumnya">
            <option value="">Sesi tersimpan…</option>
            ${sessions.map((m) => `<option value="${h(m.name)}"${m.name === fileName ? " selected" : ""}>${h(m.name.replace(/^(relay|riset)-|\.json$/g, ""))}</option>`).join("")}
          </select>
          <button class="icon-btn" data-act="new" title="Sesi baru">${icons.plus}</button>
          <button class="icon-btn" data-act="export" title="Ekspor ke Catatan">${icons.save}</button>
        </div>
        <div class="rl-tabs">
          <button data-tab="discuss"${tab === "discuss" ? ' class="active"' : ""}>1 · Diskusi</button>
          <button data-tab="claims"${tab === "claims" ? ' class="active"' : ""}>2 · Klaim <span class="count">${s.claims.length}</span></button>
          <button data-tab="audit"${tab === "audit" ? ' class="active"' : ""}>3 · Audit</button>
        </div>
        <div class="relay-scroll">${body}</div>
      </div>`;
    const sc = root.querySelector(".relay-scroll");
    if (sc) sc.scrollTop = scroll;
  }

  const load = async (name: string) => {
    try {
      s = upgrade(JSON.parse(await ctx.storage.read("relay", name)));
      fileName = name;
      persistState();
    } catch {
      ctx.app.toast("Sesi tidak bisa dibuka");
    }
    await render();
  };

  const claimOf = (el: HTMLElement) => s.claims.find((c) => c.id === el.closest<HTMLElement>("[data-claim]")?.dataset.claim);

  // ------------------------------------------------------------------ events
  root.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement & HTMLTextAreaElement;
    const f = t.dataset.f as keyof Session | undefined;
    if (f && ["title", "topic", "focus", "composer", "transcript", "auditResult", "conclusion"].includes(f)) {
      (s as unknown as Record<string, string>)[f] = t.value;
      if (f === "topic" || f === "transcript") regenAudit();
    } else if (f === "auditPrompt") {
      s.auditPrompt = t.value;
      s.auditEdited = true;
    } else if (t.dataset.c) {
      const c = claimOf(t);
      if (!c) return;
      if (t.dataset.c === "text") c.text = t.value;
      else if (t.dataset.c === "source") c.source = t.value;
    } else return;
    save();
  });

  root.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement & HTMLSelectElement;
    if (t.classList.contains("rl-sessions") && t.value) return void saveNow().then(() => load(t.value));
    if (t.dataset.f === "mainPane" || t.dataset.f === "auditPane") {
      s[t.dataset.f] = t.value || null;
      void render();
    } else if (t.dataset.c === "status" || t.dataset.c === "checkedBy") {
      const c = claimOf(t);
      if (!c) return;
      if (t.dataset.c === "status") {
        c.status = t.value as ClaimStatus;
        t.closest(".claim")!.className = `claim st-${c.status}`;
        const counts = root.querySelector(".claim-counts");
        if (counts) counts.innerHTML = claimCounts();
      } else c.checkedBy = t.value as Claim["checkedBy"];
    } else if (t.dataset.o) {
      s.audit[t.dataset.o as keyof AuditOptions] = t.checked;
      regenAudit();
    } else return;
    save();
  });

  root.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    const label = String(fd.get("label") ?? "").trim();
    const text = String(fd.get("text") ?? "").trim();
    if (!label || !text) return;
    settings.update((st) => st.questions.push({ id: `my-${uid()}`, label, text }));
    addingQuestion = false;
    void render();
  });

  root.addEventListener("click", async (e) => {
    const el = e.target as HTMLElement;
    const tabBtn = el.closest<HTMLElement>("[data-tab]");
    if (tabBtn) {
      tab = tabBtn.dataset.tab as Tab;
      persistState();
      return void render();
    }
    const q = el.closest<HTMLElement>("[data-q]");
    if (q) {
      const def = QUESTIONS.find((x) => x.id === q.dataset.q) ?? settings.current.questions.find((x) => x.id === q.dataset.q);
      if (!def) return;
      const text = fillQuestion(def.text, s.focus, s.topic);
      s.composer = s.composer.trim() ? `${s.composer.trim()}\n\n${text}` : text;
      const ta = root.querySelector<HTMLTextAreaElement>('[data-f="composer"]');
      if (ta) ta.value = s.composer;
      save();
      return;
    }
    const btn = el.closest<HTMLElement>("[data-act]");
    if (!btn) return;
    const c = claimOf(btn);
    switch (btn.dataset.act) {
      case "send-main":
        return sendTo(s.composer, s.mainPane);
      case "clear-composer":
        s.composer = "";
        break;
      case "q-add":
        addingQuestion = true;
        break;
      case "q-cancel":
        addingQuestion = false;
        break;
      case "q-del": {
        const id = btn.dataset.id;
        settings.update((st) => (st.questions = st.questions.filter((x) => x.id !== id)));
        break;
      }
      case "claim-add":
        s.claims.push({ id: uid(), text: "", status: "unchecked", source: "", checkedBy: "" });
        break;
      case "bulk-toggle":
        bulkOpen = !bulkOpen;
        break;
      case "bulk-add": {
        const raw = root.querySelector<HTMLTextAreaElement>("[data-bulk]")?.value ?? "";
        const lines = raw
          .split("\n")
          .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
          .filter(Boolean);
        for (const text of lines) s.claims.push({ id: uid(), text, status: "unchecked", source: "", checkedBy: "" });
        bulkOpen = false;
        ctx.app.toast(`${lines.length} klaim ditambahkan`);
        break;
      }
      case "claim-del":
        s.claims = s.claims.filter((x) => x !== c);
        break;
      case "claim-ask":
        if (c?.text.trim()) return sendTo(claimCheckPrompt(c.text), s.mainPane);
        return;
      case "claim-search":
        if (c?.text.trim()) ctx.app.openBeside(ctx.paneId, `https://www.google.com/search?q=${encodeURIComponent(c.text.trim())}`);
        return;
      case "send-audit":
        regenAudit();
        return sendTo(s.auditPrompt, s.auditPane);
      case "audit-reset":
        s.auditEdited = false;
        regenAudit();
        break;
      case "new":
        await saveNow();
        fileName = "";
        s = blank();
        tab = "discuss";
        persistState();
        break;
      case "export":
        return exportToNotes();
      default:
        return;
    }
    save();
    void render();
  });

  const exportToNotes = async () => {
    const title = s.title.trim() || titleOf(s.topic) || "Sesi riset";
    const lines = [`# ${title}`, "", "## Topik & tujuan", "", s.topic.trim() || "_(kosong)_", ""];
    if (s.claims.length) {
      lines.push("## Klaim", "", "| Klaim | Status | Sumber | Dicek oleh |", "|---|---|---|---|");
      for (const c of s.claims) {
        const cell = (v: string) => v.replace(/\|/g, "\\|").replace(/\n/g, " ");
        lines.push(`| ${cell(c.text)} | ${statusLabel(c.status)} | ${cell(c.source)} | ${c.checkedBy === "me" ? "Saya" : c.checkedBy === "ai" ? "AI" : ""} |`);
      }
      lines.push("");
    }
    if (s.auditResult.trim()) lines.push(`## Hasil audit${s.auditPane ? ` (${paneLabel(s.auditPane)})` : ""}`, "", s.auditResult.trim(), "");
    if (s.conclusion.trim()) lines.push("## Kesimpulan", "", s.conclusion.trim(), "");
    if (s.transcript.trim()) lines.push("## Transkrip diskusi", "", s.transcript.trim(), "");
    await ctx.storage.write("notes", stampName("md"), lines.join("\n"));
    ctx.app.toast("Diekspor ke Catatan");
  };

  void (async () => {
    if (fileName) await load(fileName);
    else await render();
  })();

  return {
    destroy: () => void saveNow(),
    focus: () => root.querySelector<HTMLTextAreaElement>('[data-f="composer"], [data-f="transcript"]')?.focus(),
    onPanesChanged: () => {
      root.querySelectorAll<HTMLSelectElement>('select[data-f="mainPane"], select[data-f="auditPane"]').forEach((sel) => {
        sel.innerHTML = paneOptions(sel.dataset.f === "mainPane" ? s.mainPane : s.auditPane);
      });
    },
  };
}

export const relayModule: ModuleDef = {
  id: "relay",
  name: "Diskusi & Audit",
  description: "Diskusi mendalam dengan satu AI, catat & verifikasi klaim, lalu audit oleh AI lain",
  icon: icons.relay,
  create,
};
