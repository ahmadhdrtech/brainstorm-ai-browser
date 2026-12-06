# Keamanan

## Melaporkan celah keamanan

**Jangan laporkan celah keamanan lewat issue publik.** Gunakan fitur **Security → Report a vulnerability** (private vulnerability reporting) di repositori GitHub ini.

Sertakan:
- versi Brainstorm AI dan versi Windows,
- langkah untuk memunculkan masalahnya,
- dampak yang kamu perkirakan.

Laporan akan ditanggapi sebisa mungkin. Ini project yang dikelola sukarela, jadi belum ada jaminan waktu respons.

## Versi yang didukung

Hanya rilis terbaru yang menerima perbaikan keamanan.

## Model keamanan singkat

- Situs AI di dalam panel **tidak** punya akses ke perintah aplikasi (IPC Tauri). Izin di `src-tauri/capabilities/default.json` hanya berlaku untuk UI lokal app.
- Satu-satunya jalur dari panel ke app adalah sinyal shortcut di `src-tauri/src/inject.js`, yang selalu ditolak sebagai jendela baru dan tidak membawa data halaman.
- Perintah penyimpanan hanya bisa membaca dan menulis di folder data app, dengan nama file yang divalidasi. Ekspor/impor hanya untuk file `.json` yang dipilih pengguna lewat dialog.
- Login dan password disimpan oleh WebView2 dan dienkripsi oleh Windows.
- API key Chat API dan token Google Drive disimpan di Windows Credential Manager. Perintah app hanya bisa menyimpan, menghapus, dan mengecek keberadaannya; isinya tidak pernah dikirim ke UI. Permintaan ke penyedia AI dan ke Google Drive dikirim dari Rust.
- Server Chat API "custom" harus `https://`, kecuali `http://localhost`.
- Login Google Drive memakai OAuth untuk aplikasi desktop: browser default, redirect ke `127.0.0.1`, PKCE, dan pengecekan `state`. Izin yang diminta hanya `drive.file` (file buatan app sendiri), `openid`, dan `email`.
- Pembaruan otomatis hanya memasang installer yang tanda tangannya cocok dengan kunci publik di `tauri.conf.json`.
