import { normalizeUrl } from "../config/sites";
import { el, escapeHtml } from "./icons";

export interface QuickItem {
  /** id situs, "module:<id>", atau "" untuk panel kosong. */
  spec: string;
  label: string;
  key?: string;
  color?: string;
  icon?: string;
  note?: string;
  kind: "site" | "module" | "empty";
}

export type LaunchChoice = { type: "spec"; spec: string } | { type: "url"; url: string };

/** Tampilan panel kosong: pilih situs AI, modul, atau ketik URL. Tombol cepatnya bisa langsung ditekan. */
export function renderLauncher(root: HTMLElement, items: QuickItem[], onPick: (c: LaunchChoice) => void): void {
  root.innerHTML = "";
  const btn = (it: QuickItem) =>
    `<button class="launch-btn" data-spec="${escapeHtml(it.spec)}" title="${escapeHtml(it.note ?? "")}">
      ${it.icon ?? `<span class="dot" style="background:${it.color ?? "#8b9099"}"></span>`}${escapeHtml(it.label)}
      ${it.note ? '<span class="warn">!</span>' : ""}${it.key ? `<kbd class="qkey">${escapeHtml(it.key)}</kbd>` : ""}
    </button>`;
  const wrap = el("div", { class: "launcher" });
  wrap.innerHTML = `
    <div class="launcher-title">Isi panel ini dengan…</div>
    <div class="launcher-section">AI</div>
    <div class="launcher-grid">${items.filter((i) => i.kind === "site").map(btn).join("")}</div>
    <div class="launcher-section">Modul</div>
    <div class="launcher-grid">${items.filter((i) => i.kind === "module").map(btn).join("")}</div>
    <form class="launcher-url"><input placeholder="atau ketik URL, misalnya perplexity.ai" spellcheck="false" /></form>
    <div class="launcher-tip">Tekan angka/huruf di pojok tombol untuk memilih dengan keyboard.</div>
  `;
  root.appendChild(wrap);

  wrap.querySelectorAll<HTMLButtonElement>("[data-spec]").forEach((b) =>
    b.addEventListener("click", () => onPick({ type: "spec", spec: b.dataset.spec! }))
  );
  const form = wrap.querySelector("form")!;
  const input = form.querySelector("input")!;
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const url = normalizeUrl(input.value);
    if (url) onPick({ type: "url", url });
    else input.classList.add("invalid");
  });
  input.addEventListener("input", () => input.classList.remove("invalid"));
}
