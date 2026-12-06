import { el, escapeHtml } from "./icons";

export interface ChooserItem {
  value: string;
  label: string;
  /** Tombol cepat (1–9, 0, A–Z). Menekannya langsung memilih (atau mencentang di mode multi). */
  key?: string;
  sub?: string;
  color?: string;
  icon?: string;
  checked?: boolean;
}

export interface ChooserOptions {
  title: string;
  items: ChooserItem[];
  /** Kalau diisi: bisa memilih lebih dari satu, maksimal sebanyak ini. Enter untuk menerapkan. */
  multi?: number;
  footer?: string;
  /** values = null kalau dibatalkan. */
  onDone(values: string[] | null): void;
}

/** Jendela pilih cepat: dipakai untuk panel baru, ganti isi panel, layout, dan panel tersembunyi. */
export function openChooser(o: ChooserOptions): void {
  const backdrop = el("div", { class: "palette-backdrop" });
  const box = el("div", { class: "palette chooser" });
  backdrop.appendChild(box);
  document.body.appendChild(backdrop);

  let index = Math.max(0, o.items.findIndex((i) => i.checked));
  const checked = new Set(o.items.filter((i) => i.checked).map((i) => i.value));
  const order: string[] = o.items.filter((i) => i.checked).map((i) => i.value);
  let done = false;

  const finish = (values: string[] | null) => {
    if (done) return;
    done = true;
    document.removeEventListener("keydown", onKey, true);
    backdrop.remove();
    o.onDone(values);
  };

  const toggle = (value: string) => {
    if (checked.has(value)) {
      checked.delete(value);
      order.splice(order.indexOf(value), 1);
    } else {
      if (o.multi && checked.size >= o.multi) {
        const oldest = order.shift()!; // ganti pilihan paling lama
        checked.delete(oldest);
      }
      checked.add(value);
      order.push(value);
    }
    render();
  };

  const pick = (i: number) => {
    const item = o.items[i];
    if (!item) return;
    if (o.multi) {
      index = i;
      toggle(item.value);
    } else finish([item.value]);
  };

  const apply = () => {
    if (!o.multi) return pick(index);
    // Urutan hasil mengikuti urutan daftar (bukan urutan klik), supaya posisi panel tetap wajar.
    const values = o.items.map((i) => i.value).filter((v) => checked.has(v));
    if (values.length) finish(values);
  };

  function render(): void {
    box.innerHTML = `
      <div class="chooser-title">${escapeHtml(o.title)}${o.multi ? `<span class="muted"> · ${checked.size}/${o.multi} dipilih</span>` : ""}</div>
      <div class="palette-list">${o.items
        .map(
          (it, i) => `<div class="palette-item chooser-item${i === index ? " active" : ""}${checked.has(it.value) ? " checked" : ""}" data-i="${i}">
            <span class="chooser-left">${o.multi ? `<span class="check">${checked.has(it.value) ? "✓" : ""}</span>` : ""}
              ${it.icon ?? (it.color ? `<span class="dot" style="background:${it.color}"></span>` : "")}
              <span>${escapeHtml(it.label)}</span>${it.sub ? `<span class="muted small">${escapeHtml(it.sub)}</span>` : ""}</span>
            ${it.key ? `<kbd class="qkey">${escapeHtml(it.key)}</kbd>` : ""}
          </div>`
        )
        .join("")}</div>
      <div class="palette-foot">${
        o.footer ??
        (o.multi
          ? "<span>Tombol / klik: centang</span><span>Enter: terapkan</span><span>Esc: batal</span>"
          : "<span>Tekan tombolnya atau klik</span><span>↑↓ Enter</span><span>Esc: batal</span>")
      }</div>`;
    box.querySelectorAll<HTMLElement>(".chooser-item").forEach((n) =>
      n.addEventListener("mousedown", (e) => {
        e.preventDefault();
        pick(Number(n.dataset.i));
      })
    );
    box.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  }

  function onKey(e: KeyboardEvent): void {
    e.stopPropagation();
    if (e.key === "Escape") return void (e.preventDefault(), finish(null));
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      index = (index + (e.key === "ArrowDown" ? 1 : -1) + o.items.length) % o.items.length;
      return render();
    }
    if (e.key === "Enter") return void (e.preventDefault(), apply());
    if (e.key === " " && o.multi) return void (e.preventDefault(), pick(index));
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.length === 1 ? e.key.toUpperCase() : "";
    const i = o.items.findIndex((it) => it.key === k);
    if (i >= 0) {
      e.preventDefault();
      pick(i);
    }
  }

  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) finish(null);
  });
  document.addEventListener("keydown", onKey, true);
  render();
}

/** 1–9, 0, lalu A–Z. */
export function quickKey(i: number): string | undefined {
  if (i < 9) return String(i + 1);
  if (i === 9) return "0";
  const letter = String.fromCharCode(65 + i - 10);
  return i - 10 < 26 ? letter : undefined;
}

/** Kotak isian satu baris (misalnya nama workspace). value = null kalau dibatalkan. */
export function promptText(o: { title: string; placeholder?: string; value?: string; onDone(value: string | null): void }): void {
  const backdrop = el("div", { class: "palette-backdrop" });
  backdrop.innerHTML = `<form class="palette chooser prompt">
      <div class="chooser-title">${escapeHtml(o.title)}</div>
      <div class="palette-input"><input placeholder="${escapeHtml(o.placeholder ?? "")}" spellcheck="false" /></div>
      <div class="palette-foot"><span>Enter: simpan</span><span>Esc: batal</span></div>
    </form>`;
  document.body.appendChild(backdrop);
  const form = backdrop.querySelector("form")!;
  const input = backdrop.querySelector("input")!;
  input.value = o.value ?? "";
  let done = false;
  const finish = (v: string | null) => {
    if (done) return;
    done = true;
    backdrop.remove();
    o.onDone(v);
  };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (input.value.trim()) finish(input.value.trim());
  });
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") finish(null);
  });
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) finish(null);
  });
  setTimeout(() => {
    input.focus();
    input.select();
  }, 0);
}
