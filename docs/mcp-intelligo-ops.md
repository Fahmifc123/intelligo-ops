# MCP Intelligo Ops

Endpoint MCP di aplikasi (`/api/mcp`) supaya Claude bisa mengelola payslip lewat chat.

## Cara kerja MCP (singkat)
MCP = JSON-RPC 2.0 lewat HTTP. Klien (Claude) POST satu pesan JSON, server balas JSON.
Pesan yang kita tangani: `initialize`, `notifications/initialized`, `tools/list`, `tools/call`, `ping`.

- `src/lib/mcpServer.ts` - inti protokol (generik, ~100 baris).
- `src/lib/opsTools.ts` - daftar tool; tiap tool = nama + deskripsi + JSON Schema argumen + fungsi `run`.
- `src/app/api/mcp/route.ts` - pintu HTTP + pengecekan token.

Tool cuma membungkus route handler yang sudah ada, jadi aturan bisnis tetap satu tempat.

## Tool (30)
Semua tool membungkus route handler yang ada, jadi aturan penolakan aplikasi tetap berlaku
(mis. trainer yang masih dipakai tidak bisa dihapus). Tool bertanda ⚠ wajib **dua langkah**:
tanpa `konfirmasi: true` hanya PREVIEW.

| Area | Tool |
|---|---|
| Payslip (baca) | `ringkasan_payslip`, `list_payslip`, `detail_payslip` (rekening + berita transfer), `riwayat_pengiriman` |
| Payslip (ubah) | `sesi_siap_payslip`, `buat_payslip_draft`, `buat_payslip_karyawan`, `edit_payslip_draft`, `finalisasi_payslip`, `mundurkan_status_payslip`, ⚠`hapus_payslip_draft`, ⚠`kirim_payslip`, ⚠`tandai_lunas`, ⚠`konfirmasi_manual_payslip` |
| Kelas | `list_kelas`, `detail_kelas`, `buat_kelas`, `ubah_kelas` (termasuk aturan fee), ⚠`hapus_kelas` |
| Sesi | `list_sesi`, `tambah_sesi`, `ubah_sesi`, ⚠`hapus_sesi` |
| Trainer | `list_trainer`, `tambah_trainer`, `ubah_trainer`, `isi_no_wa_trainer`, ⚠`hapus_trainer` |
| Fee & sync | `rekap_fee`, ⚠`sync_navigator` (semua kelas; satu kelas langsung) |

## Keamanan
- Endpoint dilewatkan dari login cookie di `proxy.ts`, jadi **satu-satunya gerbang** adalah (`X-Auth-Token: <token>` juga diterima, untuk form connector yang tidak punya `Authorization`)
  header `Authorization: Bearer <OPS_MCP_TOKEN>` (fail-closed, token minimal 32 karakter,
  dibandingkan konstan-waktu).
- Token = akses penuh ke data payslip (termasuk rekening). Simpan hanya di env Vercel
  (Sensitive) dan di form connector claude.ai. Jangan ditempel di chat/commit.
- Ganti/cabut: ubah `OPS_MCP_TOKEN` di Vercel, redeploy, perbarui header di connector.

## Pasang
1. Buat token acak sendiri, mis. `openssl rand -hex 32` (atau generator di password manager).
2. Vercel -> intelligo-ops -> Settings -> Environment Variables:
   `OPS_MCP_TOKEN` = token, **Sensitive**, Production. Redeploy.
3. claude.ai -> Customize -> Connectors -> Add custom connector:
   - URL: `https://ops.intelligo.id/api/mcp`
   - Authentication: **No sign-in**
   - Request header: `Authorization` = `Bearer <token>`
   - Transport: Streamable HTTP
4. Mulai chat/sesi baru, lalu coba: "ringkasan payslip".

## Uji manual
```
curl -X POST https://ops.intelligo.id/api/mcp \
  -H "Authorization: Bearer $OPS_MCP_TOKEN" -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```
