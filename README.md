# Brainstorm AI

Browser desktop untuk riset dan brainstorming dengan banyak AI sekaligus: Claude, ChatGPT, Gemini, DeepSeek, Grok, Qwen, Perplexity, NotebookLM, atau situs apa pun. Semua tampil berdampingan dalam **satu jendela**, dan bisa diatur sepenuhnya dari keyboard.

Dibuat dengan [Tauri v2](https://tauri.app) (Rust) dan WebView2.

![Demo Brainstorm AI: membuka panel, mode navigasi, tukar panel, dan command palette](docs/images/demo.gif)

> **Prinsip utama: kamu tetap pengguna manual.** Brainstorm AI tidak pernah mengetik, mengirim, atau membaca isi chat di situs AI secara otomatis. App hanya menata tampilan, menyusun pertanyaan, dan menyalinnya ke clipboard. Kamu sendiri yang menempel dan menekan kirim. Ini sengaja, karena kebanyakan platform AI melarang akses otomatis (bot/script) ke layanan chat mereka.
>
> Kalau ingin mengirim langsung dari app, pakai panel **Chat API**: pertanyaan dikirim lewat **API resmi** penyedia memakai API key milikmu sendiri, cara yang memang disediakan penyedia untuk aplikasi.

## Daftar isi

- [Fitur](#fitur)
- [Tampilan](#tampilan)
  - [Alur riset](#alur-riset)
  - [Keyboard](#keyboard)
  - [Workspace & pengaturan](#workspace--pengaturan)
- [Kebutuhan perangkat](#kebutuhan-perangkat)
- [Instalasi](#instalasi)
  - [Pengguna](#pengguna)
  - [Developer (build sendiri)](#developer-build-sendiri)
- [Cara pakai singkat](#cara-pakai-singkat)
  - [Diskusi & Audit](#diskusi--audit)
  - [Chat API](#chat-api)
  - [Sinkron Google Drive](#sinkron-google-drive)
- [Data & privasi](#data--privasi)
- [Batasan yang diketahui](#batasan-yang-diketahui)
- [Tanggung jawab pengguna](#tanggung-jawab-pengguna)
- [Merek dagang & afiliasi](#merek-dagang--afiliasi)
- [Keamanan](#keamanan)
- [Rencana & kontribusi](#rencana--kontribusi)
- [Struktur kode](#struktur-kode)
- [Dukung pengembang](#dukung-pengembang)
- [Lisensi](#lisensi)

---

## Fitur

- **Layar terbagi bebas** (1–6 panel atau lebih). Ukuran bisa digeser, posisi panel bisa ditukar dengan seret header atau dengan keyboard, dan layout sebelumnya bisa dikembalikan persis seperti semula.
- **Keyboard-first**:
  - Command palette (`Ctrl+K`) memuat semua perintah dan daftar semua shortcut.
  - Mode navigasi ala vim (`Esc Esc`): pindah panel dengan `Ctrl+panah` atau `H J K L`.
  - "Isi cepat": `Ctrl+T` lalu satu tombol untuk membuka panel baru.
  - Semua shortcut bisa diubah.
- **Profil seperti browser**: profil sendiri, Tamu, dan InPrivate. Login dan password tersimpan per profil. Tiap jendela punya profil default, dan tiap panel bisa memakai profil lain.
- **Banyak jendela**, dengan profil yang sama maupun berbeda.
- **Workspace bernama** (`Ctrl+Alt+W`): simpan susunan panel beserta isinya, misalnya "Riset SEO", lalu buka lagi di jendela ini atau di jendela baru.
- **Diskusi & Audit**: alat bantu riset dengan AI (lihat di bawah). Satu sesi bisa diaudit beberapa AI sekaligus, lalu hasil audit mereka dibandingkan. Klaim bisa ditautkan ke catatan.
- **Chat API**: chat lewat API resmi Gemini, DeepSeek, OpenRouter, atau model di komputer sendiri (Ollama, LM Studio). Bisa memakai **pencarian web dengan sumber** (Grounding with Google Search di Gemini, web search di OpenRouter). API key disimpan di Windows Credential Manager.
- **Analisis**: matriks hipotesis tandingan (*Analysis of Competing Hypotheses*). Bandingkan beberapa penjelasan terhadap bukti dan lihat mana yang paling sedikit dibantah. Klaim dari sesi Diskusi & Audit bisa langsung diambil sebagai bukti.
- **Perbandingan**: tabel keputusan berbobot. Ada opsi × kriteria, bobot, skor 1–5, kriteria wajib, total %, dan peringkat, plus keterangan kriteria mana yang paling membedakan dua opsi teratas.
- **Dokumentasi**: susun sesi riset, analisis, perbandingan, dan catatan menjadi laporan. Laporannya memuat klaim beserta status verifikasinya, hasil audit, daftar yang masih perlu dicek, dan daftar sumber. Ekspor ke **Word (.docx)**, **PDF**, HTML, atau Markdown.
- **Visualisasi**: peta pikiran dari outline, catatan, sesi riset, analisis, atau perbandingan. Cabang bisa dilipat, peta bisa digeser dan di-zoom, lalu diekspor ke PNG/SVG.
- **Catatan** Markdown yang tersimpan sebagai file biasa.
- **Sinkron Google Drive**: catatan, sesi, laporan, dan data lain disinkronkan dua arah ke folder *Brainstorm AI* di Drive-mu. Login Google lewat browser default, dan app hanya bisa melihat file yang dibuatnya sendiri.
- **Pembaruan otomatis**: versi baru dari GitHub Releases diverifikasi tanda tangan digitalnya sebelum dipasang.
- **Zoom otomatis**: 100% saat satu panel, 80% saat layar terbagi.
- **Pengaturan**: perilaku saat dibuka (lanjutkan sesi atau mulai bersih), situs AI, izin situs (mikrofon, kamera, notifikasi, dll.), hapus cookie per situs, popup login, shortcut, Chat API, Sinkron Drive, dan pembaruan.

## Tampilan

> Di semua gambar, isi situs AI diganti blok abu-abu (*tampilan situs AI (ilustrasi)*). Di app aslinya, panel itu menampilkan situs AI yang kamu buka, dengan akunmu sendiri.

**Tampilan utama**: tiga situs AI dan modul Diskusi & Audit dalam satu jendela, disimpan sebagai workspace "Riset SEO Sekolah".

![Tampilan utama](docs/images/01-tampilan-utama.png)

### Alur riset

![Alur riset: Diskusi, Klaim, Audit, Kesimpulan](docs/images/alur-riset.png)

| 1 · Diskusi | 2 · Klaim | 3 · Audit |
|---|---|---|
| ![Tab Diskusi](docs/images/07-diskusi.png) | ![Tab Klaim](docs/images/08-klaim.png) | ![Tab Audit](docs/images/09-audit.png) |
| Pilih pertanyaan dari bank pertanyaan, lalu salin ke panel AI. | Cek klaim satu per satu; warna kiri menunjukkan statusnya. | Prompt audit untuk AI lain, dibuat otomatis dari transkrip. |

| Analisis (ACH) | Catatan |
|---|---|
| ![Matriks analisis hipotesis](docs/images/10-analisis.png) | ![Catatan Markdown](docs/images/11-catatan.png) |

| Perbandingan | Dokumentasi |
|---|---|
| ![Tabel keputusan berbobot](docs/images/15-perbandingan.png) | ![Laporan riset dari sesi](docs/images/16-dokumentasi.png) |

| Visualisasi | Chat API |
|---|---|
| ![Peta pikiran](docs/images/17-visualisasi.png) | ![Chat API dengan sumber](docs/images/14-chat-api.png) |

*Percakapan di gambar Chat API adalah contoh ilustrasi dari "server lokal", bukan jawaban asli dari penyedia mana pun.*

### Keyboard

![Peta navigasi keyboard](docs/images/navigasi-keyboard.png)

| Mode navigasi (`Esc Esc`) | Isi cepat (`Ctrl+T`) |
|---|---|
| ![Mode navigasi](docs/images/04-mode-navigasi.png) | ![Isi cepat](docs/images/03-isi-cepat.png) |
| **Command palette (`Ctrl+K`)** | **Pilih panel untuk layout (`Ctrl+Alt+2`)** |
| ![Command palette](docs/images/02-command-palette.png) | ![Pilih layout](docs/images/06-pilih-layout.png) |

### Workspace & pengaturan

| Workspace (`Ctrl+Alt+W`) | Profil | Shortcut |
|---|---|---|
| ![Workspace](docs/images/05-workspace.png) | ![Pengaturan profil](docs/images/13-pengaturan-profil.png) | ![Pengaturan shortcut](docs/images/12-pengaturan-shortcut.png) |
| **Chat API** | **Sinkron Drive** | **Tentang & pembaruan** |
| ![Pengaturan Chat API](docs/images/18-pengaturan-chat-api.png) | ![Pengaturan Sinkron Drive](docs/images/19-pengaturan-sinkron-drive.png) | ![Pengaturan Tentang](docs/images/20-pengaturan-tentang.png) |

## Kebutuhan perangkat

Saat ini Brainstorm AI **hanya untuk Windows**. Dikembangkan dan dicoba di Windows 64-bit.

| | Minimum | Disarankan |
|---|---|---|
| Sistem operasi | Windows 10, 64-bit (x64) | Windows 11, 64-bit (x64) |
| Prosesor | x64, 4 thread | 8 thread atau lebih |
| RAM | 8 GB (sampai ±3 panel AI) | 16 GB (4–6 panel AI) |
| Layar | 1366 × 768 | 1920 × 1080 atau lebih |
| Penyimpanan | ±500 MB untuk app & cache browser | 2 GB+ kalau banyak profil |
| Komponen | Microsoft Edge **WebView2 Runtime** (sudah ada di Windows 10/11 yang ter-update) | — |
| Jaringan | Koneksi internet | — |

Catatan:
- Angka RAM adalah perkiraan. Setiap panel AI adalah halaman web berat (±200–500 MB per panel, tergantung situsnya), dan panel yang disembunyikan tetap memakai memori.
- **Belum didukung**: Windows ARM64, Windows 7/8, macOS, dan Linux. Kodenya disiapkan agar bisa diperluas, tapi belum dites.

## Instalasi

### Pengguna

Unduh installer `.exe` terbaru dari halaman **Releases** repo ini, lalu jalankan. Installer belum ditandatangani (*code signing*), jadi Windows SmartScreen bisa menampilkan peringatan. Pilih **More info → Run anyway** kalau kamu percaya sumbernya.

Mulai v0.6, app memeriksa versi baru saat dibuka (bisa dimatikan di Pengaturan → Tentang). Pembaruan baru dipasang setelah kamu setuju, dan tanda tangan digitalnya diverifikasi lebih dulu.

### Developer (build sendiri)

Kebutuhan tambahan untuk build:

| Kebutuhan | Cek | Catatan |
|---|---|---|
| Rust (toolchain **MSVC**) | `rustc --version` | [rustup.rs](https://rustup.rs), lalu `rustup default stable-msvc` |
| Microsoft C++ Build Tools | — | Visual Studio Installer → "Desktop development with C++" |
| Node.js 20+ (atau Bun) | `node --version` | |
| Ruang disk | — | ±20 GB kosong. Toolchain Rust + Build Tools ±6–8 GB, folder `src-tauri\target` bisa 5–12 GB setelah build dev dan release |

```powershell
git clone <url-repo-ini>
cd brainstorm-ai-browser
npm install          # atau: bun install
npm run app:dev      # mode pengembangan
npm run app:build    # installer → src-tauri\target\release\bundle\nsis\
```

Build pertama butuh beberapa menit karena Rust mengompilasi semua dependensi.

Folder `src-tauri\target` hanya berisi hasil build sementara, bukan bagian dari app, dan aman dihapus kapan saja. Untuk mengosongkannya:

```powershell
cd src-tauri
cargo clean          # hapus semua hasil build (build berikutnya jadi lama lagi)
```

Ukuran 500 MB di tabel *Kebutuhan perangkat* adalah untuk pengguna yang memasang installer, bukan untuk build dari kode.

---

## Cara pakai singkat

| Shortcut | Fungsi |
|---|---|
| `Ctrl+K` | Command palette (semua perintah & daftar shortcut) |
| `Ctrl+,` | Pengaturan |
| `Esc Esc` | Mode navigasi: `Ctrl+panah` / `H J K L` pindah panel, `Shift+H J K L` tukar panel, `I` kembali mengetik, `Esc` keluar |
| `Ctrl+T` / `Ctrl+O` | Panel baru / ganti isi panel aktif. Pilih isinya dengan satu tombol |
| `Ctrl+Shift+1` … `9` | Panel baru langsung berisi isi cepat nomor 1–9 |
| `Ctrl+1` … `9` | Lompat ke panel 1–9 |
| `Ctrl+Alt+Shift+panah` | Tukar panel aktif dengan panel di sebelahnya |
| `F11` | Perbesar panel aktif / kembalikan |
| `Ctrl+Alt+1` … `6` | Layout 1–6 panel (pilih panel yang ditampilkan) |
| `Ctrl+Alt+Z` | Kembalikan layout sebelumnya |
| `Ctrl+Alt+H` | Tampilkan panel tersembunyi |
| `Ctrl+Alt+0` | Samakan ukuran panel |
| `Ctrl+N` / `Ctrl+Shift+N` | Jendela baru / jendela InPrivate |
| `Ctrl+Alt+W` | Workspace bernama: simpan / buka |
| `Ctrl+Shift+L` | Diskusi & Audit |

**Isi cepat**: situs AI (urutan sesuai Pengaturan → Situs AI), lalu modul, lalu panel kosong, diberi tombol `1–9`, `0`, lalu `A`, `B`, dan seterusnya. Di panel kosong, tombolnya bisa langsung ditekan.

### Diskusi & Audit

Alur riset yang didukung:

1. **Diskusi**: berdiskusi mendalam dengan **satu** AI, dan kamu yang menjadi pengkritiknya. Tempel bagian jawaban yang terasa kurang meyakinkan, lalu pilih pertanyaan dari **bank pertanyaan** sesuai kebutuhan:
   - *Gali (Socratic)*: klarifikasi, asumsi, bukti, sudut pandang lain, implikasi, apakah pertanyaannya sudah tepat.
   - *Verifikasi sumber*: lacak ke sumber asli, pisahkan fakta dan opini, daftar klaim, tingkat keyakinan, cari yang membantah, apakah masih berlaku.
   - *Uji ide*: hipotesis tandingan, pre-mortem, steelman, jelaskan langkah demi langkah, apa yang terlewat.
   - *Pertanyaan saya*: buat sendiri, dan boleh memakai `{fokus}` serta `{topik}`.

   Pertanyaan bisa digabung dan diedit dulu, lalu tekan **Kirim ke panel**. Untuk situs AI, teks disalin, jadi tinggal `Ctrl+V` lalu kirim. Untuk panel Chat API, teks langsung masuk ke kolom ketiknya.
2. **Klaim**: catat klaim penting (atau tempel hasil pertanyaan "Daftar klaim"), lalu cek satu per satu. **Tanya AI** meminta AI melacak sumbernya. **Cari sendiri** membuka pencarian Google di panel baru. Beri status: belum dicek, terverifikasi, bertentangan, atau tidak bisa diverifikasi.
   Klaim juga bisa **ditautkan ke catatan**, misalnya untuk mencatat hasil pengecekan.
3. **Audit**: tempel transkrip diskusi dan kirim ke AI **lain** sebagai auditor independen. Auditor diminta mencari klaim tidak valid, yang terlewat, bukti yang membantah, serta asumsi dan bias. Status verifikasimu tidak disertakan secara default, supaya auditor tidak ikut terpengaruh. Kamu bisa meminta **beberapa AI** mengaudit sesi yang sama, lalu memakai **Bandingkan hasil audit** untuk melihat temuan yang disepakati semua auditor dan yang diperdebatkan.
4. Tulis **kesimpulan**, lalu tekan tombol **laporan** untuk menyusunnya di modul Dokumentasi, atau ekspor ke Catatan.

Metodenya diadaptasi dari *Socratic questioning* (Richard Paul), *lateral reading / SIFT* (Mike Caulfield), *Analysis of Competing Hypotheses* (Richards Heuer), *pre-mortem* (Gary Klein), dan praktik peer review.

### Chat API

1. Ambil API key di situs penyedia:
   - [Google AI Studio](https://aistudio.google.com/apikey) (Gemini)
   - [DeepSeek](https://platform.deepseek.com/api_keys)
   - [OpenRouter](https://openrouter.ai/keys)
2. Buka **Pengaturan → Chat API**, tempel key-nya, lalu tekan Simpan. Key disimpan di Windows Credential Manager.
3. Buka panel **Chat API** lewat `Ctrl+T` atau `Ctrl+K`. Pilih penyedia dan model (tombol ↻ memuat daftar model), lalu tulis pertanyaan dan tekan `Ctrl+Enter`.
4. Centang **Cari di web** supaya jawaban memakai hasil pencarian dan menyertakan sumber yang bisa diklik.

Pemakaian API mengikuti kuota dan harga tiap penyedia. Pencarian web bisa dikenai biaya atau kuota tambahan, jadi cek halaman harga penyedia. Untuk model di komputer sendiri, isi **Server custom** dengan alamat `http://localhost:11434/v1` (Ollama) atau alamat server LM Studio.

### Sinkron Google Drive

Buka **Pengaturan → Sinkron Drive → Hubungkan Google Drive**. Login dibuka di browser default. Setelah terhubung, data disinkronkan saat app dibuka dan setiap 10 menit, atau kapan saja lewat **Sinkron sekarang**.

Kalau kamu build sendiri, buat client OAuth dulu. Panduannya ada di [docs/google-drive.md](docs/google-drive.md).

---

## Data & privasi

Semua data disimpan **di komputermu**. Tidak ada server Brainstorm AI, tanpa analitik dan tanpa pelacakan. Detailnya ada di [PRIVACY.md](PRIVACY.md).

```
Documents\Brainstorm AI\
  notes\          catatan (.md)
  relay\          sesi Diskusi & Audit (.json)
  analysis\       matriks Analisis (.json)
  compare\        tabel Perbandingan (.json)
  reports\        laporan Dokumentasi (.json)
  maps\           peta pikiran Visualisasi (.json)
  chats\          percakapan Chat API (.json)
  workspaces\     workspace bernama (.json)
  windows\        layout tiap jendela
  trash\          file yang dihapus dari app
  settings.json   pengaturan
  session.json    jendela yang dipulihkan saat app dibuka
```

Login, cookie, dan password disimpan oleh WebView2 di `%LOCALAPPDATA%\com.gneestudio.brainstorm-ai\` dan dienkripsi oleh Windows. API key dan token login Google Drive disimpan di **Windows Credential Manager**, tidak pernah di file biasa, dan tidak ikut ekspor pengaturan.

Data baru keluar dari komputermu kalau kamu sendiri memakai fitur yang membutuhkannya:

- **Chat API**: isi percakapan dikirim ke penyedia yang kamu pilih.
- **Sinkron Google Drive**: file di folder data dikirim ke Drive-mu.
- **Pembaruan otomatis**: app memeriksa versi terbaru di GitHub.

Kalau tidak memakai Sinkron Drive, kamu tetap bisa mencadangkan folder `Documents\Brainstorm AI` lewat *Google Drive for desktop*.

## Batasan yang diketahui

- **Google bisa menolak login dari browser di dalam aplikasi** ("This browser or app may not be secure"). Ini kebijakan Google, dan app ini sengaja tidak mencoba mengakalinya. Pakai login email di situs yang bersangkutan.
- **Daftar password tersimpan belum bisa dilihat satu per satu.** WebView2 belum menyediakan API-nya.
- **Panel AI selalu tampil di atas UI app.** Saat palette, jendela pilih, atau drag aktif, panel AI disembunyikan sebentar.
- **Banyak webview dalam satu jendela memakai fitur `unstable` Tauri.** Versinya dikunci di `Cargo.lock`.
- **Sinkron Drive memakai client OAuth yang sama di semua komputer.** Izin `drive.file` hanya bisa melihat file yang dibuat oleh client yang sama. Selama aplikasi OAuth masih berstatus *Testing* di Google Cloud, login perlu diulang setiap 7 hari.
- **Installer belum ditandatangani dengan sertifikat code signing**, jadi Windows SmartScreen bisa memperingatkan saat instalasi. Ini terpisah dari tanda tangan pembaruan otomatis, yang sudah memverifikasi installer.

## Tanggung jawab pengguna

Kamu tetap terikat syarat layanan setiap situs yang kamu buka di Brainstorm AI. Jangan memakai app ini untuk mengotomatiskan akses ke layanan yang melarangnya.

## Merek dagang & afiliasi

Brainstorm AI adalah project independen dan **tidak berafiliasi dengan, disponsori, atau didukung oleh** Anthropic, OpenAI, Google, DeepSeek, xAI, Alibaba Cloud (Qwen), Perplexity, maupun penyedia AI lain. Claude, ChatGPT, Gemini, NotebookLM, DeepSeek, Grok, Qwen, Perplexity, dan nama layanan lain yang disebut di sini adalah merek dagang milik pemiliknya masing-masing. Nama-nama itu disebut hanya untuk menjelaskan situs mana yang bisa dibuka di app ini.

## Keamanan

Laporkan celah keamanan secara privat. Lihat [SECURITY.md](SECURITY.md).

## Rencana & kontribusi

Lihat [ROADMAP.md](ROADMAP.md) untuk rencana pengembangan, dan [CONTRIBUTING.md](CONTRIBUTING.md) untuk cara melaporkan bug atau mengirim perubahan.

## Struktur kode

```
src/                      UI (TypeScript tanpa framework, Vite)
  ui/app.ts               layout, panel, fokus, mode navigasi, profil, palette
  ui/chooser.ts           jendela pilih cepat
  core/keys.ts            daftar aksi & shortcut default (harus sama dengan inject.js)
  core/settings.ts        pengaturan, disinkronkan ke semua jendela
  core/layout.ts          logika pohon layout
  core/updater.ts         pembaruan otomatis
  core/autosync.ts        sinkron Drive di latar belakang
  modules/                notes/, relay/ (Diskusi & Audit), apichat/ (Chat API), analysis/,
                          compare/ (Perbandingan), report/ (Dokumentasi), mindmap/ (Visualisasi),
                          settings/, shared/ (kirim ke AI, ekspor Word/PDF/HTML)
src-tauri/src/
  lib.rs, windows.rs      startup, banyak jendela, pemulihan sesi
  panes.rs                panel AI: profil, popup login, izin, zoom, data situs
  inject.js               script kecil di panel AI: hanya shortcut, mode navigasi, deteksi fokus
  ai.rs                   Chat API: permintaan & streaming ke penyedia (Gemini, OpenAI-compatible)
  drive.rs                Sinkron Google Drive: OAuth desktop (PKCE), sinkron dua arah
  secrets.rs              API key & token di Windows Credential Manager
  state.rs, storage.rs, win.rs
scripts/
  gen-licenses.py         daftar & teks lisensi pihak ketiga (ikut terpasang bersama app)
  setup-updater.mjs       siapkan kunci tanda tangan pembaruan otomatis
```

Cek lokal sebelum kirim perubahan: `npx tsc --noEmit -p .`, lalu `cargo clippy --all-targets` dan `cargo test` di folder `src-tauri`. GitHub Actions menjalankan cek yang sama di Windows setiap push.

Menambah modul: buat `src/modules/<nama>/<nama>.ts` yang mengekspor `ModuleDef`, lalu daftarkan di `src/modules/registry.ts`.

## Dukung pengembang

Brainstorm AI gratis dan open source. Kalau app ini membantu riset atau kerjaanmu, kamu bisa mendukung pengembangannya lewat QRIS (bisa dibayar dari semua m-banking dan e-wallet berlogo QRIS). Dukungan bersifat sukarela: tidak membuka fitur tambahan dan tidak memengaruhi prioritas issue.

<img src="docs/images/qris-dukung.jpg" alt="QRIS AhmadHdr Solutions untuk mendukung pengembang" width="300">

Cara lain yang sama berharganya: beri ⭐ di repo ini, laporkan bug, atau ceritakan ke teman yang sering riset pakai AI.

## Lisensi

Copyright (C) 2026 ahmadhdrtech dan kontributor.

[GNU General Public License v3.0 atau lebih baru](LICENSE) (GPL-3.0-or-later). Brainstorm AI diberikan **tanpa jaminan apa pun** (lihat bagian 15–16 GPL). Lisensi pustaka pihak ketiga ada di [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

Kamu bebas memakai, mempelajari, mengubah, dan membagikan Brainstorm AI. Kalau kamu mendistribusikan versi yang sudah diubah, kode sumbernya wajib ikut dibagikan dengan lisensi yang sama.
