// Chat API — chat dengan AI lewat API resmi (Gemini, DeepSeek, OpenRouter, atau server
// OpenAI-compatible seperti Ollama). Berguna kalau login web diblokir, atau untuk
// verifikasi dengan pencarian web (Grounding with Google Search / web search OpenRouter).
// Pesan dikirim oleh Rust; API key tersimpan di Windows Credential Manager.
// Modul lain (Diskusi & Audit, Analisis, dll.) bisa mengirim pertanyaan langsung ke kolom ketik panel ini.

import { api, copyText, inTauri, type ApiChatEvent, type ApiProvider } from "../../core/native";
import { settings } from "../../core/settings";
import { escapeHtml, icons } from "../../ui/icons";
import { renderMarkdown, stampName } from "../notes/notes";
import type { ModuleContext, ModuleDef, ModuleInstance } from "../types";

export const PROVIDERS: { id: ApiProvider; name: string; keyUrl?: string; web?: string }[] = [
  { id: "gemini", name: "Gemini", keyUrl: "https://aistudio.google.com/apikey", web: "Grounding with Google Search" },
  { id: "deepseek", name: "DeepSeek", keyUrl: "https://platform.deepseek.com/api_keys" },
  { id: "openrouter", name: "OpenRouter", keyUrl: "https://openrouter.ai/keys", web: "web search OpenRouter" },
  { id: "custom", name: "Server custom" },
];

interface Msg {
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  sources?: { title: string; url: string }[];
  /** HTML widget "Search Suggestions" dari Google (wajib ditampilkan bersama jawaban ber-grounding). */
  searchWidget?: string;
  model?: string;
  error?: string;
  at: number;
}

interface Chat {
  version: 1;
  title: string;
  provider: ApiProvider;
  model: string;
  system: string;
  webSearch: boolean;
  messages: Msg[];
  usage: { input: number; output: number };
  created: number;
}

const h = escapeHtml;
const providerName = (id: string) => (id === "custom" ? settings.current.api.customName || "Server custom" : PROVIDERS.find((p) => p.id === id)?.name ?? id);

function blank(): Chat {
  const a = settings.current.api;
  return {
    version: 1,
    title: "",
    provider: a.provider,
    model: a.models[a.provider] ?? "",
    system: a.system,
    webSearch: false,
    messages: [],
    usage: { input: 0, output: 0 },
    created: Date.now(),
  };
}

function create(root: HTMLElement, ctx: ModuleContext): ModuleInstance {
  let fileName = ctx.getState<{ file?: string }>()?.file ?? "";
  let chat = blank();
  let keys: Record<string, boolean> = {};
  let models: string[] = [];
  let running: { id: string; msg: Msg } | null = null;
  let unlisten: (() => void) | null = null;
  let renderTimer: number | undefined;
  let showSystem = false;

  const persist = () => ctx.setState({ file: fileName || undefined });
  const saveNow = async () => {
    if (!chat.messages.length) return;
    if (!fileName) {
      fileName = stampName("json", "chat-");
      persist();
    }
    if (!chat.title.trim()) chat.title = chat.messages[0].content.replace(/\s+/g, " ").slice(0, 60);
    await ctx.storage.write("chats", fileName, JSON.stringify(chat, null, 2));
  };

  const msgHtml = (m: Msg, i: number) => {
    if (m.role === "user") {
      return `<div class="ac-msg user" data-i="${i}"><div class="ac-bubble">${h(m.content)}</div></div>`;
    }
    const sources = m.sources?.length
      ? `<div class="ac-sources"><span class="muted small">Sumber:</span>${m.sources
          .map((s, j) => `<a href="${h(s.url)}" title="${h(s.url)}">${j + 1}. ${h(s.title)}</a>`)
          .join("")}</div>`
      : "";
    return `<div class="ac-msg ai${m.error ? " error" : ""}" data-i="${i}">
      ${m.reasoning ? `<details class="ac-reason"><summary>Proses berpikir</summary><div class="ac-reason-text">${h(m.reasoning)}</div></details>` : ""}
      <div class="ac-body md"></div>
      ${m.error ? `<div class="ac-error">${h(m.error)}</div>` : ""}
      ${sources}
      ${m.searchWidget ? `<iframe class="ac-search-widget" sandbox="allow-popups allow-popups-to-escape-sandbox" title="Saran penelusuran Google" srcdoc="${h(`<base target="_blank">${m.searchWidget}`)}"></iframe>` : ""}
      <div class="ac-actions">${m.model ? `<span class="muted small">${h(m.model)}</span>` : ""}<span class="spacer"></span>
        ${m.error ? `<button class="btn small" data-act="retry">${icons.reload}Coba lagi</button>` : ""}
        <button class="icon-btn" data-act="copy" title="Salin jawaban">${icons.copy}</button>
        <button class="icon-btn" data-act="to-note" title="Simpan ke Catatan">${icons.save}</button></div>
    </div>`;
  };

  const fillBodies = () => {
    root.querySelectorAll<HTMLElement>(".ac-msg.ai").forEach((el) => {
      const m = chat.messages[Number(el.dataset.i)];
      const body = el.querySelector<HTMLElement>(".ac-body");
      if (m && body) renderMarkdown(body, m.content || (running?.msg === m ? "…" : ""));
    });
  };

  function renderMessages(scroll = true): void {
    const list = root.querySelector<HTMLElement>(".ac-list");
    if (!list) return;
    list.innerHTML = chat.messages.length
      ? chat.messages.map(msgHtml).join("")
      : `<div class="ac-empty muted">${
          inTauri
            ? keys[chat.provider] || chat.provider === "custom"
              ? "Tulis pertanyaan di bawah. Ctrl+Enter untuk mengirim."
              : `Belum ada API key untuk ${h(providerName(chat.provider))}. Isi di <button class="link" data-act="open-settings">Pengaturan → Chat API</button>.`
            : "Chat API hanya berjalan di aplikasi desktop."
        }</div>`;
    fillBodies();
    if (scroll) list.scrollTop = list.scrollHeight;
  }

  /** Perbarui hanya pesan yang sedang di-stream (lebih ringan daripada render ulang semuanya). */
  const updateStreaming = () => {
    window.clearTimeout(renderTimer);
    renderTimer = window.setTimeout(() => {
      if (!running) return;
      const i = chat.messages.indexOf(running.msg);
      const el = root.querySelector<HTMLElement>(`.ac-msg[data-i="${i}"]`);
      const list = root.querySelector<HTMLElement>(".ac-list");
      if (!el || !list) return renderMessages();
      const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
      el.outerHTML = msgHtml(running.msg, i);
      const fresh = root.querySelector<HTMLElement>(`.ac-msg[data-i="${i}"] .ac-body`);
      if (fresh) renderMarkdown(fresh, running.msg.content || "…");
      if (atBottom) list.scrollTop = list.scrollHeight;
    }, 60);
  };

  function renderBar(): void {
    const bar = root.querySelector<HTMLElement>(".ac-bar");
    if (!bar) return;
    const p = PROVIDERS.find((x) => x.id === chat.provider);
    bar.innerHTML = `
      <select data-f="provider" title="Penyedia">${PROVIDERS.map(
        (x) => `<option value="${x.id}"${x.id === chat.provider ? " selected" : ""}>${h(providerName(x.id))}${inTauri && x.id !== "custom" && !keys[x.id] ? " (belum ada key)" : ""}</option>`
      ).join("")}</select>
      <input data-f="model" list="ac-models-${ctx.paneId}" value="${h(chat.model)}" placeholder="nama model" spellcheck="false"/>
      <datalist id="ac-models-${ctx.paneId}">${models.map((m) => `<option value="${h(m)}"></option>`).join("")}</datalist>
      <button class="icon-btn" data-act="load-models" title="Muat daftar model dari penyedia">${icons.reload}</button>
      ${
        p?.web
          ? `<label class="st-check ac-web" title="${h(p.web)}: jawaban memakai hasil pencarian web dan menyertakan sumber. Bisa memakai kuota atau biaya tambahan, cek halaman harga penyedia."><input type="checkbox" data-f="webSearch"${chat.webSearch ? " checked" : ""}/> Cari di web</label>`
          : ""
      }
      <span class="spacer"></span>
      <button class="btn small${showSystem ? " active" : ""}" data-act="toggle-system" title="Instruksi sistem untuk percakapan ini">Instruksi</button>`;
  }

  async function render(): Promise<void> {
    keys = await api.keyStatus();
    const saved = (await ctx.storage.list("chats")).filter((x) => x.name.endsWith(".json")).slice(0, 60);
    root.innerHTML = `
      <div class="relay apichat">
        <div class="mod-toolbar">
          <input class="rl-title" data-f="title" placeholder="Judul percakapan" value="${h(chat.title)}" />
          <select class="rl-sessions" data-act-select="open" title="Buka percakapan sebelumnya">
            <option value="">Percakapan tersimpan…</option>
            ${saved.map((x) => `<option value="${h(x.name)}"${x.name === fileName ? " selected" : ""}>${h(x.name.replace(/^chat-|\.json$/g, ""))}</option>`).join("")}
          </select>
          <button class="icon-btn" data-act="new" title="Percakapan baru">${icons.plus}</button>
          <button class="icon-btn" data-act="export" title="Ekspor percakapan ke Catatan">${icons.save}</button>
        </div>
        <div class="ac-bar rl-inline"></div>
        ${showSystem ? `<div class="ac-system"><textarea data-f="system" rows="3" placeholder="Instruksi sistem (opsional)">${h(chat.system)}</textarea></div>` : ""}
        <div class="ac-list"></div>
        <div class="ac-composer">
          <textarea data-f="input" rows="3" placeholder="Tanya sesuatu… (Ctrl+Enter untuk kirim)"></textarea>
          <div class="ac-send">
            ${running ? `<button class="btn danger" data-act="stop">${icons.stop}Stop</button>` : `<button class="btn primary" data-act="send">${icons.send}Kirim</button>`}
            <span class="muted small ac-usage">${chat.usage.input || chat.usage.output ? `${chat.usage.input.toLocaleString("id-ID")} token masuk · ${chat.usage.output.toLocaleString("id-ID")} keluar` : ""}</span>
          </div>
        </div>
      </div>`;
    renderBar();
    renderMessages();
  }

  const setSendButton = () => {
    const box = root.querySelector<HTMLElement>(".ac-send");
    const btn = box?.querySelector<HTMLElement>("[data-act]");
    if (!btn) return;
    btn.outerHTML = running
      ? `<button class="btn danger" data-act="stop">${icons.stop}Stop</button>`
      : `<button class="btn primary" data-act="send">${icons.send}Kirim</button>`;
    const usage = root.querySelector<HTMLElement>(".ac-usage");
    if (usage && (chat.usage.input || chat.usage.output))
      usage.textContent = `${chat.usage.input.toLocaleString("id-ID")} token masuk · ${chat.usage.output.toLocaleString("id-ID")} keluar`;
  };

  const onEvent = (e: ApiChatEvent) => {
    if (!running || e.id !== running.id) return;
    const m = running.msg;
    switch (e.kind) {
      case "delta":
        m.content += e.text ?? "";
        break;
      case "reasoning":
        m.reasoning = (m.reasoning ?? "") + (e.text ?? "");
        break;
      case "source":
        if (e.url && !m.sources?.some((s) => s.url === e.url)) (m.sources ??= []).push({ title: e.title || e.url, url: e.url });
        break;
      case "searchWidget":
        m.searchWidget = e.text;
        break;
      case "usage":
        // Sebagian penyedia mengirim total kumulatif di setiap chunk: simpan nilai terakhir.
        (m as Msg & { _usage?: [number, number] })._usage = [e.input ?? 0, e.output ?? 0];
        break;
      case "error":
      case "done":
      case "cancelled": {
        if (e.kind === "error") m.error = e.text ?? "Gagal";
        const u = (m as Msg & { _usage?: [number, number] })._usage;
        if (u) {
          chat.usage.input += u[0];
          chat.usage.output += u[1];
          delete (m as Msg & { _usage?: unknown })._usage;
        }
        if (e.kind === "cancelled" && !m.content) m.content = "_(dihentikan)_";
        running = null;
        setSendButton();
        renderMessages(false);
        void saveNow();
        return;
      }
    }
    updateStreaming();
  };

  const send = async (text: string) => {
    if (running) return;
    if (!inTauri) return ctx.app.toast("Chat API hanya berjalan di aplikasi desktop");
    if (!chat.model.trim()) return ctx.app.toast("Isi nama model dulu");
    if (!keys[chat.provider] && chat.provider !== "custom") {
      ctx.app.toast(`Belum ada API key untuk ${providerName(chat.provider)}`);
      return;
    }
    const history = chat.messages.filter((m) => !m.error).map((m) => ({ role: m.role, content: m.content }));
    chat.messages.push({ role: "user", content: text, at: Date.now() });
    const reply: Msg = { role: "assistant", content: "", model: `${providerName(chat.provider)} · ${chat.model}`, at: Date.now() };
    chat.messages.push(reply);
    running = { id: crypto.randomUUID(), msg: reply };
    setSendButton();
    renderMessages();
    try {
      await api.start({
        id: running.id,
        provider: chat.provider,
        model: chat.model.trim(),
        baseUrl: chat.provider === "custom" ? settings.current.api.customBaseUrl : undefined,
        system: chat.system,
        messages: [...history, { role: "user", content: text }],
        webSearch: chat.webSearch,
      });
    } catch (err) {
      onEvent({ id: running.id, kind: "error", text: String(err).replace(/^Error:\s*/, "") });
    }
  };

  root.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (t.dataset.f === "input" && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      root.querySelector<HTMLElement>('[data-act="send"]')?.click();
    }
  });

  root.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement & HTMLTextAreaElement;
    if (t.dataset.f === "title") chat.title = t.value;
    else if (t.dataset.f === "system") chat.system = t.value;
    else if (t.dataset.f === "model") {
      chat.model = t.value;
      settings.update((s) => (s.api.models[chat.provider] = t.value.trim()));
    } else return;
    if (chat.messages.length) void saveNow();
  });

  root.addEventListener("change", async (e) => {
    const t = e.target as HTMLSelectElement & HTMLInputElement;
    if (t.dataset.actSelect === "open" && t.value) {
      if (running) return ctx.app.toast("Tunggu jawaban selesai dulu");
      await saveNow();
      try {
        chat = { ...blank(), ...JSON.parse(await ctx.storage.read("chats", t.value)) };
        fileName = t.value;
        persist();
      } catch {
        ctx.app.toast("Percakapan tidak bisa dibuka");
      }
      models = [];
      return render();
    }
    if (t.dataset.f === "provider") {
      chat.provider = t.value as ApiProvider;
      chat.model = settings.current.api.models[chat.provider] ?? "";
      if (!PROVIDERS.find((p) => p.id === chat.provider)?.web) chat.webSearch = false;
      models = [];
      settings.update((s) => (s.api.provider = chat.provider));
      renderBar();
      renderMessages(false);
    } else if (t.dataset.f === "webSearch") chat.webSearch = t.checked;
  });

  root.addEventListener("click", async (e) => {
    const el = e.target as HTMLElement;
    const a = el.closest<HTMLAnchorElement>(".ac-sources a");
    if (a) {
      e.preventDefault();
      return ctx.app.openBeside(ctx.paneId, a.href);
    }
    const btn = el.closest<HTMLElement>("[data-act]");
    if (!btn) return;
    const msgEl = btn.closest<HTMLElement>(".ac-msg");
    const msg = msgEl ? chat.messages[Number(msgEl.dataset.i)] : undefined;
    try {
      switch (btn.dataset.act) {
        case "send": {
          const ta = root.querySelector<HTMLTextAreaElement>('[data-f="input"]')!;
          const text = ta.value.trim();
          if (!text) return;
          ta.value = "";
          return send(text);
        }
        case "stop":
          if (running) await api.cancel(running.id);
          return;
        case "retry": {
          if (!msg || running) return;
          const i = chat.messages.indexOf(msg);
          const prev = chat.messages[i - 1];
          chat.messages.splice(i - 1, 2);
          if (prev?.role === "user") return send(prev.content);
          return renderMessages();
        }
        case "copy":
          if (msg) await copyText(msg.content);
          return ctx.app.toast("Jawaban disalin");
        case "to-note": {
          if (!msg) return;
          const q = chat.messages[chat.messages.indexOf(msg) - 1];
          const src = msg.sources?.length ? `\n\n**Sumber:**\n${msg.sources.map((s) => `- [${s.title}](${s.url})`).join("\n")}` : "";
          await ctx.storage.write(
            "notes",
            stampName("md"),
            `# ${(q?.content ?? "Jawaban AI").replace(/\s+/g, " ").slice(0, 70)}\n\n> ${(q?.content ?? "").replace(/\n/g, "\n> ")}\n\n${msg.content}${src}\n\n_${msg.model ?? ""}_\n`
          );
          return ctx.app.toast("Disimpan ke Catatan");
        }
        case "load-models": {
          ctx.app.toast("Memuat daftar model…");
          models = await api.models(chat.provider, chat.provider === "custom" ? settings.current.api.customBaseUrl : undefined);
          renderBar();
          root.querySelector<HTMLInputElement>('[data-f="model"]')?.focus();
          return ctx.app.toast(`${models.length} model tersedia. Ketik untuk memilih.`);
        }
        case "toggle-system":
          showSystem = !showSystem;
          return render();
        case "open-settings":
          return ctx.app.openModuleBeside(ctx.paneId, "settings", { section: "api" });
        case "export": {
          if (!chat.messages.length) return;
          const lines = [`# ${chat.title || "Percakapan Chat API"}`, "", `_${providerName(chat.provider)} · ${chat.model}_`, ""];
          for (const m of chat.messages) {
            lines.push(m.role === "user" ? `## Saya\n\n${m.content}\n` : `## AI\n\n${m.content}\n`);
            if (m.sources?.length) lines.push(`**Sumber:**\n${m.sources.map((s) => `- [${s.title}](${s.url})`).join("\n")}\n`);
          }
          await ctx.storage.write("notes", stampName("md"), lines.join("\n"));
          return ctx.app.toast("Percakapan diekspor ke Catatan");
        }
        case "new":
          if (running) return ctx.app.toast("Tunggu jawaban selesai dulu");
          await saveNow();
          fileName = "";
          chat = blank();
          persist();
          return render();
      }
    } catch (err) {
      ctx.app.toast(String(err).replace(/^Error:\s*/, ""));
    }
  });

  const offSettings = settings.subscribe(() => {
    if (!root.querySelector(".ac-bar select:focus, .ac-bar input:focus")) renderBar();
  });

  void (async () => {
    unlisten = await api.onEvent(onEvent);
    if (fileName) {
      try {
        chat = { ...blank(), ...JSON.parse(await ctx.storage.read("chats", fileName)) };
      } catch {
        fileName = "";
      }
    }
    await render();
  })();

  return {
    destroy: () => {
      if (running) void api.cancel(running.id);
      unlisten?.();
      offSettings();
      void saveNow();
    },
    focus: () => root.querySelector<HTMLTextAreaElement>('[data-f="input"]')?.focus(),
    receiveText: (text) => {
      const ta = root.querySelector<HTMLTextAreaElement>('[data-f="input"]');
      if (!ta) return false;
      ta.value = ta.value.trim() ? `${ta.value.trim()}\n\n${text}` : text;
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
      return true;
    },
    label: () => `Chat API · ${providerName(chat.provider)}${chat.model ? ` ${chat.model.replace(/^.*\//, "")}` : ""}`,
  };
}

export const apichatModule: ModuleDef = {
  id: "apichat",
  name: "Chat API",
  description: "Chat lewat API resmi (Gemini, DeepSeek, OpenRouter, server lokal) dengan opsi pencarian web",
  icon: icons.chat,
  create,
};
