# Sistem Informasi & Pemetaan Tambal Ban

WebGIS serverless: **GitHub Pages** (frontend) + **Google Apps Script** (API) + **Google Sheets** (database) + **Google Drive** (foto).

```
tambal-ban/
├── index.html          Peta publik
├── admin.html          Login & manajemen data
├── css/style.css
├── js/
│   ├── config.js       ← EDIT: API_URL + titik tengah peta (juga berisi fungsi bantu bersama)
│   ├── public.js
│   └── admin.js
├── assets/icons/       Marker SVG (biasa/tubeless/keduanya/user) + placeholder foto
└── backend/Code.gs     Tempel ke editor Google Apps Script
```

## Langkah 1 — Siapkan Google Sheet & Apps Script

1. Buka <https://sheets.google.com> → buat spreadsheet baru, mis. **"DB Tambal Ban"**.
2. Menu **Extensions → Apps Script**. Hapus isi `Code.gs` bawaan, lalu tempel seluruh isi `backend/Code.gs`.
3. Ubah `CFG.SALT` menjadi teks acak panjang milik Anda (jangan dibagikan).
4. Pilih fungsi **`setup`** di dropdown atas → **Run**. Setujui izin akses (Sheets + Drive). Ini membuat sheet `Data_Tambal_Ban`, `Admin_Users`, dan folder Drive `Foto_Tambal_Ban`.
5. Di fungsi **`buatAdminPertama`**, ubah `USERNAME`, `PASSWORD` (min. 8 karakter), `NAMA` → **Run**. Setelah berhasil, **hapus password dari kode** lalu Save.
   Menambah admin lain: ubah konstanta lalu jalankan lagi dengan username baru.

## Langkah 2 — Deploy sebagai Web App

1. **Deploy → New deployment → ikon gerigi → Web app**.
2. *Execute as*: **Me** · *Who has access*: **Anyone**.
3. **Deploy** → salin **Web app URL** (berakhiran `/exec`).
4. Tes di browser: `URL/exec?action=ping` harus menampilkan `{"status":"ok","message":"pong",...}`.

> Setiap kali `Code.gs` diubah: **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy**. URL tetap sama.

## Langkah 3 — Hubungkan ke frontend

Buka `js/config.js`, isi:

```js
API_URL: 'https://script.google.com/macros/s/XXXXXXXX/exec',
MAP_CENTER: [-7.8014, 110.3647],   // sesuaikan wilayah Anda
```

Tanpa `API_URL`, `index.html` berjalan dalam **mode demo** (4 titik contoh).

## Langkah 4 — Publikasikan di GitHub Pages

1. Buat repository baru di GitHub, unggah seluruh isi folder ini (`index.html` di root).
2. **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**.
3. Situs aktif di `https://USERNAME.github.io/NAMA-REPO/` (admin di `/admin.html`).

Untuk pengujian lokal jalankan server statis (mis. `python -m http.server 8000`), jangan buka file lewat `file://`.

## Catatan teknis

- **CORS**: GET dan POST dikirim sebagai *simple request* (POST memakai `Content-Type: text/plain;charset=utf-8`) dan `fetch` memakai `redirect: 'follow'`, sehingga tidak ada preflight. Apps Script tidak bisa mengatur header kustom; untuk Web App "Anyone", Google otomatis menambahkan `Access-Control-Allow-Origin: *`.
- **Autentikasi**: password disimpan sebagai SHA-256 + salt. Login menghasilkan token acak yang disimpan di `CacheService` (6 jam, diperpanjang saat dipakai) dan di `sessionStorage` browser. Semua aksi tulis (`create/update/delete`) divalidasi token di server. Login dikunci 5 menit setelah 5 kali gagal.
- **Foto**: diperkecil di browser (maks. 1280 px, JPEG) → dikirim base64 → disimpan di Drive dengan akses *Anyone with the link can view*. URL disimpan sebagai `https://drive.google.com/thumbnail?id=…`. Foto lama otomatis dibuang ke trash saat diganti/dihapus. Jika akun Google Workspace Anda melarang berbagi publik, foto tidak akan tampil — minta admin domain mengizinkan.
- **Keamanan tampilan**: semua data dari Sheet di-escape sebelum masuk HTML (anti-XSS); hanya URL `https://` yang dipakai untuk foto.
- **Batas**: Apps Script punya kuota harian; untuk ratusan pengunjung/hari data sudah di-cache 2 menit di server. Cache list dibatasi ±80 KB, di atas itu pembacaan langsung dari Sheet.
- **Opsional hardening**: tambahkan atribut `integrity` (SRI) pada tag CDN, dan batasi referer/origin bila diperlukan.

## Troubleshooting

| Gejala | Penyebab / solusi |
|---|---|
| "Respon server tidak valid" | Deployment belum *Anyone*, URL bukan `/exec`, atau belum deploy versi baru setelah edit kode |
| "Tidak dapat terhubung ke server" | `API_URL` salah / offline / diblokir ekstensi |
| Login selalu gagal | `SALT` diubah setelah admin dibuat → jalankan ulang `buatAdminPertama()` |
| Foto tidak tampil | Folder/akses Drive dibatasi organisasi; cek file di Drive bisa dibuka lewat link |
| "Terdekat dari Saya" tidak jalan | Wajib HTTPS (GitHub Pages OK) dan izin lokasi browser aktif |
| Data baru belum muncul di publik | Cache publik di-reset otomatis saat tulis; coba refresh keras (Ctrl+F5) |
