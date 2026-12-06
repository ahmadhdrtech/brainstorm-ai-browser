# Kebijakan privasi

Berlaku untuk aplikasi desktop Brainstorm AI.

## Ringkasnya

Brainstorm AI **tidak mengumpulkan atau menjual data apa pun**. Tidak ada server Brainstorm AI, tidak ada akun Brainstorm AI, tidak ada analitik, dan tidak ada pelacakan.

App baru mengirim data ke luar komputermu saat kamu memakai fitur yang membutuhkannya, yaitu Chat API, Sinkron Google Drive, dan pemeriksaan pembaruan. Datanya dikirim langsung dari komputermu ke layanan itu, tanpa lewat server Brainstorm AI.

## Data yang disimpan di komputermu

| Data | Lokasi | Keterangan |
|---|---|---|
| Catatan, sesi Diskusi & Audit, Analisis, Perbandingan, laporan, peta pikiran, percakapan Chat API, workspace, pengaturan | `Documents\Brainstorm AI\` | File biasa yang bisa kamu buka, salin, atau hapus sendiri |
| Login, cookie, cache, password tersimpan, izin situs | `%LOCALAPPDATA%\com.gneestudio.brainstorm-ai\` | Dikelola oleh Microsoft Edge WebView2. Password dienkripsi oleh Windows |
| API key Chat API, token login Google Drive, email akun Drive | Windows Credential Manager (target `Brainstorm AI`) | Dienkripsi oleh Windows. Tidak bisa dibaca kembali oleh tampilan app dan tidak ikut ekspor pengaturan |
| Catatan sinkron terakhir (daftar file & checksum) | `%APPDATA%\com.gneestudio.brainstorm-ai\drive-sync.json` | Hanya dipakai untuk mengetahui file mana yang berubah |

Semua data ini hanya ada di komputermu. Data baru ikut ke layanan lain kalau **kamu sendiri** yang memindahkannya, misalnya dengan menyinkronkan folder `Documents\Brainstorm AI` ke Google Drive, atau dengan mengekspor pengaturan.

## Fitur yang mengirim data ke layanan lain

| Fitur | Data yang dikirim | Ke mana | Kapan |
|---|---|---|---|
| **Chat API** | Isi percakapan (pertanyaanmu, riwayat percakapan itu, dan instruksi sistem) beserta API key | Penyedia yang kamu pilih: Google (Gemini API), DeepSeek, OpenRouter, atau server custom yang kamu isi sendiri | Saat kamu menekan Kirim |
| **Sinkron Google Drive** | File di folder data (lihat daftar di [docs/google-drive.md](docs/google-drive.md)) | Google Drive milikmu, folder *Brainstorm AI* | Saat kamu menekan Sinkron, atau otomatis kalau opsi itu aktif |
| **Pembaruan otomatis** | Permintaan file `latest.json` (alamat IP-mu terlihat oleh GitHub, seperti saat membuka situs biasa) | GitHub | Saat app dibuka (maksimal dua kali sehari), atau saat kamu menekan Cek pembaruan |

Data yang dikirim lewat fitur-fitur ini diproses sesuai kebijakan privasi masing-masing layanan. Contohnya: data di paket gratis Gemini API dapat dipakai Google untuk meningkatkan produknya, sesuai ketentuan Google. Baca ketentuan penyedia sebelum mengirim data yang sensitif.

Untuk Google Drive, app hanya meminta izin `drive.file`, jadi hanya bisa melihat file yang dibuatnya sendiri. Izin ini bisa dicabut kapan saja lewat **Pengaturan → Sinkron Drive → Putuskan** atau di <https://myaccount.google.com/permissions>.

## Situs pihak ketiga

Panel di Brainstorm AI menampilkan situs pihak ketiga (misalnya Claude, ChatGPT, Gemini, DeepSeek, Grok, Qwen, Perplexity). Saat kamu memakai situs itu, data yang kamu ketik dan kirim diproses oleh penyedia situs tersebut sesuai **kebijakan privasi dan syarat layanan mereka**, sama seperti saat kamu membukanya di browser biasa. Brainstorm AI tidak membaca isi percakapanmu di situs-situs itu.

Microsoft Edge WebView2, mesin browser yang dipakai Brainstorm AI, adalah komponen Windows milik Microsoft dan tunduk pada ketentuan Microsoft.

## Clipboard

Fitur seperti "Kirim ke panel" hanya **menulis** teks ke clipboard saat kamu menekan tombolnya. Brainstorm AI tidak membaca isi clipboard di latar belakang.

## Menghapus data

- Hapus folder `Documents\Brainstorm AI\` untuk menghapus catatan dan pengaturan.
- Pakai **Pengaturan → Password & sesi → Hapus semua data profil** untuk menghapus login, cookie, dan password suatu profil, atau hapus folder `%LOCALAPPDATA%\com.gneestudio.brainstorm-ai\` setelah app ditutup.
- Hapus API key di **Pengaturan → Chat API**, dan putuskan Google Drive di **Pengaturan → Sinkron Drive**. Keduanya juga bisa dihapus lewat *Credential Manager* Windows (entri `Brainstorm AI`).
- Uninstall Brainstorm AI dari Settings Windows.

## Perubahan

Kalau kebijakan ini berubah, perubahannya dicatat di repositori ini dan di [CHANGELOG.md](CHANGELOG.md).
