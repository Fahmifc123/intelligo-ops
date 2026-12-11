/* eslint-disable @typescript-eslint/no-explicit-any -- balasan route handler internal berupa JSON bebas */
import { NextRequest } from "next/server";
import type { Tool } from "@/lib/mcpServer";
import { BULAN_LABEL } from "@/lib/ui";
import { GET as getPayslip, POST as postPayslip } from "@/app/api/payslip/route";
import { PATCH as patchPayslip } from "@/app/api/payslip/[id]/route";
import { POST as kirimPayslip } from "@/app/api/payslip/kirim/route";
import { GET as getFeeDetail } from "@/app/api/fee/detail/route";
import { GET as getTrainer } from "@/app/api/trainer/route";
import { PATCH as patchTrainer } from "@/app/api/trainer/[id]/route";
import { buildExportPayload } from "@/lib/payslipExport";

/**
 * Tool MCP buat Intelligo Ops. Semuanya MEMAKAI ULANG route handler API yang
 * udah ada (validasi & aturan bisnisnya satu tempat) - tool cuma "pembungkus"
 * yang manggil handler itu langsung di dalam proses yang sama.
 *
 * Aksi yang gak bisa ditarik (kirim payslip, tandai lunas) wajib dua langkah:
 * panggilan pertama cuma PREVIEW, baru jalan beneran kalau `konfirmasi: true`.
 * Claude diinstruksikan nunjukin preview ke kamu & nunggu "oke" dulu.
 */

type Ctx = { params: Promise<{ id: string }> };
export type Handler = (req: NextRequest, ctx?: Ctx) => Promise<Response>;

export async function panggil(
  handler: Handler,
  url: string,
  opts?: { method?: string; body?: unknown; id?: string }
): Promise<any> {
  const req = new NextRequest(new URL(url, "http://internal"), {
    method: opts?.method ?? "GET",
    ...(opts?.body !== undefined && {
      body: JSON.stringify(opts.body),
      headers: { "content-type": "application/json" },
    }),
  });
  const res = await handler(req, opts?.id ? { params: Promise.resolve({ id: opts.id }) } : undefined);
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `Gagal (HTTP ${res.status})`);
  return data;
}

export const str = (v: unknown, nama: string): string => {
  if (typeof v !== "string" || !v.trim()) throw new Error(`${nama} wajib diisi (teks)`);
  return v.trim();
};
export const strArr = (v: unknown, nama: string): string[] => {
  if (!Array.isArray(v) || v.length === 0 || v.some((x) => typeof x !== "string"))
    throw new Error(`${nama} wajib diisi (daftar id, minimal 1)`);
  return v as string[];
};
const periodeLabel = (p: string) => `${BULAN_LABEL[p.split("-")[1]] ?? p.split("-")[1]} ${p.split("-")[0]}`;
export const rp = (n: number) => "Rp" + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const berita = (periode: string) => {
  const [y, m] = periode.split("-");
  const t = `Fee Intelligo Periode ${BULAN_LABEL[m] ?? m} ${y}`;
  return t.length <= 36 ? t : `Fee Intelligo ${BULAN_LABEL[m] ?? m} ${y}`;
};

const ringkas = (p: any) => ({
  id: p.id,
  nama: p.trainerNama,
  tipe: p.tipe,
  periode: p.periode,
  status: p.status,
  totalFee: p.totalFee,
  jumlahSesi: p.jumlahSesi,
  jadwalPembayaran: p.jadwalPembayaran,
  dikirimAt: p.dikirimAt,
  punyaNoWa: Boolean(p.noWa),
  punyaEmail: Boolean(p.email),
  rekeningLengkap: Boolean(p.bankName && p.bankAccountNumber && p.bankAccountName),
});

const STATUS = ["draft", "belum_dibayar", "terkirim", "lunas"];

export const opsTools: Tool[] = [
  {
    name: "ringkasan_payslip",
    description:
      "Ringkasan payslip per status (draft, belum_dibayar, terkirim=menunggu transfer, lunas): jumlah & total rupiah. Opsional filter periode YYYY-MM.",
    inputSchema: { type: "object", properties: { periode: { type: "string", description: "YYYY-MM" } } },
    annotations: { readOnlyHint: true, title: "Ringkasan payslip" },
    async run(a) {
      const list = (await panggil(getPayslip, "/api/payslip")) as any[];
      const rows = a.periode ? list.filter((p) => p.periode === a.periode) : list;
      return Object.fromEntries(
        STATUS.map((s) => {
          const x = rows.filter((p) => p.status === s);
          return [s, { jumlah: x.length, total: x.reduce((t, p) => t + p.totalFee, 0) }];
        })
      );
    },
  },
  {
    name: "list_payslip",
    description:
      "Daftar payslip (ringkas). Filter opsional: status (draft|belum_dibayar|terkirim|lunas), periode (YYYY-MM), cari (bagian nama). 'terkirim' = menunggu transfer.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: STATUS },
        periode: { type: "string", description: "YYYY-MM" },
        cari: { type: "string", description: "Bagian nama trainer/karyawan" },
      },
    },
    annotations: { readOnlyHint: true, title: "Daftar payslip" },
    async run(a) {
      const list = (await panggil(getPayslip, "/api/payslip")) as any[];
      return list
        .filter((p) => !a.status || p.status === a.status)
        .filter((p) => !a.periode || p.periode === a.periode)
        .filter((p) => !a.cari || String(p.trainerNama).toLowerCase().includes(String(a.cari).toLowerCase()))
        .map(ringkas);
    },
  },
  {
    name: "detail_payslip",
    description:
      "Detail satu payslip, termasuk rekening tujuan transfer (bank, no. rekening, atas nama), nominal, berita transfer, deskripsi tambahan, dan daftar sesi.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    annotations: { readOnlyHint: true, title: "Detail payslip" },
    async run(a) {
      const id = str(a.id, "id");
      const p = ((await panggil(getPayslip, "/api/payslip")) as any[]).find((x) => x.id === id);
      if (!p) throw new Error("Payslip tidak ditemukan");
      return {
        ...ringkas(p),
        transfer: {
          bank: p.bankName,
          noRekening: p.bankAccountNumber,
          atasNama: p.bankAccountName,
          nominal: Math.round(p.totalFee),
          berita: berita(p.periode),
        },
        deskripsiTambahan: p.deskripsiTambahan,
        noWa: p.noWa,
        email: p.email,
        sesi: p.sesi,
      };
    },
  },
  {
    name: "list_trainer",
    description:
      "Daftar trainer/karyawan beserta kelengkapan data (email, nomor WA, rekening). Opsional cari (bagian nama).",
    inputSchema: { type: "object", properties: { cari: { type: "string" } } },
    annotations: { readOnlyHint: true, title: "Daftar trainer" },
    async run(a) {
      const rows = (await panggil(getTrainer, "/api/trainer?tipe=all")) as any[];
      return rows
        .filter((t) => !a.cari || String(t.nama).toLowerCase().includes(String(a.cari).toLowerCase()))
        .map((t) => ({
          id: t.id,
          nama: t.nama,
          tipe: t.tipe,
          email: t.email,
          noWa: t.noWa,
          alias: t.alias,
          rekeningLengkap: Boolean(t.bankName && t.bankAccountNumber && t.bankAccountName),
        }));
    },
  },
  {
    name: "isi_no_wa_trainer",
    description: "Isi/ubah nomor WhatsApp seorang trainer (format bebas: 0812..., +62812...).",
    inputSchema: {
      type: "object",
      properties: { trainerId: { type: "string" }, noWa: { type: "string" } },
      required: ["trainerId", "noWa"],
    },
    annotations: { destructiveHint: false, title: "Isi nomor WA trainer" },
    async run(a) {
      const id = str(a.trainerId, "trainerId");
      const r = await panggil(patchTrainer as Handler, `/api/trainer/${id}`, {
        method: "PATCH",
        id,
        body: { noWa: str(a.noWa, "noWa") },
      });
      return { ok: true, nama: r.nama, noWa: r.noWa };
    },
  },
  {
    name: "sesi_siap_payslip",
    description:
      "Sesi 'selesai' milik seorang trainer yang BELUM masuk payslip mana pun (siap dibuatkan payslip), beserta rate per sesi.",
    inputSchema: { type: "object", properties: { trainerId: { type: "string" } }, required: ["trainerId"] },
    annotations: { readOnlyHint: true, title: "Sesi siap payslip" },
    async run(a) {
      const d = await panggil(getFeeDetail, `/api/fee/detail?trainerId=${encodeURIComponent(str(a.trainerId, "trainerId"))}`);
      const siap = (d.sesi as any[]).filter((s) => !s.sudahDiPayslip);
      return {
        trainer: d.trainerNama,
        jumlah: siap.length,
        total: siap.reduce((t, s) => t + s.ratePerSesi, 0),
        sesi: siap.map((s) => ({
          sesiId: s.sesiId,
          kelas: s.kelasNama,
          pertemuanKe: s.pertemuanKe,
          tanggal: s.tanggal,
          rate: s.ratePerSesi,
        })),
      };
    },
  },
  {
    name: "buat_payslip_draft",
    description:
      "Buat payslip DRAFT untuk seorang trainer. Kalau sesiIds dikosongkan, dipakai SEMUA sesi selesai yang belum masuk payslip. periode = bulan sesi terakhir (YYYY-MM). deskripsiTambahan opsional (ditempel setelah deskripsi otomatis di PDF). Hasilnya draft - belum difinalisasi/dikirim.",
    inputSchema: {
      type: "object",
      properties: {
        trainerId: { type: "string" },
        periode: { type: "string", description: "YYYY-MM" },
        sesiIds: { type: "array", items: { type: "string" } },
        deskripsiTambahan: { type: "string" },
      },
      required: ["trainerId", "periode"],
    },
    annotations: { destructiveHint: false, title: "Buat payslip draft" },
    async run(a) {
      const trainerId = str(a.trainerId, "trainerId");
      let sesiIds = Array.isArray(a.sesiIds) ? (a.sesiIds as string[]) : [];
      if (sesiIds.length === 0) {
        const d = await panggil(getFeeDetail, `/api/fee/detail?trainerId=${encodeURIComponent(trainerId)}`);
        sesiIds = (d.sesi as any[]).filter((s) => !s.sudahDiPayslip).map((s) => s.sesiId);
        if (sesiIds.length === 0) throw new Error("Tidak ada sesi selesai yang belum masuk payslip untuk trainer ini");
      }
      const row = await panggil(postPayslip, "/api/payslip", {
        method: "POST",
        body: {
          trainerId,
          periode: str(a.periode, "periode"),
          sesiIds,
          deskripsiTambahan: typeof a.deskripsiTambahan === "string" ? a.deskripsiTambahan : undefined,
        },
      });
      const p = ((await panggil(getPayslip, "/api/payslip")) as any[]).find((x) => x.id === row.id);
      return { ok: true, payslip: p ? ringkas(p) : { id: row.id }, catatan: "Status draft. Finalisasi dulu sebelum dikirim." };
    },
  },
  {
    name: "finalisasi_payslip",
    description: "Finalisasi payslip draft (status jadi 'belum_dibayar'). Setelah ini sesi/deskripsinya tidak bisa diedit kecuali dikembalikan ke draft.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    annotations: { destructiveHint: false, title: "Finalisasi payslip" },
    async run(a) {
      const id = str(a.id, "id");
      const r = await panggil(patchPayslip as Handler, `/api/payslip/${id}`, {
        method: "PATCH",
        id,
        body: { status: "belum_dibayar" },
      });
      return { ok: true, id: r.id, status: r.status };
    },
  },
  {
    name: "kirim_payslip",
    description:
      "Kirim payslip ke trainer lewat email (PDF) + WhatsApp. WAJIB DUA LANGKAH: panggil dulu TANPA 'konfirmasi' untuk PREVIEW (siapa penerimanya, total, jadwal), TUNJUKKAN ke user dan tunggu persetujuan eksplisit, baru panggil lagi dengan konfirmasi=true. Payslip harus sudah difinalisasi. Semua id harus milik trainer yang sama (digabung jadi satu email).",
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" } },
        jadwalPembayaran: { type: "string", description: "YYYY-MM-DD (estimasi tanggal transfer)" },
        konfirmasi: { type: "boolean", description: "true HANYA setelah user menyetujui preview" },
      },
      required: ["ids", "jadwalPembayaran"],
    },
    annotations: { destructiveHint: true, title: "Kirim payslip" },
    async run(a) {
      const ids = strArr(a.ids, "ids");
      const jadwal = str(a.jadwalPembayaran, "jadwalPembayaran");
      if (a.konfirmasi !== true) {
        // Preview butuh jadwal tersimpan di payslip (dipakai builder PDF/email).
        for (const id of ids) {
          await panggil(patchPayslip as Handler, `/api/payslip/${id}`, {
            method: "PATCH",
            id,
            body: { jadwalPembayaran: jadwal },
          });
        }
        const b = await buildExportPayload(ids);
        if (!b.ok) throw new Error(b.error);
        const items = JSON.parse(b.data.items_json) as { program: string; jumlah_sesi: number; fee_per_sesi: number }[];
        const total = items.reduce((t, i) => t + i.jumlah_sesi * i.fee_per_sesi, 0);
        const noWa = ((await panggil(getTrainer, "/api/trainer?tipe=all")) as any[]).find((t) => t.id === b.trainerId)?.noWa;
        return {
          PREVIEW: "BELUM DIKIRIM. Tunjukkan ke user, minta persetujuan, lalu panggil lagi dengan konfirmasi=true.",
          penerima: b.data.nama,
          email: b.data.email || "(kosong - email tidak akan terkirim)",
          noWa: noWa ?? "(kosong - WA tidak akan terkirim)",
          periode: b.data.periode,
          jadwalPembayaran: b.data.jadwal_pembayaran,
          rincian: items.map((i) => `${i.program}: ${i.jumlah_sesi} sesi x ${rp(i.fee_per_sesi)}`),
          total: rp(total),
        };
      }
      const r = await panggil(kirimPayslip, "/api/payslip/kirim", {
        method: "POST",
        body: { ids, jadwalPembayaran: jadwal },
      });
      return { ok: true, email: r.email?.info, wa: r.wa?.info };
    },
  },
  {
    name: "tandai_lunas",
    description:
      "Tandai payslip berstatus 'terkirim' (menunggu transfer) sebagai LUNAS. WAJIB DUA LANGKAH: panggil dulu tanpa 'konfirmasi' untuk preview, tunjukkan ke user, dan hanya panggil dengan konfirmasi=true setelah user bilang transfer sudah dilakukan.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, konfirmasi: { type: "boolean" } },
      required: ["id"],
    },
    annotations: { destructiveHint: true, title: "Tandai lunas" },
    async run(a) {
      const id = str(a.id, "id");
      const p = ((await panggil(getPayslip, "/api/payslip")) as any[]).find((x) => x.id === id);
      if (!p) throw new Error("Payslip tidak ditemukan");
      if (p.status !== "terkirim") {
        throw new Error(
          `Payslip berstatus "${p.status}". Hanya payslip "terkirim" (menunggu transfer) yang bisa ditandai lunas - kirim dulu, atau pakai Konfirmasi Manual di aplikasi.`
        );
      }
      if (a.konfirmasi !== true) {
        return {
          PREVIEW: "BELUM DITANDAI. Minta user mengonfirmasi bahwa transfer sudah dilakukan, lalu panggil lagi dengan konfirmasi=true.",
          payslip: `${p.trainerNama} - ${periodeLabel(p.periode)}`,
          status: p.status,
          nominal: rp(p.totalFee),
          tujuan: `${p.bankName ?? "-"} ${p.bankAccountNumber ?? "-"} a.n. ${p.bankAccountName ?? "-"}`,
        };
      }
      const r = await panggil(patchPayslip as Handler, `/api/payslip/${id}`, {
        method: "PATCH",
        id,
        body: { status: "lunas" },
      });
      return { ok: true, id: r.id, status: r.status };
    },
  },
];
