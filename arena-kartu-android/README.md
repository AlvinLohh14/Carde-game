# Arena Kartu - versi Android

Game kartu (`www/index.html`) yang dibungkus jadi aplikasi Android dengan Capacitor.
Mode **Beda HP** jalan tanpa internet: satu HP menyalakan hotspot dan jadi host, HP satunya tersambung ke hotspot itu lewat WiFi.

## Cara mendapatkan APK (tanpa Android Studio)

1. Buat repositori baru di GitHub (boleh private).
2. Unggah **seluruh isi folder ini** ke repositori itu.
   - Pastikan folder `.github/workflows/` ikut terunggah. Kalau tidak muncul (folder berawalan titik sering tersembunyi), pakai **Add file > Create new file**, ketik nama `.github/workflows/build-apk.yml`, lalu tempel isi file dengan nama sama dari paket ini.
   - Atau pakai git: `git init && git add . && git commit -m "arena kartu" && git branch -M main && git remote add origin <URL-repo> && git push -u origin main`
3. Buka tab **Actions**. Workflow **Build APK** jalan otomatis (bisa juga lewat **Run workflow**). Build pertama sekitar 5-10 menit.
4. Setelah centang hijau, buka run-nya, unduh artifact **arena-kartu-apk** (berisi `app-debug.apk`), ekstrak zip-nya.
5. Kirim APK ke kedua HP, buka, dan izinkan "pasang dari sumber tidak dikenal". **Kedua HP harus memasang APK yang sama.**

Kalau build gagal, buka langkah yang merah di Actions, salin pesan errornya, dan kirim ke saya.

## Cara main beda HP

**HP host**
1. Buka game, pilih **Beda HP lewat WiFi / hotspot**, isi nama, tekan **Buat room (jadi host)**.
2. Nyalakan **hotspot** di HP ini. Alamat IP host akan muncul sendiri di layar (biasanya `192.168.43.1`), bersama kode room 4 huruf.

**HP tamu**
1. Sambungkan WiFi ke hotspot milik host.
2. Buka game, pilih **Beda HP lewat WiFi / hotspot**. Kolom IP biasanya terisi otomatis. Kalau tidak, ketik IP yang tampil di HP host.
3. Isi kode room, tekan **Gabung**.

## Kalau tamu tidak bisa tersambung
- Pastikan WiFi tamu benar-benar ke hotspot host, dan IP-nya sama dengan yang tampil di HP host (coba alamat alternatif kalau ada).
- Matikan VPN di kedua HP.
- Kalau hotspot punya opsi "isolasi klien" atau "batasi perangkat", matikan.
- Biarkan layar host tetap menyala dan aplikasi tetap terbuka (layar otomatis tidak mati selama game terbuka). Kalau host menutup aplikasi, room ikut hilang.

## Catatan teknis
- `www/index.html` adalah game (dasarnya file `arena-kartu.html` asli, dengan layar "Beda HP", viewport, dan font lokal).
- `www/lan.js` menggantikan database claude.ai dengan koneksi WebSocket ke server di HP host.
- `native/java/` berisi server dokumen WebSocket (Java-WebSocket) dan plugin Capacitor-nya. `scripts/prepare-android.js` memasangnya ke proyek Android saat build.
- Isi tangan lawan ikut dikirim lewat jaringan (tidak ditampilkan), jadi cocok untuk main santai, bukan turnamen.
- APK yang dihasilkan adalah **debug APK** (cukup untuk dipasang langsung). Untuk Play Store diperlukan build release yang ditandatangani.
- Tes otomatis alur dua pemain (di browser, dengan server tiruan): `npm i && npx playwright install chromium && npm run test:e2e`.
