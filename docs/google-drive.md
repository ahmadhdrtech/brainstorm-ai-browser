# Menyiapkan Sinkron Google Drive

Brainstorm AI menyinkronkan data ke Google Drive lewat **OAuth 2.0 untuk aplikasi desktop**:

- Login Google dibuka di browser default, bukan di dalam app.
- App menerima kode login lewat alamat lokal `http://127.0.0.1:<port>`, dengan PKCE.
- Izin yang diminta hanya `drive.file`, `openid`, dan `email`. Dengan `drive.file`, app hanya bisa melihat file yang dibuatnya sendiri, yaitu isi folder **Brainstorm AI** di Drive. File Drive lainnya tidak terlihat oleh app.

Supaya tombol **Hubungkan Google Drive** bisa dipakai, app butuh *client OAuth* dari Google Cloud. Ada dua cara:

| Cara | Untuk siapa |
|---|---|
| **Client bawaan build**. Diisi saat GitHub Actions membuat installer, dari secret `BRAINSTORM_GOOGLE_CLIENT_ID` dan `BRAINSTORM_GOOGLE_CLIENT_SECRET`. | Pemilik repo yang merilis installer resmi |
| **Client sendiri**. Diisi di Pengaturan → Sinkron Drive → *Client OAuth sendiri*. | Siapa pun yang build sendiri dari kode |

Untuk aplikasi desktop, Google menganggap client secret **tidak rahasia**, karena siapa pun yang punya installer bisa membacanya. Keamanannya dijaga oleh PKCE dan oleh persetujuan pengguna di layar login Google. Meski begitu, jangan commit client secret ke repo. Simpan di GitHub Secrets.

## 1. Buat project dan aktifkan Drive API

1. Buka <https://console.cloud.google.com/>, lalu buat project baru (misalnya `brainstorm-ai`).
2. Buka **APIs & Services → Library**, cari **Google Drive API**, lalu klik **Enable**.

## 2. Atur layar persetujuan (Google Auth Platform)

1. Buka **Google Auth Platform → Branding**. Isi nama app (`Brainstorm AI`), email dukungan, dan email kontak developer.
2. Buka **Audience**:
   - **User type**: *External*.
   - Selama status masih **Testing**, tambahkan akun Google kamu di **Test users**.
3. Buka **Data Access → Add or remove scopes**. Tambahkan:
   - `.../auth/drive.file`
   - `openid`
   - `.../auth/userinfo.email`

   Ketiganya termasuk *non-sensitive scopes*.

## 3. Buat client ID

1. Buka **Google Auth Platform → Clients → Create client**.
2. Pilih application type **Desktop app**, beri nama, lalu klik **Create**.
3. Salin **Client ID** dan **Client secret**.

Client tipe Desktop app tidak perlu mendaftarkan redirect URI. Alamat `http://127.0.0.1` dengan port acak otomatis diizinkan.

## 4. Pasang di app atau di build

- **Build sendiri / pemakaian pribadi**: buka Brainstorm AI → Pengaturan → Sinkron Drive → *Client OAuth sendiri*, lalu isi Client ID dan Client secret.
- **Installer resmi**: di GitHub, buka **Settings → Secrets and variables → Actions**, lalu tambahkan:
  - `BRAINSTORM_GOOGLE_CLIENT_ID`
  - `BRAINSTORM_GOOGLE_CLIENT_SECRET`

  Installer berikutnya yang dibuat workflow *Rilis Windows* akan membawa client ini.

## Status *Testing* vs *In production*

- Selama app OAuth berstatus **Testing**:
  - Hanya akun yang terdaftar sebagai test user (maksimal 100) yang bisa login.
  - **Login kedaluwarsa setiap 7 hari**, jadi harus menekan *Hubungkan* lagi. App akan memberi tahu kalau login perlu diulang.
- Untuk pemakaian umum, buka **Audience → Publish app**. Karena hanya memakai scope non-sensitif, biasanya tidak perlu verifikasi scope. Google bisa tetap meminta *brand verification* (nama, logo, homepage, kebijakan privasi), yang biasanya selesai dalam beberapa hari kerja.
  - Homepage: halaman repo atau website kamu.
  - Kebijakan privasi: `PRIVACY.md` di repo.

## Yang disinkronkan

Disinkronkan:

- Folder `notes`, `relay`, `analysis`, `compare`, `reports`, `maps`, `chats`, dan `workspaces` di `Documents\Brainstorm AI`.

Tidak disinkronkan:

- Pengaturan.
- Layout jendela.
- Login situs, cookie, dan password.
- API key.

Aturannya:

- **Berubah di satu sisi**: disalin ke sisi lain.
- **Berubah di dua sisi**: versi Drive disimpan sebagai `nama (konflik TANGGAL).ext`, lalu versi lokal diunggah.
- **Dihapus di satu sisi**: dipindah ke trash di sisi lain. Di komputer, trash ada di folder `Documents\Brainstorm AI\trash`. Di Drive, file masuk ke Sampah Drive.

Catatan sinkron terakhir (manifest) disimpan di folder data app (`%APPDATA%\com.gneestudio.brainstorm-ai\drive-sync.json`). Menekan **Putuskan** menghapus token login dan manifest. File yang sudah ada di Drive tidak dihapus.

## Kalau ada masalah

| Pesan | Penyebab |
|---|---|
| *Google Drive API belum diaktifkan* | Langkah 1.2 belum dilakukan di project client yang dipakai. |
| *access_denied* / tidak bisa login | Akun belum ditambahkan sebagai test user (status Testing). |
| *Login Google Drive kedaluwarsa* | Status Testing (7 hari), atau akses dicabut di <https://myaccount.google.com/permissions>. Tekan Hubungkan lagi. |
| Folder di Drive kosong padahal di komputer lain ada | Kedua komputer harus memakai **client OAuth yang sama**. `drive.file` hanya bisa melihat file yang dibuat oleh client/project yang sama. |
