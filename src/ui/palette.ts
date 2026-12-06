import { el, escapeHtml, icons } from "./icons";

export interface Command {
  id: string;
  title: string;
  group: string;
  hint?: string;
  run(): void;
}

/** Command palette (Ctrl+K): satu-satunya "menu" di app, supaya layar tetap bersih. */
export class Palette {
  private root: HTMLElement | null = null;
  private input!: HTMLInputElement;
  private list!: HTMLElement;
  private items: Command[] = [];
  private index = 0;

  constructor(
    private commands: (query: string) => Command[],
    /** willRun = palette ditutup karena sebuah perintah akan dijalankan. */
    private onOpenChange: (open: boolean, willRun: boolean) => void,
    private afterRun: () => void = () => {}
  ) {}

  get isOpen(): boolean {
    return this.root !== null;
  }

  toggle(): void {
    this.isOpen ? this.close() : this.open();
  }

  open(initial = ""): void {
    if (this.root) {
      this.input.focus();
      return;
    }
    this.root = el("div", { class: "palette-backdrop" });
    const box = el("div", { class: "palette" });
    box.innerHTML = `<div class="palette-input">${icons.search}<input placeholder="Ketik perintah, nama AI, atau URL…" spellcheck="false" /></div><div class="palette-list"></div><div class="palette-foot"><span>↑↓ pilih</span><span>Enter jalankan</span><span>Esc tutup</span></div>`;
    this.root.appendChild(box);
    document.body.appendChild(this.root);
    this.input = box.querySelector("input")!;
    this.list = box.querySelector(".palette-list")!;
    this.input.value = initial;

    this.root.addEventListener("mousedown", (e) => {
      if (e.target === this.root) this.close();
    });
    this.input.addEventListener("input", () => this.refresh());
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        this.move(1);
        e.preventDefault();
      } else if (e.key === "ArrowUp") {
        this.move(-1);
        e.preventDefault();
      } else if (e.key === "Enter") {
        this.runAt(this.index);
        e.preventDefault();
      } else if (e.key === "Escape") {
        this.close();
        e.preventDefault();
      }
    });
    this.onOpenChange(true, false);
    this.refresh();
    setTimeout(() => this.input.focus(), 0);
  }

  close(willRun = false): void {
    if (!this.root) return;
    this.root.remove();
    this.root = null;
    this.onOpenChange(false, willRun);
  }

  private refresh(): void {
    const q = this.input.value.trim().toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    this.items = this.commands(this.input.value.trim()).filter((c) => {
      const hay = `${c.group} ${c.title}`.toLowerCase();
      return tokens.every((t) => hay.includes(t)) || c.id.startsWith("url:");
    });
    this.index = 0;
    this.render();
  }

  private render(): void {
    if (this.items.length === 0) {
      this.list.innerHTML = `<div class="palette-empty">Tidak ada perintah yang cocok</div>`;
      return;
    }
    let lastGroup = "";
    const parts: string[] = [];
    this.items.forEach((c, i) => {
      if (c.group !== lastGroup) {
        parts.push(`<div class="palette-group">${escapeHtml(c.group)}</div>`);
        lastGroup = c.group;
      }
      parts.push(
        `<div class="palette-item${i === this.index ? " active" : ""}" data-i="${i}"><span>${escapeHtml(c.title)}</span>${
          c.hint ? `<kbd>${escapeHtml(c.hint)}</kbd>` : ""
        }</div>`
      );
    });
    this.list.innerHTML = parts.join("");
    this.list.querySelectorAll<HTMLElement>(".palette-item").forEach((node) => {
      node.addEventListener("mousedown", (e) => {
        e.preventDefault();
        this.runAt(Number(node.dataset.i));
      });
    });
    this.list.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  }

  private move(delta: number): void {
    if (!this.items.length) return;
    this.index = (this.index + delta + this.items.length) % this.items.length;
    this.render();
  }

  private runAt(i: number): void {
    const cmd = this.items[i];
    if (!cmd) return;
    this.close(true);
    cmd.run();
    this.afterRun();
  }
}
