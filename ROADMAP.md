# Rencana pengembangan

Status per v0.6.0. Urutan di bawah adalah usulan prioritas, bukan janji.

## Perlu dites di Windows

Kode di bawah sudah lolos kompilasi dan clippy di Windows lewat GitHub Actions, tapi belum dicoba langsung.

- [ ] **Login Google di dalam app**: coba "Continue with Google" (popup di dalam app) dan login langsung di `accounts.google.com`. Kalau ditolak, pakai panel **Chat API** untuk Gemini.
- [ ] **Simpan password** (`src-tauri/src/win.rs`): cek bahwa tawaran "Simpan password?" muncul.
- [ ] **Chat API** dengan key asli:
  - Gemini: dengan dan tanpa *Cari di web*.
  - DeepSeek.
  - OpenRouter.
  - Ollama di `http://localhost:11434/v1`.
- [ ] **Sinkron Google Drive** dengan client OAuth sendiri (lihat `docs/google-drive.md`):
  - Hubungkan.
  - Sinkron dari dua komputer.
  - Konflik.
  - Hapus.
  - Putuskan.
- [ ] **Ekspor laporan** ke Word dan PDF (dialog cetak di browser default).
- [ ] **Pembaruan otomatis**: dari v0.6.0 ke rilis berikutnya, setelah kunci disiapkan.

## Untuk rilis publik di GitHub

- [x] Rilis otomatis lewat GitHub Actions (`.github/workflows/release.yml`). Push tag versi, misalnya `v0.6.0`, lalu terbitkan draft rilisnya.
- [x] Cek otomatis di Windows setiap push (`.github/workflows/ci.yml`), plus installer uji coba yang bisa dibuat manual dari tab Actions.
- [x] **Auto-update** lewat plugin updater Tauri dan GitHub Releases. Kode dan workflow sudah siap. Pemilik repo tinggal menjalankan `npm run setup:updater` sekali, lalu menyimpan kunci privat di GitHub Secrets.
- [x] Teks lisensi lengkap pustaka pihak ketiga ikut terpasang (`THIRD_PARTY_LICENSES.txt`, dibuat oleh `scripts/gen-licenses.py`).
- [x] Screenshot dan GIF demo di README (`docs/images/`).
- [x] Panduan kontribusi (CONTRIBUTING.md) dan template issue.
- [x] PRIVACY.md, SECURITY.md, daftar lisensi pihak ketiga, dan pernyataan merek dagang/afiliasi.
- [ ] **Client OAuth Google bawaan** untuk installer resmi: buat client di Google Cloud, isi secret `BRAINSTORM_GOOGLE_CLIENT_ID/SECRET`, lalu *Publish app* supaya login Drive tidak kedaluwarsa tiap 7 hari.
- [ ] **Code signing** installer supaya tidak muncul peringatan SmartScreen. Butuh sertifikat berbayar, atau Azure Trusted Signing.

## Fitur

- [x] **Workspace bernama** (v0.5).
- [x] **Modul analisis**: matriks hipotesis tandingan / ACH (v0.5).
- [x] **Ekspor/impor pengaturan** (v0.5).
- [x] **Panel chat lewat API resmi** (v0.6): Gemini + grounding, DeepSeek, OpenRouter + web search, server OpenAI-compatible.
- [x] **Sinkron Google Drive bawaan** (v0.6): OAuth desktop, `drive.file`, sinkron dua arah.
- [x] **Modul visualisasi** (v0.6): peta pikiran, ekspor PNG/SVG.
- [x] **Modul dokumentasi** (v0.6): laporan riset, ekspor Word/PDF/HTML/Markdown.
- [x] **Tabel perbandingan** berbobot (v0.6).
- [x] **Diskusi & Audit** (v0.6): klaim tertaut ke catatan, beberapa ronde audit, dan bandingkan hasil audit.

### Ide berikutnya

- [ ] Klaim dari jawaban Chat API bisa langsung ditambahkan ke tab Klaim (sekali klik, tanpa salin-tempel).
- [ ] Tampilan ringkas panel Chat API untuk diskusi paralel: satu pertanyaan ke beberapa model API sekaligus, lalu jawabannya dibandingkan.
- [ ] Pencarian di semua catatan, sesi, dan laporan.
- [ ] Template laporan (misalnya ringkasan eksekutif, laporan tugas kuliah).
- [ ] Mode terang.

## Tidak direncanakan

- Mengetik atau mengirim pesan ke **situs** AI secara otomatis, atau membaca isi chat secara otomatis. Ini melanggar syarat layanan kebanyakan platform AI. Untuk mengirim dari app, pakai API resmi.
- Mengakali blokir login Google di browser tertanam.
