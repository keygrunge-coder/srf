SRF SCANKIRIM — revisi frontend mengikuti RPD

Isi:
- index.html: tampilan scanner khusus KELUAR.
- logic.js: kamera, input manual/massal, cache lokal, antrean offline, sinkronisasi.
- manifest.json: metadata PWA.
- sw.js: cache file inti untuk akses offline.

Pemasangan:
1. Upload seluruh isi folder ini ke satu folder hosting HTTPS (misalnya GitHub Pages).
2. Buka URL index.html melalui HTTPS.
3. Buka ATUR, masukkan URL Apps Script Web App /exec yang aktif.
4. Klik TES KONEKSI, pastikan daftar paket Dicetak terbaca.
5. Izinkan kamera, lalu tes satu resi yang memang ada di PAKET dengan status Dicetak.

Catatan integrasi:
- Frontend memanggil aksi `ambil_scanner` dan `scan`.
- Payload scan: {items:[{resi,jenis:"KELUAR",waktu,perangkat}]}.
- Antrean hanya dihapus untuk hasil per-resi yang dikenali sebagai ok/success/berhasil/keluar/duplikat.
- Jika backend tidak mengembalikan array `hasil` berisi hasil per resi, antrean sengaja dipertahankan.
- SCANRETUR tidak ada di frontend ini dan tetap menjadi modul terpisah.
- Tes koneksi dan sinkronisasi langsung di akun Apps Script/Sheet tetap perlu dilakukan.
- Kamera browser memerlukan HTTPS atau localhost. Scan offline dapat mengantre, tetapi pengiriman ke server memerlukan internet.
