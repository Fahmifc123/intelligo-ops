# Prompt Claude in Chrome: forward email finance@intelligo.id ke Gmail

Salin semua teks di dalam blok di bawah ini ke Claude Desktop (dengan ekstensi Claude in Chrome aktif).

```
Tugas: atur agar semua email yang MASUK ke finance@intelligo.id otomatis
di-forward (diteruskan) ke intelligodotid@gmail.com, sambil tetap menyimpan
salinannya di mailbox finance@intelligo.id. Kerjakan lewat Chrome saya,
langkah demi langkah, dan berhenti untuk bertanya kalau ada yang tidak sesuai.

ATURAN
- Jangan menulis password apa pun di chat. Kalau perlu login, minta saya yang
  mengetik password sendiri di halaman login.
- Jangan menghapus email, akun, atau setting lain.
- Sebelum menekan Save/Simpan, tunjukkan ringkasan setting yang akan disimpan
  dan tunggu saya bilang "oke".

KONTEKS
- Email intelligo.id memakai layanan Mailspace dari DomaiNesia
  (bukan cPanel hosting). Webmail: https://mail.intelligo.id
- Panel pelanggan DomaiNesia: https://my.domainesia.com

LANGKAH
1. Coba cara A dulu (panel admin Mailspace):
   a. Buka https://my.domainesia.com → My Services → layanan Mailspace untuk
      intelligo.id → masuk ke panel/manajemen email-nya.
   b. Cari akun finance@intelligo.id → menu "Forwarding" / "Forwarder" /
      "Penerusan".
   c. Tambahkan forward ke: intelligodotid@gmail.com
   d. Pilih opsi "simpan salinan di mailbox" / "keep a copy" kalau ada.
2. Kalau cara A tidak ada menu forward, pakai cara B (webmail):
   a. Buka https://mail.intelligo.id dan login sebagai finance@intelligo.id
      (minta saya mengetik password).
   b. Buka Settings / Pengaturan → cari "Forwarding", "Filters", "Rules",
      atau "Sieve".
   c. Buat aturan: untuk SEMUA pesan masuk → Redirect/Forward ke
      intelligodotid@gmail.com, dan tetap simpan salinan (jangan pilih
      "hapus setelah diteruskan").
3. Simpan setelah saya bilang "oke".
4. Kalau Gmail mengirim email konfirmasi forwarding ke intelligodotid@gmail.com,
   beri tahu saya — saya yang akan membuka Gmail dan mengklik link
   konfirmasinya (atau bantu saya kalau saya minta).

VERIFIKASI
- Minta saya mengirim satu email tes dari email lain ke finance@intelligo.id,
  lalu cek apakah email itu muncul di inbox intelligodotid@gmail.com
  (cek juga folder Spam/Promotions).

LAPORAN AKHIR
- Cara yang dipakai (A panel Mailspace / B webmail)
- Alamat tujuan forward dan apakah salinan tetap disimpan
- Hasil email tes
```

## Catatan
- Forward ini hanya untuk email **masuk** ke `finance@intelligo.id`, misalnya balasan trainer "Sudah sesuai".
- Email payslip yang **dikirim** aplikasi tidak terpengaruh, karena tetap terkirim dari `finance@intelligo.id`.
- Kalau ingin salinan email keluar juga masuk ke Gmail, minta saja dan saya tambahkan BCC ke `intelligodotid@gmail.com` di kode pengiriman.
