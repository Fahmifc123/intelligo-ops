import { db } from "@/db";
import { payslip, payslipItem, sesi, kelas, trainer } from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { BULAN_LABEL } from "@/lib/ui";

/** Rapikan input deskripsi tambahan payslip - string kosong jadi null. */
export function teksTambahan(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim().slice(0, 500);
  return t || null;
}

export type ExportPayload = {
  periode: string;
  jadwal_pembayaran: string;
  nama: string | null;
  email: string;
  bank: string | null;
  nomor_rekening: string | null;
  nama_pemilik_rekening: string | null;
  items_json: string;
};

export type ExportResult =
  | { ok: true; data: ExportPayload; trainerId: string }
  | { ok: false; status: number; error: string };

export async function buildExportPayload(ids: string[]): Promise<ExportResult> {
  if (ids.length === 0) return { ok: false, status: 400, error: "ids wajib diisi" };

  const rows = await db
    .select({
      id: payslip.id,
      tipe: payslip.tipe,
      trainerId: payslip.trainerId,
      nominal: payslip.nominal,
      periode: payslip.periode,
      status: payslip.status,
      jadwalPembayaran: payslip.jadwalPembayaran,
      deskripsiTambahan: payslip.deskripsiTambahan,
      trainerNama: trainer.nama,
      posisi: trainer.posisi,
      trainerEmail: trainer.email,
      bankName: trainer.bankName,
      bankAccountNumber: trainer.bankAccountNumber,
      bankAccountName: trainer.bankAccountName,
    })
    .from(payslip)
    .leftJoin(trainer, eq(payslip.trainerId, trainer.id))
    .where(inArray(payslip.id, ids));

  if (rows.length !== ids.length) {
    return { ok: false, status: 404, error: "Ada payslip yang gak ditemukan" };
  }

  const trainerIds = new Set(rows.map((r) => r.trainerId));
  if (trainerIds.size > 1) {
    return { ok: false, status: 400, error: "Semua payslip yang digabung harus punya trainer/karyawan yang sama" };
  }

  const draftRows = rows.filter((r) => r.status === "draft");
  if (draftRows.length > 0) {
    return { ok: false, status: 409, error: `${draftRows.length} payslip yang dipilih masih draft. Finalisasi dulu (tandai "Belum Dibayar") sebelum export.` };
  }

  const p0 = rows[0];
  const periodeGabungan = joinPeriode(rows.map((r) => r.periode));

  // Karyawan non-trainer gak wajib punya email (kolomnya sama kayak
  // trainer, cuma jarang keisi buat karyawan) - kolom "nama" tetap wajib
  // di sheet n8n, sisanya sama.
  if (p0.tipe === "karyawan") {
    const kurang: string[] = [];
    if (!p0.bankName) kurang.push("nama bank");
    if (!p0.bankAccountNumber) kurang.push("nomor rekening");
    if (!p0.bankAccountName) kurang.push("nama pemilik rekening");
    const tanpaJadwal = rows.filter((r) => !r.jadwalPembayaran);
    if (tanpaJadwal.length > 0) kurang.push("jadwal pembayaran");
    if (kurang.length > 0) {
      return { ok: false, status: 400, error: `Data belum lengkap buat export: ${kurang.join(", ")}. Lengkapi dulu di halaman Trainer${
            tanpaJadwal.length ? " atau isi jadwal pembayaran di payslip ini" : ""
          }.` };
    }

    const itemsJson = rows.map((r) => ({
      program: r.posisi ?? "Honor mengajar",
      detail: gabungDeskripsi(periodeLabel(r.periode), r.deskripsiTambahan),
      jumlah_sesi: 1,
      fee_per_sesi: Math.round(r.nominal ?? 0),
    }));

    return {
    ok: true,
    trainerId: p0.trainerId,
    data: {
      periode: periodeGabungan,
      jadwal_pembayaran: formatTanggalIndo(latestJadwal(rows)),
      nama: p0.trainerNama,
      email: p0.trainerEmail ?? "",
      bank: p0.bankName,
      nomor_rekening: p0.bankAccountNumber,
      nama_pemilik_rekening: p0.bankAccountName,
      items_json: JSON.stringify(itemsJson),
    },
  };
  }

  // Field yang wajib ada di sheet n8n tapi belum tentu keisi di sistem -
  // dilaporin eksplisit biar admin tau apa yang harus dibenerin dulu,
  // bukan export jalan dengan kolom kosong yang bikin PDF-nya cacat.
  const kurang: string[] = [];
  if (!p0.trainerEmail) kurang.push("email trainer");
  if (!p0.bankName) kurang.push("nama bank");
  if (!p0.bankAccountNumber) kurang.push("nomor rekening");
  if (!p0.bankAccountName) kurang.push("nama pemilik rekening");
  const tanpaJadwal = rows.filter((r) => !r.jadwalPembayaran);
  if (tanpaJadwal.length > 0) kurang.push("jadwal pembayaran");
  if (kurang.length > 0) {
    return { ok: false, status: 400, error: `Data belum lengkap buat export: ${kurang.join(", ")}. Lengkapi dulu di halaman Trainer${
          tanpaJadwal.length ? " atau isi jadwal pembayaran di payslip ini" : ""
        }.` };
  }

  const items = await db
    .select({
      ratePerSesi: payslipItem.ratePerSesi,
      kelasId: kelas.id,
      kelasNama: kelas.nama,
      kelasTipe: kelas.tipe,
      pertemuanKe: sesi.pertemuanKe,
      tanggal: sesi.tanggal,
    })
    .from(payslipItem)
    .innerJoin(sesi, eq(payslipItem.sesiId, sesi.id))
    .innerJoin(kelas, eq(sesi.kelasId, kelas.id))
    .where(inArray(payslipItem.payslipId, ids));

  if (items.length === 0) {
    return { ok: false, status: 400, error: "Payslip yang dipilih gak punya sesi." };
  }

  // Kelompokin per kelas -> 1 baris items_json per kelas, digabung lintas
  // semua payslip yang dipilih.
  const perKelas = new Map<
    string,
    {
      program: string;
      tipe: string;
      jumlahSesi: number;
      totalFee: number;
      pertemuan: number[];
      tanggal: string[];
    }
  >();
  for (const it of items) {
    const row = perKelas.get(it.kelasId) ?? {
      program: it.kelasNama,
      tipe: it.kelasTipe,
      jumlahSesi: 0,
      totalFee: 0,
      pertemuan: [],
      tanggal: [],
    };
    row.jumlahSesi += 1;
    row.totalFee += it.ratePerSesi;
    row.pertemuan.push(it.pertemuanKe);
    if (it.tanggal) row.tanggal.push(it.tanggal.slice(0, 10));
    perKelas.set(it.kelasId, row);
  }

  // Deskripsi tambahan dari payslip (kalau digabung beberapa payslip, semua
  // teks unik-nya disambung) - ditempel setelah deskripsi otomatis.
  const tambahanGabungan =
    Array.from(new Set(rows.map((r) => r.deskripsiTambahan).filter(Boolean))).join(". ") || null;

  const itemsJson = Array.from(perKelas.values()).map((row) => ({
    program: row.program,
    // "detail" dirangkai otomatis (rule-based) dari data sesi beneran, mis.
    // "Mengajar 10 sesi kelas private (pertemuan 1–10), 3–28 November 2026".
    detail: gabungDeskripsi(deskripsiKegiatan(row, periodeGabungan), tambahanGabungan),
    jumlah_sesi: row.jumlahSesi,
    fee_per_sesi: Math.round(row.totalFee / row.jumlahSesi),
  }));

  return {
    ok: true,
    trainerId: p0.trainerId,
    data: {
    periode: periodeGabungan,
    jadwal_pembayaran: formatTanggalIndo(latestJadwal(rows)),
    nama: p0.trainerNama,
    email: p0.trainerEmail ?? "",
    bank: p0.bankName,
    nomor_rekening: p0.bankAccountNumber,
    nama_pemilik_rekening: p0.bankAccountName,
    // String JSON satu baris - workflow n8n yang ada (node "Parse
    // items_json") tinggal JSON.parse() ini.
    items_json: JSON.stringify(itemsJson),
    },
  };
}

const KATA_TIPE: Record<string, string> = {
  private: "kelas private",
  bootcamp: "bootcamp",
  mbc: "kelas MBC",
  corporate: "training corporate",
};

/** [1,2,3,5,7,8] -> "1–3, 5, 7–8" */
function rangkumAngka(nums: number[]): string {
  const u = Array.from(new Set(nums)).sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < u.length; i++) {
    let j = i;
    while (j + 1 < u.length && u[j + 1] === u[j] + 1) j++;
    parts.push(j > i ? `${u[i]}–${u[j]}` : `${u[i]}`);
    i = j;
  }
  return parts.join(", ");
}

/** Rentang tanggal ringkas: "3–28 November 2026" / "28 Oktober – 5 November 2026" / "12 November 2026". */
function rentangTanggal(tgl: string[]): string | null {
  const t = tgl.filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort();
  if (t.length === 0) return null;
  const [y1, m1, d1] = t[0].split("-");
  const [y2, m2, d2] = t[t.length - 1].split("-");
  const bln = (m: string) => BULAN_LABEL[m] ?? m;
  const h = (d: string) => String(Number(d));
  if (t[0] === t[t.length - 1]) return `${h(d1)} ${bln(m1)} ${y1}`;
  if (y1 === y2 && m1 === m2) return `${h(d1)}–${h(d2)} ${bln(m1)} ${y1}`;
  if (y1 === y2) return `${h(d1)} ${bln(m1)} – ${h(d2)} ${bln(m2)} ${y1}`;
  return `${h(d1)} ${bln(m1)} ${y1} – ${h(d2)} ${bln(m2)} ${y2}`;
}

/** "Deskripsi otomatis" + ". " + "tambahan" (kalau ada). */
function gabungDeskripsi(otomatis: string, tambahan: string | null): string {
  if (!tambahan) return otomatis;
  return `${otomatis}. ${tambahan}`;
}

function deskripsiKegiatan(
  row: { tipe: string; jumlahSesi: number; pertemuan: number[]; tanggal: string[] },
  periodeGabungan: string
): string {
  const jenis = KATA_TIPE[row.tipe] ?? "kelas";
  const pert = rangkumAngka(row.pertemuan);
  const waktu = rentangTanggal(row.tanggal) ?? periodeGabungan;
  return `Mengajar ${row.jumlahSesi} sesi ${jenis} (pertemuan ${pert}), ${waktu}`;
}

/** "2026-08" -> "Agustus 2026" */
export function periodeLabel(periode: string): string {
  const [tahun, bulan] = periode.split("-");
  return `${BULAN_LABEL[bulan] ?? bulan} ${tahun}`;
}

/** Gabungin label periode unik, diurutin - "Agustus 2026" atau "Agustus 2026, September 2026". */
function joinPeriode(periodes: string[]): string {
  const unik = Array.from(new Set(periodes)).sort();
  return unik.map(periodeLabel).join(", ");
}

/**
 * Jadwal pembayaran gabungan - semua row di sini udah dipastikan punya
 * jadwalPembayaran (dicek lewat `tanpaJadwal` di atas). Kalau beda-beda
 * antar payslip yang digabung, pakai yang paling akhir.
 */
function latestJadwal(rows: { jadwalPembayaran: string | null }[]): string {
  return rows.map((r) => r.jadwalPembayaran as string).sort().slice(-1)[0];
}

/** "2026-09-08" -> "08 September 2026" */
function formatTanggalIndo(tanggalIso: string): string {
  const [tahun, bulan, hari] = tanggalIso.split("-");
  return `${hari} ${BULAN_LABEL[bulan] ?? bulan} ${tahun}`;
}
