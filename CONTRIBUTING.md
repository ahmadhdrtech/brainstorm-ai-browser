# Berkontribusi

Terima kasih sudah mau membantu Brainstorm AI.

## Melaporkan bug atau usul fitur

Buka *issue* baru dan pilih template yang sesuai. Untuk bug, sertakan:
- versi Brainstorm AI (lihat `package.json` atau nama installer) dan versi Windows,
- langkah untuk memunculkan bug,
- screenshot kalau ada.

## Mengirim perubahan kode

1. *Fork* repo ini, lalu buat *branch* dari `main`.
2. Siapkan lingkungan build (lihat bagian "Developer" di README), lalu jalankan `npm run app:dev`.
3. Sebelum mengirim *pull request*, pastikan semua ini lolos:
   ```powershell
   npx tsc --noEmit -p .
   cd src-tauri; cargo clippy --all-targets -- -D warnings; cargo test; cd ..
   ```
   GitHub Actions menjalankan cek yang sama di Windows untuk setiap push dan *pull request*.
   Kalau kamu menambah atau mengubah dependensi, perbarui daftar lisensi: `npm run licenses`.
4. Jelaskan apa yang diubah dan kenapa di deskripsi *pull request*.

## Aturan penting

- **Tidak ada otomatisasi ke situs AI.** Kode yang mengetik, mengirim, atau membaca isi chat di situs AI secara otomatis tidak akan diterima. Ini melanggar syarat layanan kebanyakan platform dan bisa membuat akun pengguna diblokir. Untuk mengirim pesan dari app, pakai **API resmi** (lihat `src-tauri/src/ai.rs`).
- **Rahasia tidak boleh disimpan di file atau dikirim ke UI.** API key dan token disimpan lewat `src-tauri/src/secrets.rs` (Windows Credential Manager), dan permintaan ke penyedia dikirim dari Rust.
- **Tidak mengakali pemblokiran keamanan pihak lain**, misalnya blokir login Google di browser tertanam.
- **Situs AI tidak boleh diberi akses ke perintah app (IPC).** Jalur satu-satunya dari panel ke app adalah sinyal shortcut di `src-tauri/src/inject.js`.
- **Logika tombol ada di dua tempat yang harus sama**: `src/core/keys.ts` dan `src-tauri/src/inject.js`.
- Teks antarmuka memakai Bahasa Indonesia.

Dengan mengirim kontribusi, kamu setuju kontribusimu dilisensikan di bawah GPL-3.0-or-later, sama seperti project ini.
