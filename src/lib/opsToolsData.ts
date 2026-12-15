/* eslint-disable @typescript-eslint/no-explicit-any -- balasan route handler internal berupa JSON bebas */
import type { Tool } from "@/lib/mcpServer";
import { panggil, str, rp, type Handler } from "@/lib/opsTools";
import { syncAllKelas, syncKelasFromNavigator } from "@/lib/navigatorSync";
import { GET as getKelas, POST as postKelas } from "@/app/api/kelas/route";
import { GET as getKelasId, PATCH as patchKelas, DELETE as deleteKelas } from "@/app/api/kelas/[id]/route";
import { GET as getSesi, POST as postSesi } from "@/app/api/sesi/route";
import { PATCH as patchSesi, DELETE as deleteSesi } from "@/app/api/sesi/[id]/route";
import { GET as getTrainer, POST as postTrainer } from "@/app/api/trainer/route";
import { PATCH as patchTrainer, DELETE as deleteTrainer } from "@/app/api/trainer/[id]/route";
import { GET as getFee } from "@/app/api/fee/route";
import { GET as getPayslip, POST as postPayslip } from "@/app/api/payslip/route";
import { PATCH as patchPayslip, PUT as putPayslip, DELETE as deletePayslip } from "@/app/api/payslip/[id]/route";
import { GET as getPengiriman } from "@/app/api/payslip/pengiriman/route";
import { POST as postKonfirmasiManual } from "@/app/api/payslip/[id]/konfirmasi-manual/route";

/**
 * Tool MCP lanjutan: kelas, sesi, trainer, rekap fee, sync navigator, dan
 * aksi payslip tambahan. Sama seperti opsTools.ts, semuanya membungkus route
 * handler yang ada (jadi aturan penolakan - mis. hapus trainer yang masih
 * dipakai - tetap berlaku).
 *
 * Aksi yang MENGHAPUS atau sulit dibalikin wajib dua langkah: tanpa
 * `konfirmasi: true` hanya mengembalikan PREVIEW.
 */

const TIPE_KELAS = ["bootcamp", "private", "mbc", "corporate"];
const POLA = ["akhir", "bulanan"];
const STATUS_SESI = ["belum", "selesai", "batal"];

const obj = (props: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties: props,
  ...(required.length && { required }),
});
const S = { type: "string" };
const konfirmasiProp = { type: "boolean", description: "true HANYA setelah user menyetujui preview" };

/** Ambil hanya key yang diizinkan & ada isinya (undefined dibuang). */
const pilih = (a: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));

const sisaFee = (k: any) => (k.totalFeeKelas ?? 0) - (k.feeLunasKelas ?? 0);

const ringkasKelas = (k: any) => {
  const totalSesi = (k.trainers ?? []).reduce((t: number, x: any) => t + x.jumlahSesi, 0);
  const selesai = (k.trainers ?? []).reduce((t: number, x: any) => t + x.sesiSelesai, 0);
  return {
    id: k.id,
    nama: k.nama,
    tipe: k.tipe,
    status: k.status,
    trainerUtama: k.trainerNama,
    trainers: (k.trainers ?? []).map(
      (t: any) => `${t.trainerNama}${t.utama ? " (utama)" : ""}: ${t.sesiSelesai}/${t.jumlahSesi} sesi, fee ${rp(t.totalFee)}`
    ),
    sesiSelesai: selesai,
    totalSesi,
    totalFee: k.totalFeeKelas,
    feeLunas: k.feeLunasKelas,
    sisaFee: sisaFee(k),
    polaPembayaran: k.polaPembayaran,
    tanggalMulai: k.tanggalMulai,
    punyaSheetNavigator: Boolean(k.navigatorSheetId),
    terakhirSync: k.navigatorLastSyncedAt,
  };
};

export const opsToolsData: Tool[] = [
  // ───────────── KELAS ─────────────
  {
    name: "list_kelas",
    description:
      "Daftar kelas dengan progres sesi, trainer, dan fee. Filter opsional: cari (bagian nama, mis. 'batch 18'), tipe (bootcamp|private|mbc|corporate), status (persiapan|aktif|selesai|lunas), trainerId. 'selesai' = semua sesi diajar tapi fee belum lunas.",
    inputSchema: obj({
      cari: S,
      tipe: { type: "string", enum: TIPE_KELAS },
      status: { type: "string", enum: ["persiapan", "aktif", "selesai", "lunas"] },
      trainerId: S,
    }),
    annotations: { readOnlyHint: true, title: "Daftar kelas" },
    async run(a) {
      const list = (await panggil(getKelas as Handler, "/api/kelas")) as any[];
      const cari = typeof a.cari === "string" ? a.cari.toLowerCase() : "";
      return list
        .filter((k) => !cari || String(k.nama).toLowerCase().includes(cari))
        .filter((k) => !a.tipe || k.tipe === a.tipe)
        .filter((k) => !a.status || k.status === a.status)
        .filter((k) => !a.trainerId || k.trainerId === a.trainerId || k.trainers?.some((t: any) => t.trainerId === a.trainerId))
        .map(ringkasKelas);
    },
  },
  {
    name: "detail_kelas",
    description: "Detail satu kelas: aturan fee per trainer, trainer yang mengajar, sheet navigator, dan progres.",
    inputSchema: obj({ id: S }, ["id"]),
    annotations: { readOnlyHint: true, title: "Detail kelas" },
    async run(a) {
      const id = str(a.id, "id");
      return panggil(getKelasId as Handler, `/api/kelas/${id}`, { id });
    },
  },
  {
    name: "buat_kelas",
    description: "Buat kelas baru. tipe: bootcamp|private|mbc|corporate. polaPembayaran: akhir (default) | bulanan. tanggalMulai YYYY-MM-DD. navigatorSheetId boleh URL/ID Google Sheet navigator. Aturan fee diatur lewat ubah_kelas.",
    inputSchema: obj(
      {
        nama: S,
        tipe: { type: "string", enum: TIPE_KELAS },
        trainerId: S,
        tanggalMulai: S,
        polaPembayaran: { type: "string", enum: POLA },
        navigatorSheetId: S,
        navigatorTabName: S,
      },
      ["nama", "tipe", "trainerId"]
    ),
    annotations: { destructiveHint: false, title: "Buat kelas" },
    async run(a) {
      const r = await panggil(postKelas as Handler, "/api/kelas", {
        method: "POST",
        body: pilih(a, ["nama", "tipe", "trainerId", "tanggalMulai", "polaPembayaran", "navigatorSheetId", "navigatorTabName"]),
      });
      return { ok: true, id: r.id, nama: r.nama };
    },
  },
  {
    name: "ubah_kelas",
    description:
      "Ubah kelas (field yang tidak dikirim tidak berubah): nama, tipe, trainerId (trainer utama), tanggalMulai, polaPembayaran, navigatorSheetId, navigatorTabName. Aturan fee lewat `trainers`: daftar {trainerId, skema: 'flat'|'paket', ratePerSesi (flat) | totalPaket+targetSesi (paket)}. Payslip lama tidak ikut berubah.",
    inputSchema: obj(
      {
        id: S,
        nama: S,
        tipe: { type: "string", enum: TIPE_KELAS },
        trainerId: S,
        tanggalMulai: S,
        polaPembayaran: { type: "string", enum: POLA },
        navigatorSheetId: S,
        navigatorTabName: S,
        trainers: {
          type: "array",
          items: obj({
            trainerId: S,
            skema: { type: "string", enum: ["flat", "paket"] },
            ratePerSesi: { type: "number" },
            totalPaket: { type: "number" },
            targetSesi: { type: "number" },
          }),
        },
      },
      ["id"]
    ),
    annotations: { destructiveHint: false, title: "Ubah kelas" },
    async run(a) {
      const id = str(a.id, "id");
      const r = await panggil(patchKelas as Handler, `/api/kelas/${id}`, {
        method: "PATCH",
        id,
        body: pilih(a, ["nama", "tipe", "trainerId", "tanggalMulai", "polaPembayaran", "navigatorSheetId", "navigatorTabName", "trainers"]),
      });
      return { ok: true, id: r.id, nama: r.nama };
    },
  },
  {
    name: "hapus_kelas",
    description:
      "Hapus kelas beserta semua sesinya. WAJIB DUA LANGKAH: panggil tanpa 'konfirmasi' untuk preview, tunjukkan ke user, lalu konfirmasi=true setelah disetujui. Ditolak otomatis kalau ada sesinya yang sudah masuk payslip.",
    inputSchema: obj({ id: S, konfirmasi: konfirmasiProp }, ["id"]),
    annotations: { destructiveHint: true, title: "Hapus kelas" },
    async run(a) {
      const id = str(a.id, "id");
      if (a.konfirmasi !== true) {
        const k = ((await panggil(getKelas as Handler, "/api/kelas")) as any[]).find((x) => x.id === id);
        if (!k) throw new Error("Kelas tidak ditemukan");
        return { PREVIEW: "BELUM DIHAPUS. Minta persetujuan user, lalu panggil lagi dengan konfirmasi=true.", kelas: ringkasKelas(k) };
      }
      await panggil(deleteKelas as Handler, `/api/kelas/${id}`, { method: "DELETE", id });
      return { ok: true, dihapus: id };
    },
  },

  // ───────────── SESI ─────────────
  {
    name: "list_sesi",
    description: "Daftar sesi satu kelas (pertemuan ke, tanggal, materi, status belum|selesai|batal, trainer pengganti kalau ada).",
    inputSchema: obj({ kelasId: S, status: { type: "string", enum: STATUS_SESI } }, ["kelasId"]),
    annotations: { readOnlyHint: true, title: "Daftar sesi" },
    async run(a) {
      const rows = (await panggil(getSesi as Handler, `/api/sesi?kelasId=${encodeURIComponent(str(a.kelasId, "kelasId"))}`)) as any[];
      return rows
        .filter((s) => !a.status || s.status === a.status)
        .sort((x, y) => x.pertemuanKe - y.pertemuanKe)
        .map((s) => ({
          id: s.id,
          pertemuanKe: s.pertemuanKe,
          tanggal: s.tanggal,
          materi: s.materi,
          status: s.status,
          trainerPenggantiId: s.trainerId,
          tanpaFee: s.tanpaFee,
        }));
    },
  },
  {
    name: "tambah_sesi",
    description: "Tambah satu sesi ke kelas. status default 'belum'. trainerId hanya kalau sesi ini diajar trainer selain trainer utama.",
    inputSchema: obj(
      {
        kelasId: S,
        pertemuanKe: { type: "number" },
        tanggal: { type: "string", description: "YYYY-MM-DD" },
        materi: S,
        status: { type: "string", enum: STATUS_SESI },
        linkRecord: S,
        trainerId: S,
        rateOverride: { type: "number", description: "Nominal fee sesi ini (Rp), menimpa aturan fee kelas. Mis. 75000 untuk presentasi 1 blok 2 jam." },
      },
      ["kelasId", "pertemuanKe"]
    ),
    annotations: { destructiveHint: false, title: "Tambah sesi" },
    async run(a) {
      const r = await panggil(postSesi as Handler, "/api/sesi", {
        method: "POST",
        body: pilih(a, ["kelasId", "pertemuanKe", "tanggal", "materi", "status", "linkRecord", "trainerId", "rateOverride"]),
      });
      return { ok: true, id: r.id, pertemuanKe: r.pertemuanKe };
    },
  },
  {
    name: "ubah_sesi",
    description: "Ubah sesi: tandai selesai/batal (status), tanggal, materi, linkRecord, atau trainerId pengganti ('' = kembali ke trainer utama). Sesi yang sudah masuk payslip sebaiknya tidak diubah statusnya.",
    inputSchema: obj(
      { id: S, status: { type: "string", enum: STATUS_SESI }, tanggal: S, materi: S, linkRecord: S, trainerId: S, rateOverride: { type: "number", description: "Nominal fee sesi ini (Rp); kirim null untuk menghapus override." } },
      ["id"]
    ),
    annotations: { destructiveHint: false, title: "Ubah sesi" },
    async run(a) {
      const id = str(a.id, "id");
      const r = await panggil(patchSesi as Handler, `/api/sesi/${id}`, {
        method: "PATCH",
        id,
        body: pilih(a, ["status", "tanggal", "materi", "linkRecord", "trainerId", "rateOverride"]),
      });
      return { ok: true, id: r.id, pertemuanKe: r.pertemuanKe, status: r.status };
    },
  },
  {
    name: "hapus_sesi",
    description: "Hapus satu sesi. WAJIB DUA LANGKAH (preview dulu). Ditolak kalau sesi sudah masuk payslip.",
    inputSchema: obj({ id: S, konfirmasi: konfirmasiProp }, ["id"]),
    annotations: { destructiveHint: true, title: "Hapus sesi" },
    async run(a) {
      const id = str(a.id, "id");
      const dipakai = ((await panggil(getPayslip as Handler, "/api/payslip")) as any[]).find((p) =>
        p.sesi?.some((s: any) => s.sesiId === id)
      );
      if (dipakai) throw new Error(`Sesi ini sudah masuk payslip ${dipakai.trainerNama} ${dipakai.periode}. Lepas dari payslip dulu.`);
      if (a.konfirmasi !== true) return { PREVIEW: "BELUM DIHAPUS. Minta persetujuan user, lalu panggil lagi dengan konfirmasi=true.", sesiId: id };
      await panggil(deleteSesi as Handler, `/api/sesi/${id}`, { method: "DELETE", id });
      return { ok: true, dihapus: id };
    },
  },

  // ───────────── TRAINER ─────────────
  {
    name: "tambah_trainer",
    description: "Tambah trainer atau karyawan. tipe 'trainer' (default) atau 'karyawan' (wajib posisi, mis. Marketing). Data rekening & kontak boleh diisi sekalian.",
    inputSchema: obj(
      {
        nama: S,
        tipe: { type: "string", enum: ["trainer", "karyawan"] },
        posisi: S,
        email: S,
        noWa: S,
        alias: { type: "string", description: "Nama panggilan/variasi tulisan di sheet Navigator, pisahkan koma (mis. 'Ode, Odeh')" },
        bankName: S,
        bankAccountNumber: S,
        bankAccountName: S,
      },
      ["nama"]
    ),
    annotations: { destructiveHint: false, title: "Tambah trainer" },
    async run(a) {
      const r = await panggil(postTrainer as Handler, "/api/trainer", {
        method: "POST",
        body: pilih(a, ["nama", "tipe", "posisi", "email", "noWa", "alias", "bankName", "bankAccountNumber", "bankAccountName"]),
      });
      return { ok: true, id: r.id, nama: r.nama };
    },
  },
  {
    name: "ubah_trainer",
    description: "Ubah data trainer/karyawan (yang tidak dikirim tidak berubah): nama, posisi, email, noWa, alias (nama panggilan/variasi tulisan di sheet Navigator, pisahkan koma), bankName, bankAccountNumber, bankAccountName.",
    inputSchema: obj(
      { id: S, nama: S, posisi: S, email: S, noWa: S, alias: S, bankName: S, bankAccountNumber: S, bankAccountName: S },
      ["id"]
    ),
    annotations: { destructiveHint: false, title: "Ubah trainer" },
    async run(a) {
      const id = str(a.id, "id");
      const r = await panggil(patchTrainer as Handler, `/api/trainer/${id}`, {
        method: "PATCH",
        id,
        body: pilih(a, ["nama", "posisi", "email", "noWa", "alias", "bankName", "bankAccountNumber", "bankAccountName"]),
      });
      return { ok: true, id: r.id, nama: r.nama };
    },
  },
  {
    name: "hapus_trainer",
    description: "Hapus trainer. WAJIB DUA LANGKAH (preview dulu). Ditolak otomatis kalau trainer masih jadi trainer utama kelas, ditugaskan ke sesi, punya aturan fee, atau punya payslip.",
    inputSchema: obj({ id: S, konfirmasi: konfirmasiProp }, ["id"]),
    annotations: { destructiveHint: true, title: "Hapus trainer" },
    async run(a) {
      const id = str(a.id, "id");
      if (a.konfirmasi !== true) {
        const t = ((await panggil(getTrainer as Handler, "/api/trainer?tipe=all")) as any[]).find((x) => x.id === id);
        if (!t) throw new Error("Trainer tidak ditemukan");
        return { PREVIEW: "BELUM DIHAPUS. Minta persetujuan user, lalu panggil lagi dengan konfirmasi=true.", trainer: t.nama, tipe: t.tipe };
      }
      await panggil(deleteTrainer as Handler, `/api/trainer/${id}`, { method: "DELETE", id });
      return { ok: true, dihapus: id };
    },
  },

  // ───────────── FEE & SYNC ─────────────
  {
    name: "rekap_fee",
    description:
      "Rekap fee per trainer dari sesi selesai x rate: total, yang sudah lunas, menunggu transfer (sudah di-payslip), dan belum di-payslip. Filter opsional: periode (YYYY-MM, berdasarkan tanggal sesi), trainerId, kelasId. Hasil menyertakan rincian per kelas.",
    inputSchema: obj({ periode: S, trainerId: S, kelasId: S }),
    annotations: { readOnlyHint: true, title: "Rekap fee" },
    async run(a) {
      const q = new URLSearchParams();
      for (const k of ["periode", "trainerId", "kelasId"]) if (typeof a[k] === "string" && a[k]) q.set(k, a[k] as string);
      const rows = (await panggil(getFee as Handler, `/api/fee${q.size ? `?${q}` : ""}`)) as any[];
      return rows.map((r) => ({
        trainerId: r.trainerId,
        trainer: r.trainerNama,
        sesi: r.jumlahSesi,
        totalFee: r.totalFee,
        lunas: { sesi: r.sesiLunas, fee: r.feeLunas },
        menungguTransfer: { sesi: r.sesiBelumDibayar, fee: r.feeBelumDibayar },
        belumDiPayslip: { sesi: r.sesiBelumDiPayslip, fee: r.feeBelumDiPayslip },
        perKelas: (r.perKelas ?? []).map((k: any) => ({ kelas: k.kelasNama, sesi: k.jumlahSesi, fee: k.totalFee })),
      }));
    },
  },
  {
    name: "sync_navigator",
    description:
      "Sinkronkan sesi dari Google Sheet Navigator. Dengan kelasId = satu kelas. TANPA kelasId = SEMUA kelas yang punya sheet (WAJIB DUA LANGKAH: preview dulu, lalu konfirmasi=true). Menambah/memperbarui sesi dari sheet.",
    inputSchema: obj({ kelasId: S, konfirmasi: konfirmasiProp }),
    annotations: { destructiveHint: false, title: "Sync navigator" },
    async run(a) {
      if (typeof a.kelasId === "string" && a.kelasId) return syncKelasFromNavigator(a.kelasId);
      const list = ((await panggil(getKelas as Handler, "/api/kelas")) as any[]).filter((k) => k.navigatorSheetId);
      if (a.konfirmasi !== true) {
        return {
          PREVIEW: "BELUM DISYNC. Minta persetujuan user, lalu panggil lagi dengan konfirmasi=true.",
          jumlahKelas: list.length,
          kelas: list.map((k) => k.nama),
        };
      }
      const hasil = await syncAllKelas();
      return hasil.map((r) => ({ kelas: r.kelasNama, dibaca: r.rowsRead, baru: r.inserted, diupdate: r.updated, error: r.errors }));
    },
  },

  // ───────────── PAYSLIP LANJUTAN ─────────────
  {
    name: "riwayat_pengiriman",
    description: "Riwayat pengiriman payslip (email/WA): penerima, periode, status sukses/gagal, metode, waktu. Opsional trainerId.",
    inputSchema: obj({ trainerId: S }),
    annotations: { readOnlyHint: true, title: "Riwayat pengiriman" },
    async run(a) {
      const q = typeof a.trainerId === "string" && a.trainerId ? `?trainerId=${encodeURIComponent(a.trainerId)}` : "";
      const rows = (await panggil(getPengiriman as Handler, `/api/payslip/pengiriman${q}`)) as any[];
      return rows.slice(0, 50).map((r) => ({
        id: r.id,
        penerima: r.trainerNama,
        periode: r.periode,
        status: r.status,
        metode: r.metode,
        dibuat: r.createdAt,
        selesai: r.completedAt,
        error: r.error,
      }));
    },
  },
  {
    name: "buat_payslip_karyawan",
    description: "Buat payslip DRAFT untuk karyawan non-trainer dengan nominal manual (mis. marketing/admin). trainerId = id baris karyawan dari list_trainer.",
    inputSchema: obj(
      { trainerId: S, periode: { type: "string", description: "YYYY-MM" }, nominal: { type: "number" }, deskripsiTambahan: S },
      ["trainerId", "periode", "nominal"]
    ),
    annotations: { destructiveHint: false, title: "Buat payslip karyawan" },
    async run(a) {
      const r = await panggil(postPayslip as Handler, "/api/payslip", {
        method: "POST",
        body: { tipe: "karyawan", ...pilih(a, ["trainerId", "periode", "nominal", "deskripsiTambahan"]) },
      });
      return { ok: true, id: r.id, status: "draft" };
    },
  },
  {
    name: "edit_payslip_draft",
    description: "Edit payslip yang masih DRAFT: periode, deskripsiTambahan, sesiIds (mengganti seluruh set sesi, payslip trainer), atau nominal (payslip karyawan). Payslip yang sudah final harus dikembalikan ke draft dulu.",
    inputSchema: obj(
      { id: S, periode: S, deskripsiTambahan: S, sesiIds: { type: "array", items: S }, nominal: { type: "number" } },
      ["id"]
    ),
    annotations: { destructiveHint: false, title: "Edit payslip draft" },
    async run(a) {
      const id = str(a.id, "id");
      const r = await panggil(putPayslip as Handler, `/api/payslip/${id}`, {
        method: "PUT",
        id,
        body: pilih(a, ["periode", "deskripsiTambahan", "sesiIds", "nominal"]),
      });
      return { ok: true, id: r.id, periode: r.periode };
    },
  },
  {
    name: "mundurkan_status_payslip",
    description: "Kembalikan status payslip satu langkah: 'belum_dibayar' -> 'draft' (batal finalisasi, supaya bisa diedit) atau 'terkirim' -> 'belum_dibayar' (batal kirim). Payslip 'lunas' tidak bisa dimundurkan.",
    inputSchema: obj({ id: S, ke: { type: "string", enum: ["draft", "belum_dibayar"] } }, ["id", "ke"]),
    annotations: { destructiveHint: false, title: "Mundurkan status payslip" },
    async run(a) {
      const id = str(a.id, "id");
      const r = await panggil(patchPayslip as Handler, `/api/payslip/${id}`, { method: "PATCH", id, body: { status: str(a.ke, "ke") } });
      return { ok: true, id: r.id, status: r.status };
    },
  },
  {
    name: "hapus_payslip_draft",
    description: "Hapus payslip DRAFT (sesinya dilepas dan bisa dimasukkan ke payslip lain). WAJIB DUA LANGKAH (preview dulu). Hanya draft yang bisa dihapus.",
    inputSchema: obj({ id: S, konfirmasi: konfirmasiProp }, ["id"]),
    annotations: { destructiveHint: true, title: "Hapus payslip draft" },
    async run(a) {
      const id = str(a.id, "id");
      const p = ((await panggil(getPayslip as Handler, "/api/payslip")) as any[]).find((x) => x.id === id);
      if (!p) throw new Error("Payslip tidak ditemukan");
      if (a.konfirmasi !== true) {
        return {
          PREVIEW: "BELUM DIHAPUS. Minta persetujuan user, lalu panggil lagi dengan konfirmasi=true.",
          payslip: `${p.trainerNama} - ${p.periode}`,
          status: p.status,
          nominal: rp(p.totalFee),
        };
      }
      await panggil(deletePayslip as Handler, `/api/payslip/${id}`, { method: "DELETE", id });
      return { ok: true, dihapus: id };
    },
  },
  {
    name: "konfirmasi_manual_payslip",
    description:
      "Catat bahwa payslip berstatus 'belum_dibayar' SUDAH DIKIRIM ke trainer secara manual di luar sistem (tanpa mengirim email/WA dari aplikasi). dibayar=true sekalian menandai LUNAS. WAJIB DUA LANGKAH (preview dulu).",
    inputSchema: obj({ id: S, dibayar: { type: "boolean" }, konfirmasi: konfirmasiProp }, ["id"]),
    annotations: { destructiveHint: true, title: "Konfirmasi manual payslip" },
    async run(a) {
      const id = str(a.id, "id");
      const p = ((await panggil(getPayslip as Handler, "/api/payslip")) as any[]).find((x) => x.id === id);
      if (!p) throw new Error("Payslip tidak ditemukan");
      if (a.konfirmasi !== true) {
        return {
          PREVIEW: "BELUM DICATAT. Minta persetujuan user, lalu panggil lagi dengan konfirmasi=true.",
          payslip: `${p.trainerNama} - ${p.periode}`,
          statusSekarang: p.status,
          akanMenjadi: a.dibayar === true ? "lunas (dikirim + dibayar)" : "terkirim (menunggu transfer)",
          nominal: rp(p.totalFee),
        };
      }
      const r = await panggil(postKonfirmasiManual as Handler, `/api/payslip/${id}/konfirmasi-manual`, {
        method: "POST",
        id,
        body: { dibayar: a.dibayar === true },
      });
      return { ok: true, id: r.id, status: r.status };
    },
  },
];

