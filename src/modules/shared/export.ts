// Ekspor dokumen: Markdown, HTML (bisa dicetak / disimpan sebagai PDF), dan Word (.docx).
// File disimpan ke lokasi yang dipilih pengguna lewat dialog "Simpan sebagai".
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import DOMPurify from "dompurify";
import { marked, type Token, type Tokens } from "marked";

import { inTauri, native } from "../../core/native";

/** Nama file aman untuk Windows. */
export function safeFileName(name: string, fallback = "dokumen"): string {
  const s = name
    .replace(/[\\/:*?"<>|#&']/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return s || fallback;
}

function download(name: string, blob: Blob): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Simpan teks ke file pilihan pengguna. Mengembalikan path, atau null kalau dibatalkan. */
export async function saveTextFile(defaultName: string, ext: string, label: string, content: string): Promise<string | null> {
  if (!inTauri) {
    download(`${defaultName}.${ext}`, new Blob([content], { type: "text/plain;charset=utf-8" }));
    return `${defaultName}.${ext}`;
  }
  const path = await saveDialog({ defaultPath: `${defaultName}.${ext}`, filters: [{ name: label, extensions: [ext] }] });
  if (!path) return null;
  await native.writeTextFile(path, content);
  return path;
}

export async function saveBinaryFile(defaultName: string, ext: string, label: string, base64: string, mime: string): Promise<string | null> {
  if (!inTauri) {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    download(`${defaultName}.${ext}`, new Blob([bytes], { type: mime }));
    return `${defaultName}.${ext}`;
  }
  const path = await saveDialog({ defaultPath: `${defaultName}.${ext}`, filters: [{ name: label, extensions: [ext] }] });
  if (!path) return null;
  await native.writeBase64File(path, base64);
  return path;
}

const PRINT_CSS = `
  @page { size: A4; margin: 20mm 18mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", system-ui, -apple-system, sans-serif; font-size: 11pt; line-height: 1.55; color: #1b1d21; max-width: 780px; margin: 32px auto; padding: 0 20px; }
  h1 { font-size: 22pt; margin: 0 0 6px; line-height: 1.2; }
  h2 { font-size: 15pt; margin: 26px 0 8px; padding-bottom: 4px; border-bottom: 1px solid #d8dbe0; }
  h3 { font-size: 12.5pt; margin: 18px 0 6px; }
  p, ul, ol { margin: 0 0 10px; }
  a { color: #2856c9; word-break: break-word; }
  table { border-collapse: collapse; width: 100%; margin: 8px 0 14px; font-size: 10pt; }
  th, td { border: 1px solid #cfd3da; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f0f2f5; }
  blockquote { margin: 0 0 10px; padding: 6px 12px; border-left: 3px solid #8aa4ff; background: #f5f7fb; color: #3a3f48; }
  code { font-family: Consolas, "Cascadia Mono", monospace; font-size: 9.5pt; background: #f0f2f5; padding: 1px 4px; border-radius: 3px; }
  pre { background: #f0f2f5; padding: 10px; border-radius: 6px; overflow-x: auto; white-space: pre-wrap; }
  pre code { background: none; padding: 0; }
  hr { border: 0; border-top: 1px solid #d8dbe0; margin: 18px 0; }
  .meta { color: #6b717c; font-size: 9.5pt; margin-bottom: 18px; }
  .print-bar { position: sticky; top: 0; background: #fff; padding: 8px 0; margin-bottom: 8px; border-bottom: 1px solid #e3e5e9; font-size: 10pt; color: #555; }
  .print-bar button { font: inherit; padding: 4px 12px; margin-right: 8px; cursor: pointer; }
  @media print { .print-bar { display: none; } body { margin: 0; max-width: none; padding: 0; } a { color: inherit; } }
`;

/** Dokumen HTML mandiri dari Markdown (dengan CSS cetak A4). */
export function markdownToHtmlDocument(title: string, markdown: string, opts: { printBar?: boolean } = {}): string {
  const body = DOMPurify.sanitize(marked.parse(markdown, { async: false }) as string);
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const bar = opts.printBar
    ? `<div class="print-bar"><button onclick="window.print()">Cetak / Simpan PDF</button>Pilih printer <b>"Save as PDF"</b> atau <b>"Microsoft Print to PDF"</b> untuk membuat file PDF.</div>`
    : "";
  return `<!DOCTYPE html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><style>${PRINT_CSS}</style></head>
<body>${bar}${body}</body></html>`;
}

/** Buka dokumen di browser default dan langsung tampilkan dialog cetak (untuk PDF). */
export async function printMarkdown(title: string, markdown: string): Promise<void> {
  const html = markdownToHtmlDocument(title, markdown, { printBar: true }).replace(
    "</body>",
    "<script>window.addEventListener('load',()=>setTimeout(()=>window.print(),300));</script></body>"
  );
  if (inTauri) await native.openPrintHtml(html);
  else {
    const w = window.open("", "_blank");
    w?.document.write(html);
    w?.document.close();
  }
}

// ------------------------------------------------------------------ Markdown → Word (.docx)

/** Ubah Markdown menjadi file Word (base64). Library docx dimuat saat dibutuhkan saja. */
export async function markdownToDocxBase64(title: string, markdown: string): Promise<string> {
  const d = await import("docx");
  type Run = InstanceType<typeof d.TextRun> | InstanceType<typeof d.ExternalHyperlink>;
  type Block = InstanceType<typeof d.Paragraph> | InstanceType<typeof d.Table>;

  interface Style {
    bold?: boolean;
    italics?: boolean;
    code?: boolean;
    strike?: boolean;
  }

  const decode = (s: string) =>
    s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e] ?? _);

  const inline = (tokens: Token[] | undefined, style: Style = {}): Run[] => {
    const out: Run[] = [];
    for (const t of tokens ?? []) {
      switch (t.type) {
        case "strong":
          out.push(...inline((t as Tokens.Strong).tokens, { ...style, bold: true }));
          break;
        case "em":
          out.push(...inline((t as Tokens.Em).tokens, { ...style, italics: true }));
          break;
        case "del":
          out.push(...inline((t as Tokens.Del).tokens, { ...style, strike: true }));
          break;
        case "codespan":
          out.push(new d.TextRun({ text: decode((t as Tokens.Codespan).text), font: "Consolas", size: 19, ...style }));
          break;
        case "link": {
          const l = t as Tokens.Link;
          if (/^https?:\/\//.test(l.href)) {
            out.push(
              new d.ExternalHyperlink({
                link: l.href,
                children: [new d.TextRun({ text: decode(l.text), style: "Hyperlink", ...style })],
              })
            );
          } else out.push(new d.TextRun({ text: decode(l.text), ...style }));
          break;
        }
        case "br":
          out.push(new d.TextRun({ text: "", break: 1 }));
          break;
        case "text": {
          const tt = t as Tokens.Text;
          if (tt.tokens?.length) out.push(...inline(tt.tokens, style));
          else out.push(new d.TextRun({ text: decode(tt.text), ...style }));
          break;
        }
        case "escape":
          out.push(new d.TextRun({ text: decode((t as Tokens.Escape).text), ...style }));
          break;
        default:
          if ("text" in t && typeof t.text === "string") out.push(new d.TextRun({ text: decode(t.text), ...style }));
      }
    }
    return out;
  };

  const HEADINGS = [d.HeadingLevel.HEADING_1, d.HeadingLevel.HEADING_2, d.HeadingLevel.HEADING_3, d.HeadingLevel.HEADING_4];

  const list = (l: Tokens.List, level: number): Block[] => {
    const out: Block[] = [];
    for (const item of l.items) {
      const first: Token[] = [];
      const nested: Tokens.List[] = [];
      for (const tok of item.tokens) {
        if (tok.type === "list") nested.push(tok as Tokens.List);
        else if (tok.type === "text" || tok.type === "paragraph") first.push(...(((tok as Tokens.Text).tokens ?? [tok]) as Token[]));
      }
      const prefix = item.task ? [new d.TextRun({ text: item.checked ? "☑ " : "☐ " })] : [];
      out.push(
        new d.Paragraph({
          children: [...prefix, ...inline(first)],
          ...(l.ordered ? { numbering: { reference: "numbered", level } } : { bullet: { level } }),
        })
      );
      for (const n of nested) out.push(...list(n, Math.min(level + 1, 3)));
    }
    return out;
  };

  const blocks = (tokens: Token[]): Block[] => {
    const out: Block[] = [];
    for (const t of tokens) {
      switch (t.type) {
        case "heading": {
          const hd = t as Tokens.Heading;
          out.push(new d.Paragraph({ heading: HEADINGS[Math.min(hd.depth, 4) - 1], children: inline(hd.tokens) }));
          break;
        }
        case "paragraph":
          out.push(new d.Paragraph({ children: inline((t as Tokens.Paragraph).tokens), spacing: { after: 120 } }));
          break;
        case "list":
          out.push(...list(t as Tokens.List, 0));
          break;
        case "blockquote":
          for (const b of blocks((t as Tokens.Blockquote).tokens)) {
            if (b instanceof d.Paragraph) out.push(b);
          }
          break;
        case "code":
          for (const line of (t as Tokens.Code).text.split("\n")) {
            out.push(new d.Paragraph({ children: [new d.TextRun({ text: line, font: "Consolas", size: 19 })], spacing: { after: 0 } }));
          }
          out.push(new d.Paragraph({ children: [] }));
          break;
        case "table": {
          const tb = t as Tokens.Table;
          const cell = (c: Tokens.TableCell, header: boolean) =>
            new d.TableCell({
              children: [new d.Paragraph({ children: inline(c.tokens, header ? { bold: true } : {}) })],
              shading: header ? { fill: "F0F2F5", type: d.ShadingType.CLEAR, color: "auto" } : undefined,
              margins: { top: 60, bottom: 60, left: 100, right: 100 },
            });
          out.push(
            new d.Table({
              width: { size: 100, type: d.WidthType.PERCENTAGE },
              rows: [
                new d.TableRow({ tableHeader: true, children: tb.header.map((c) => cell(c, true)) }),
                ...tb.rows.map((r) => new d.TableRow({ children: r.map((c) => cell(c, false)) })),
              ],
            }),
            new d.Paragraph({ children: [] })
          );
          break;
        }
        case "hr":
          out.push(new d.Paragraph({ children: [], border: { bottom: { style: d.BorderStyle.SINGLE, size: 6, color: "D8DBE0", space: 1 } } }));
          break;
        case "space":
          break;
        default:
          if ("text" in t && typeof t.text === "string" && t.text.trim()) out.push(new d.Paragraph({ children: [new d.TextRun(decode(t.text))] }));
      }
    }
    return out;
  };

  const doc = new d.Document({
    title,
    creator: "Brainstorm AI",
    styles: {
      default: { document: { run: { font: "Calibri", size: 22 } } },
    },
    numbering: {
      config: [
        {
          reference: "numbered",
          levels: [0, 1, 2, 3].map((level) => ({
            level,
            format: d.LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: d.AlignmentType.START,
            style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
          })),
        },
      ],
    },
    sections: [{ children: blocks(marked.lexer(markdown)) }],
  });
  return d.Packer.toBase64String(doc);
}
