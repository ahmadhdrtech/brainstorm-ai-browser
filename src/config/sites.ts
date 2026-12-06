export interface Site {
  id: string;
  name: string;
  url: string;
  color: string;
  /** Catatan singkat yang tampil di launcher. */
  note?: string;
}

// Tambah, hapus, atau ubah urutan situs AI di sini.
export const SITES: Site[] = [
  { id: "claude", name: "Claude", url: "https://claude.ai/new", color: "#d97757" },
  { id: "chatgpt", name: "ChatGPT", url: "https://chatgpt.com/", color: "#10a37f" },
  {
    id: "gemini",
    name: "Gemini",
    url: "https://gemini.google.com/app",
    color: "#4f8df5",
    note: "Login Google bisa ditolak di dalam app",
  },
  { id: "deepseek", name: "DeepSeek", url: "https://chat.deepseek.com/", color: "#4d6bfe" },
  { id: "grok", name: "Grok", url: "https://grok.com/", color: "#b4b8bf" },
  { id: "qwen", name: "Qwen", url: "https://chat.qwen.ai/", color: "#7b6cff" },
  { id: "perplexity", name: "Perplexity", url: "https://www.perplexity.ai/", color: "#20b8cd" },
];

export function siteById(id: string): Site | undefined {
  return SITES.find((s) => s.id === id);
}

/** Ubah ketikan pengguna ("deepseek.com", "https://...") menjadi URL lengkap. */
export function normalizeUrl(input: string): string | null {
  const t = input.trim();
  if (!t || /\s/.test(t)) return null;
  const withScheme = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    return u.hostname.includes(".") ? u.toString() : null;
  } catch {
    return null;
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
