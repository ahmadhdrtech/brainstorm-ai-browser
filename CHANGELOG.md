# Changelog

## 0.6.0
- **Chat API**: chat lewat API resmi Gemini (dengan Grounding with Google Search), DeepSeek, OpenRouter (dengan web search), atau server OpenAI-compatible seperti Ollama dan LM Studio.
  - Jawaban di-stream dan bisa dihentikan.
  - Proses berpikir model dan daftar sumber ditampilkan.
  - Percakapan tersimpan.
  - API key disimpan di Windows Credential Manager.
- **Perbandingan**: tabel keputusan berbobot. Bobot dan skor 1–5, kriteria wajib, total %, peringkat, kriteria pembeda, serta prompt minta AI menilai atau mengkritik.
- **Dokumentasi**: susun sesi riset, analisis, perbandingan, dan catatan menjadi laporan, lalu rapikan dengan AI. Ekspor ke Word (.docx), PDF (lewat dialog cetak), HTML, dan Markdown.
- **Visualisasi**: peta pikiran dari outline, catatan, sesi, analisis, atau perbandingan. Tata letak dua sisi atau ke kanan, cabang bisa dilipat, peta bisa digeser dan di-zoom. Ekspor ke PNG/SVG.
- **Diskusi & Audit**:
  - Beberapa ronde audit dari AI berbeda, dengan prompt untuk membandingkan hasil audit.
  - Klaim bisa ditautkan ke catatan.
  - Tombol "buat laporan".
  - Panel Chat API bisa dipilih sebagai tujuan, dan pertanyaan langsung masuk ke kolom ketiknya.
  - Sesi lama otomatis dikonversi.
- **Sinkron Google Drive**: OAuth desktop di browser default (loopback + PKCE), izin `drive.file`. Sinkron dua arah dengan salinan konflik; file yang dihapus dipindah ke trash. Bisa otomatis tiap 10 menit.
- **Pembaruan otomatis**: lewat GitHub Releases dengan verifikasi tanda tangan (aktif setelah kunci disiapkan, lihat `scripts/setup-updater.mjs`).
- **Lisensi pihak ketiga** lengkap ikut terpasang, dan bisa dibuka dari Pengaturan → Tentang. Teksnya dibuat otomatis oleh `scripts/gen-licenses.py`.
- Pengaturan: bagian Chat API, Sinkron Drive, dan Tentang. Ekspor pengaturan tidak lagi menyertakan data akun.
- GitHub Actions:
  - Cek otomatis di Windows setiap push (TypeScript, build, clippy, unit test).
  - Installer uji coba bisa dibuat manual dari tab Actions.
  - Perbaikan checkout untuk repo berformat SHA-256.
- README: daftar isi, screenshot, GIF demo, dan diagram.

## 0.5.0
- **Workspace bernama** (`Ctrl+Alt+W`): simpan susunan & isi panel, buka di jendela ini atau di jendela baru, perbarui, hapus.
- **Analisis**: matriks hipotesis tandingan (ACH) dengan skor ketidakkonsistenan berbobot kredibilitas, penanda bukti tidak diagnostik, impor klaim dari Diskusi & Audit, minta AI mengkritik matriks, ekspor ke Catatan.
- **Ekspor & impor pengaturan** (Pengaturan → Ekspor & impor), opsional beserta workspace bernama.
- Lisensi GPL-3.0-or-later.

## 0.4.0
- **Diskusi & Audit** menggantikan Relay Prompt: bank pertanyaan (Socratic, verifikasi sumber, uji ide, dan pertanyaan sendiri), catatan klaim dengan status & sumber, "Cari sendiri" di panel baru, serta audit independen oleh AI lain. Sesi Relay lama otomatis dikonversi.
- README untuk publik, kebutuhan perangkat, ROADMAP, dan workflow rilis GitHub Actions.

## 0.3.0
- Isi cepat: `Ctrl+T`, `Ctrl+O`, `Ctrl+Shift+1…9`.
- Layout: memilih panel yang ditampilkan, Layout 1 = panel aktif, "kembalikan layout" (`Ctrl+Alt+Z`), panel tersembunyi bisa diklik di title bar.
- Tukar posisi panel (seret header, `Ctrl+Alt+Shift+panah`, `Shift+H J K L` di mode navigasi).
- Zoom otomatis 100% / 80%. Pengaturan terbuka penuh. Daftar shortcut di Command palette. Notifikasi mengikuti shortcut aktif.
- Perbaikan: keyboard kadang tidak terbaca setelah memakai Command palette.

## 0.2.0
- Profil (termasuk Tamu & InPrivate), simpan password, banyak jendela, popup login di dalam app.
- Pengaturan, shortcut yang bisa diubah, mode navigasi ala vim, samakan ukuran panel.

## 0.1.0
- Layout multi-panel, panel AI, mode fokus, Command palette, Catatan, Relay Prompt.
