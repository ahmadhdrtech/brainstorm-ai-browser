// Bank pertanyaan untuk modul Diskusi & Audit. Ini MENU, bukan template wajib:
// pilih yang sesuai dengan bagian diskusi yang terasa kurang meyakinkan, lalu edit sebelum dikirim.
// Placeholder: {fokus} = bagian yang mau digali, {topik} = topik diskusi.

export interface Question {
  id: string;
  group: string;
  label: string;
  text: string;
}

export const QUESTION_GROUPS: { id: string; label: string; hint: string }[] = [
  { id: "socratic", label: "Gali (Socratic)", hint: "Enam jenis pertanyaan Socratic dari Richard Paul" },
  { id: "verify", label: "Verifikasi sumber", hint: "Lacak ke sumber asli, ala lateral reading / SIFT" },
  { id: "test", label: "Uji ide", hint: "Hipotesis tandingan, pre-mortem, steelman" },
];

export const QUESTIONS: Question[] = [
  // Socratic
  { id: "clarify", group: "socratic", label: "Klarifikasi", text: "Tolong perjelas maksud dari: {fokus}. Definisikan istilah kuncinya dan beri satu contoh konkret." },
  { id: "assume", group: "socratic", label: "Asumsi", text: "Asumsi apa saja yang mendasari {fokus}? Mana yang paling lemah, dan apa yang berubah kalau asumsi itu ternyata salah?" },
  { id: "evidence", group: "socratic", label: "Bukti", text: "Apa bukti untuk {fokus}? Sebutkan sumber primernya (dengan link), tahunnya, dan seberapa kuat buktinya. Kalau kamu tidak bisa menunjukkan sumbernya, katakan terus terang." },
  { id: "viewpoint", group: "socratic", label: "Sudut pandang lain", text: "Siapa yang kemungkinan tidak setuju dengan {fokus}? Jelaskan argumen terkuat mereka secara adil." },
  { id: "implication", group: "socratic", label: "Implikasi", text: "Kalau {fokus} benar, apa konsekuensinya untuk {topik}? Dan kalau ternyata salah, apa yang berubah?" },
  { id: "meta", group: "socratic", label: "Pertanyaan yang tepat?", text: "Apakah pertanyaan saya tentang {topik} sudah tepat? Pertanyaan penting apa yang seharusnya saya ajukan tapi belum?" },
  // Verifikasi
  { id: "trace", group: "verify", label: "Lacak ke sumber asli", text: "Untuk {fokus}: siapa yang pertama kali menyatakannya, dan di mana (sumber asli, bukan artikel yang mengutip)? Apakah konteks aslinya sama dengan yang kamu sampaikan?" },
  { id: "classify", group: "verify", label: "Pisahkan fakta / opini", text: "Dari jawabanmu sebelumnya, pisahkan mana FAKTA (bisa dicek), mana ANGKA, dan mana OPINI atau SARAN. Jangan menambah informasi baru." },
  { id: "list", group: "verify", label: "Daftar klaim", text: "Tuliskan semua klaim faktual dan angka dari jawabanmu sebelumnya, satu klaim per baris, tanpa nomor dan tanpa penjelasan tambahan." },
  { id: "confidence", group: "verify", label: "Tingkat keyakinan", text: "Seberapa yakin kamu dengan {fokus} (tinggi / sedang / rendah)? Informasi apa yang bisa mengubah penilaianmu?" },
  { id: "disconfirm", group: "verify", label: "Cari yang membantah", text: "Cari bukti atau sumber yang MEMBANTAH {fokus}. Jangan cari yang mendukung. Kalau tidak menemukan, jelaskan di mana saja kamu mencari." },
  { id: "recency", group: "verify", label: "Masih berlaku?", text: "Apakah {fokus} masih berlaku sekarang? Sebutkan tanggal sumbernya dan apakah ada perubahan sejak itu." },
  // Uji ide
  { id: "hypotheses", group: "test", label: "Hipotesis tandingan", text: "Beri tiga penjelasan lain yang juga bisa menjelaskan {fokus}. Untuk tiap penjelasan, bukti apa yang bisa membedakannya dari penjelasan awal?" },
  { id: "premortem", group: "test", label: "Pre-mortem", text: "Bayangkan enam bulan lagi rencana atau ide tentang {topik} ini gagal total. Tuliskan alasan-alasan paling mungkin kenapa gagal, urut dari yang paling mungkin." },
  { id: "steelman", group: "test", label: "Steelman", text: "Buat versi terkuat dari argumen yang berlawanan dengan {fokus}." },
  { id: "simple", group: "test", label: "Jelaskan langkah demi langkah", text: "Jelaskan {fokus} langkah demi langkah seperti ke pemula, tanpa melompati langkah. Tandai langkah yang kamu sendiri kurang yakin." },
  { id: "gaps", group: "test", label: "Yang terlewat", text: "Apa yang belum kita bahas tentang {topik} padahal penting untuk keputusan saya?" },
];

export function fillQuestion(text: string, focus: string, topic: string): string {
  const f = focus.trim() ? `"${focus.trim()}"` : "jawabanmu sebelumnya";
  const t = topic.trim() || "topik ini";
  return text.replaceAll("{fokus}", f).replaceAll("{topik}", t);
}

export function claimCheckPrompt(claim: string): string {
  return `Klaim: "${claim.trim()}"

Lacak klaim ini ke sumber primernya (sertakan link dan tanggal), lalu nilai: BENAR, MERAGUKAN, atau SALAH, dengan alasan singkat. Kalau kamu tidak menemukan sumber yang bisa ditunjukkan, tulis TIDAK BISA DIVERIFIKASI. Jangan mengarang sumber.`;
}

export interface AuditOptions {
  invalid: boolean;
  missing: boolean;
  counter: boolean;
  bias: boolean;
  includeClaims: boolean;
  /** Sertakan status verifikasi saya. Default mati supaya auditor menilai secara independen. */
  includeStatus: boolean;
}

export const DEFAULT_AUDIT: AuditOptions = {
  invalid: true,
  missing: true,
  counter: true,
  bias: true,
  includeClaims: true,
  includeStatus: false,
};

export function buildAuditPrompt(
  topic: string,
  transcript: string,
  claims: { text: string; status: string; source: string }[],
  o: AuditOptions,
  statusLabel: (s: string) => string
): string {
  const tasks: string[] = [];
  if (o.invalid) tasks.push("Klaim yang tidak valid, tidak akurat, sudah usang, atau terdengar masuk akal tanpa dasar. Sebutkan klaimnya, kenapa bermasalah, dan sumber pembanding (link) kalau ada.");
  if (o.missing) tasks.push("Hal penting yang terlewat atau belum dipertimbangkan.");
  if (o.counter) tasks.push("Bukti yang membantah, atau penjelasan lain yang sama masuk akalnya.");
  if (o.bias) tasks.push("Asumsi tersembunyi, bias, atau lompatan logika.");

  const parts = [
    `Kamu adalah auditor independen. Di bawah ini ada hasil diskusi saya dengan AI lain tentang: ${topic.trim() || "(lihat transkrip)"}.`,
    "",
    "Tugasmu BUKAN menyetujui hasilnya, tetapi mencari masalah:",
    ...tasks.map((t, i) => `${i + 1}. ${t}`),
    "",
    "Untuk setiap temuan, beri tingkat keyakinan (tinggi / sedang / rendah). Jangan mengarang sumber. Kalau sesuatu tidak bisa kamu verifikasi, katakan begitu. Kalau bagian tertentu sudah benar, cukup sebutkan singkat.",
  ];
  const list = claims.filter((c) => c.text.trim());
  if (o.includeClaims && list.length) {
    parts.push("", "=== KLAIM YANG PERLU DICEK ===");
    for (const c of list) {
      const status = o.includeStatus ? `[${statusLabel(c.status)}] ` : "";
      const source = o.includeStatus && c.source.trim() ? ` (sumber: ${c.source.trim()})` : "";
      parts.push(`- ${status}${c.text.trim()}${source}`);
    }
  }
  parts.push("", "=== TRANSKRIP DISKUSI ===", transcript.trim() || "(tempel transkrip diskusi dulu)");
  return parts.join("\n");
}

/** Prompt untuk membandingkan beberapa hasil audit dari AI yang berbeda. */
export function compareAuditsPrompt(topic: string, rounds: { auditor: string; result: string }[]): string {
  const body = rounds
    .map((r, i) => `--- Audit ${i + 1} (${r.auditor.trim() || "auditor tanpa nama"}) ---\n${r.result.trim()}`)
    .join("\n\n");
  return `Beberapa AI mengaudit hasil diskusi yang sama secara terpisah.${topic.trim() ? ` Topiknya: ${topic.trim()}` : ""}

${body}

Tolong bandingkan audit-audit ini:
1. Temuan apa yang disepakati semua auditor? (paling layak dipercaya)
2. Di mana mereka berbeda pendapat? Untuk tiap perbedaan, jelaskan argumen masing-masing dan bukti apa yang bisa memutuskannya.
3. Temuan apa yang hanya muncul di satu audit tapi penting?
4. Apa yang harus saya cek sendiri lebih dulu (urutkan dari yang paling berisiko)?
Jangan menambahkan klaim baru tanpa sumber; kalau tidak yakin, katakan begitu.`;
}
