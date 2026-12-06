# Rencana pengembangan

Status per v0.5.0. Urutan di bawah adalah usulan prioritas, bukan janji.

## Perlu dites / diputuskan dulu

- [ ] **Login Google di dalam app.** Coba "Continue with Google" (popup di dalam app) dan login langsung di `accounts.google.com`. Hasilnya menentukan apakah panel Gemini web bisa dipakai, atau perlu panel chat lewat API.
- [ ] **Simpan password** (`src-tauri/src/win.rs`). Kode khusus Windows ini belum pernah dikompilasi di luar mesin pengembang. Cek bahwa tawaran "Simpan password?" muncul.
- [x] **Lisensi**: GPL-3.0-or-later.

## Untuk rilis publik di GitHub

- [ ] Rilis otomatis lewat GitHub Actions (`.github/workflows/release.yml`). Sudah disiapkan, tinggal push tag versi, misalnya `v0.5.0`.
- [ ] **Code signing** installer supaya tidak muncul peringatan SmartScreen. Butuh sertifikat berbayar, atau Azure Trusted Signing.
- [ ] **Auto-update** lewat plugin updater Tauri dan GitHub Releases.
- [x] Screenshot dan GIF demo di README (`docs/images/`).
- [x] Panduan kontribusi (CONTRIBUTING.md) dan template issue.
- [x] PRIVACY.md, SECURITY.md, daftar lisensi pihak ketiga, dan pernyataan merek dagang/afiliasi.
- [ ] Sertakan teks lisensi lengkap pustaka pihak ketiga di dalam installer, misalnya dengan `cargo about`. Lisensi MIT/Apache mewajibkan teksnya ikut saat membagikan file biner.

## Fitur yang sudah dirancang tapi belum dibuat

- [ ] **Sinkron Google Drive bawaan**: login Google lewat browser sistem (OAuth, cara yang disarankan Google), lalu folder data dicadangkan otomatis. Sementara ini pakai Google Drive for desktop.
- [ ] **Panel chat lewat API resmi** (Gemini free tier, DeepSeek, OpenRouter): cadangan kalau login web ditolak, dan bisa memakai web search/grounding untuk verifikasi.
- [x] **Workspace bernama** (v0.5).
- [ ] **Modul visualisasi**: diagram/mind map dari hasil diskusi atau catatan.
- [ ] **Modul dokumentasi**: menyusun hasil riset dan catatan menjadi dokumen rapi (ekspor .md/.docx/PDF).
- [x] **Modul analisis**: matriks hipotesis tandingan / ACH (v0.5).
- [ ] Modul analisis lanjutan: tabel perbandingan opsi (misalnya membandingkan vendor atau tools dengan kriteria berbobot).
- [ ] **Diskusi & Audit**: tautkan klaim ke catatan, riwayat audit dari beberapa AI untuk satu topik, dan ekspor laporan.
- [x] **Ekspor/impor pengaturan** (v0.5). Login dan password tidak bisa ikut karena dienkripsi per komputer.

## Tidak direncanakan

- Mengetik atau mengirim pesan ke situs AI secara otomatis, atau membaca isi chat secara otomatis. Ini melanggar syarat layanan kebanyakan platform AI.
- Mengakali blokir login Google di browser tertanam.
