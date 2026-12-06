import DOMPurify from "dompurify";
import { marked } from "marked";
import { openUrl } from "@tauri-apps/plugin-opener";

import { inTauri } from "../../core/native";
import { escapeHtml, icons } from "../../ui/icons";
import type { ModuleContext, ModuleDef, ModuleInstance } from "../types";

interface NotesState {
  open?: string;
  preview?: boolean;
  listHidden?: boolean;
}

interface NoteItem {
  name: string;
  title: string;
  modified: number;
}

export function stampName(ext: "md" | "json", prefix = ""): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${prefix}${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
}

export function titleOf(content: string): string {
  const line = content.split("\n").find((l) => l.trim()) ?? "";
  return line.replace(/^#+\s*/, "").trim().slice(0, 80) || "Tanpa judul";
}

/** Render Markdown dengan aman, dan buka link di browser default (bukan di dalam app). */
export function renderMarkdown(target: HTMLElement, markdown: string): void {
  target.innerHTML = DOMPurify.sanitize(marked.parse(markdown, { async: false }) as string);
  target.querySelectorAll("a").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const href = a.getAttribute("href") ?? "";
      if (/^https?:\/\//.test(href)) void (inTauri ? openUrl(href) : window.open(href));
    })
  );
}

function create(root: HTMLElement, ctx: ModuleContext): ModuleInstance {
  const state: NotesState = { preview: false, ...(ctx.getState<NotesState>() ?? {}) };
  let items: NoteItem[] = [];
  let current: string | null = null;
  let dirty = false;
  let saveTimer: number | undefined;

  root.innerHTML = `
    <div class="notes">
      <aside class="notes-list">
        <button class="btn primary nl-new">${icons.plus}Catatan baru</button>
        <div class="nl-items"></div>
      </aside>
      <div class="notes-main">
        <div class="mod-toolbar">
          <button class="icon-btn" data-act="list" title="Tampilkan/sembunyikan daftar">${icons.list}</button>
          <span class="nt-status"></span>
          <span class="spacer"></span>
          <button class="icon-btn" data-act="preview" title="Pratinjau / edit">${icons.eye}</button>
          <button class="icon-btn" data-act="trash" title="Pindahkan ke trash">${icons.trash}</button>
          <button class="icon-btn" data-act="folder" title="Buka folder data">${icons.folder}</button>
        </div>
        <textarea class="notes-editor" spellcheck="false" placeholder="# Judul catatan&#10;&#10;Tulis ide di sini. Mendukung Markdown."></textarea>
        <div class="notes-preview md"></div>
      </div>
    </div>`;

  const notesEl = root.querySelector<HTMLElement>(".notes")!;
  const list = root.querySelector<HTMLElement>(".nl-items")!;
  const editor = root.querySelector<HTMLTextAreaElement>(".notes-editor")!;
  const preview = root.querySelector<HTMLElement>(".notes-preview")!;
  const status = root.querySelector<HTMLElement>(".nt-status")!;

  const persistState = () => ctx.setState({ ...state, open: current ?? undefined });

  const applyView = () => {
    // listHidden: undefined = otomatis (sembunyi di panel sempit), true = sembunyi, false = selalu tampil.
    notesEl.classList.toggle("list-hidden", state.listHidden === true);
    notesEl.classList.toggle("list-forced", state.listHidden === false);
    notesEl.classList.toggle("previewing", !!state.preview);
    root.querySelector('[data-act="preview"]')!.innerHTML = state.preview ? icons.edit : icons.eye;
    if (state.preview) renderMarkdown(preview, editor.value);
  };

  const renderList = () => {
    list.innerHTML = items.length
      ? items
          .map(
            (n) =>
              `<button class="nl-item${n.name === current ? " active" : ""}" data-name="${escapeHtml(n.name)}">
                <span class="nl-title">${escapeHtml(n.title)}</span>
                <span class="nl-date">${new Date(n.modified || Date.now()).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}</span>
              </button>`
          )
          .join("")
      : `<div class="muted small">Belum ada catatan.</div>`;
    list.querySelectorAll<HTMLElement>(".nl-item").forEach((b) => b.addEventListener("click", () => void open(b.dataset.name!)));
  };

  const refresh = async () => {
    const metas = (await ctx.storage.list("notes")).filter((m) => m.name.endsWith(".md")).slice(0, 300);
    items = await Promise.all(
      metas.map(async (m) => ({ name: m.name, modified: m.modified, title: titleOf(await ctx.storage.read("notes", m.name)) }))
    );
    renderList();
  };

  const saveNow = async () => {
    window.clearTimeout(saveTimer);
    if (!current || !dirty) return;
    dirty = false;
    status.textContent = "Menyimpan…";
    try {
      await ctx.storage.write("notes", current, editor.value);
      status.textContent = "Tersimpan";
      const item = items.find((i) => i.name === current);
      if (item) {
        item.title = titleOf(editor.value);
        item.modified = Date.now();
        items.sort((a, b) => b.modified - a.modified);
        renderList();
      }
    } catch (e) {
      dirty = true;
      status.textContent = "Gagal menyimpan";
      ctx.app.toast(`Gagal menyimpan catatan: ${e}`);
    }
  };

  const open = async (name: string) => {
    await saveNow();
    current = name;
    editor.value = await ctx.storage.read("notes", name);
    status.textContent = "";
    renderList();
    applyView();
    persistState();
  };

  const createNote = async () => {
    await saveNow();
    const name = stampName("md");
    await ctx.storage.write("notes", name, "# ");
    await refresh();
    await open(name);
    state.preview = false;
    applyView();
    editor.focus();
    editor.setSelectionRange(2, 2);
  };

  editor.addEventListener("input", () => {
    dirty = true;
    status.textContent = "…";
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void saveNow(), 600);
  });
  editor.addEventListener("blur", () => void saveNow());

  root.querySelector(".nl-new")!.addEventListener("click", () => void createNote());
  root.querySelector(".mod-toolbar")!.addEventListener("click", async (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "list") {
      const listEl = root.querySelector<HTMLElement>(".notes-list")!;
      state.listHidden = getComputedStyle(listEl).display !== "none";
    }
    else if (act === "preview") {
      await saveNow();
      state.preview = !state.preview;
    } else if (act === "folder") void ctx.storage.openDataDir();
    else if (act === "trash" && current) {
      if (!confirm("Pindahkan catatan ini ke folder trash?")) return;
      await ctx.storage.trash("notes", current);
      current = null;
      editor.value = "";
      await refresh();
      if (items[0]) await open(items[0].name);
    }
    applyView();
    persistState();
  });

  void (async () => {
    await refresh();
    const target = state.open && items.some((i) => i.name === state.open) ? state.open : items[0]?.name;
    if (target) await open(target);
    else await createNote();
    applyView();
  })();

  return {
    destroy: () => void saveNow(),
    focus: () => (state.preview ? undefined : editor.focus()),
  };
}

export const notesModule: ModuleDef = {
  id: "notes",
  name: "Catatan",
  description: "Catatan Markdown yang tersimpan di Documents\\Brainstorm AI\\notes",
  icon: icons.note,
  create,
};

