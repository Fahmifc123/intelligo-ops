"use client";
import { useEffect, useMemo, useState } from "react";
import { initials, avatarClass, formatRupiah, BULAN, BULAN_LABEL, currentYear } from "@/lib/ui";

type Trainer = { id: string; nama: string };
type Karyawan = { id: string; nama: string; posisi: string };
type Kelas = {
  id: string;
  nama: string;
  trainerId: string;
  // Semua trainer yang ngajar di kelas ini (bukan cuma trainer utama) -
  // dari /api/kelas. Satu kelas bisa diajar beberapa trainer sekaligus,
  // jadi wizard payslip harus nyari lewat sini, bukan cuma trainerId.
  trainers?: { trainerId: string }[];
};

type SesiDetail = {
  sesiId: string;
  kelasId: string;
  kelasNama: string | null;
  pertemuanKe: number;
  tanggal: string | null;
  materi: string | null;
  ratePerSesi: number;
  sudahDiPayslip: boolean;
  payslipId: string | null;
  payslipPeriode: string | null;
  payslipStatus: string | null;
};

type Pengiriman = {
  id: string;
  trainerNama: string;
  email: string | null;
  periode: string;
  payslipIds: string[];
  status: "menunggu" | "sukses" | "gagal";
  metode: "n8n" | "manual" | "email_wa";
  error: string | null;
  createdAt: string;
  completedAt: string | null;
};

function formatWaktu(iso: string | null): string {
  if (!iso) return "-";
  // SQLite current_timestamp = "YYYY-MM-DD HH:MM:SS" (UTC, tanpa zona).
  const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
  return d.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}

type Payslip = {
  id: string;
  // "trainer" (default) = direkap dari sesi. "karyawan" = non-trainer
  // (marketing, admin, dst), fee-nya nominal manual, gak ada sesi. Dua-duanya
  // sama-sama baris di tabel trainer, dibedain lewat kolom tipe.
  tipe: "trainer" | "karyawan";
  trainerId: string;
  trainerNama: string;
  // Cuma keisi kalau tipe "karyawan".
  posisi: string | null;
  // Tambahan kalimat deskripsi di PDF (setelah deskripsi otomatis).
  deskripsiTambahan: string | null;
  // Kontak penerima payslip (dari data trainer).
  noWa: string | null;
  email: string | null;
  // Rekening tujuan transfer (dari data trainer).
  bankName: string | null;
  bankAccountNumber: string | null;
  bankAccountName: string | null;
  nominal: number | null;
  periode: string;
  status: string;
  createdAt: string;
  finalizedAt: string | null;
  paidAt: string | null;
  // Tanggal estimasi transfer, "YYYY-MM-DD" - diisi manual, dipakai
  // sebagai kolom "jadwal_pembayaran" pas export ke format n8n.
  jadwalPembayaran: string | null;
  // Kapan n8n konfirmasi payslip ini berhasil dikirim (callback). Null = belum.
  dikirimAt: string | null;
  jumlahSesi: number;
  totalFee: number;
  sesi: {
    sesiId: string;
    pertemuanKe: number;
    kelasId: string | null;
    kelasNama: string | null;
    ratePerSesi: number;
  }[];
};

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  belum_dibayar: "Belum Dibayar",
  // Udah di-export (email/WA ke trainer udah dikirim di luar sistem ini) -
  // tinggal nunggu tim transfer, baru boleh ditandai Lunas.
  terkirim: "Menunggu Transfer",
  lunas: "Lunas",
};

const STATUS_STYLE: Record<string, string> = {
  draft: "bg-surface-container text-on-surface-variant",
  belum_dibayar: "bg-warning/10 text-warning",
  terkirim: "bg-secondary-container/20 text-secondary",
  lunas: "bg-success/10 text-success",
};


/**
 * Berita/keterangan transfer, mis. "Fee Intelligo Periode November 2026".
 * Dijaga <= 36 karakter (batas umum kolom berita di aplikasi bank).
 */
function beritaTransfer(p: Payslip): string {
  const [y, m] = p.periode.split("-");
  const bulan = BULAN_LABEL[m] ?? m;
  const panjang = `Fee Intelligo Periode ${bulan} ${y}`;
  return panjang.length <= 36 ? panjang : `Fee Intelligo ${bulan} ${y}`;
}

/** Info rekening tujuan transfer + tombol salin per field. */
function RekeningTransfer({ p }: { p: Payslip }) {
  const [disalin, setDisalin] = useState<string | null>(null);
  const salin = async (key: string, teks: string) => {
    try {
      await navigator.clipboard.writeText(teks);
      setDisalin(key);
      setTimeout(() => setDisalin((k) => (k === key ? null : k)), 1500);
    } catch {
      // Clipboard bisa ditolak browser - teks tetap kelihatan buat disalin manual.
    }
  };
  if (!p.bankAccountNumber && !p.bankName && !p.bankAccountName) {
    return (
      <p className="mt-2 font-inter text-label-sm text-error">
        Data rekening belum diisi - lengkapi di halaman Trainer.
      </p>
    );
  }
  const baris: { key: string; label: string; nilai: string | null; mono?: boolean }[] = [
    { key: "bank", label: "Bank", nilai: p.bankName },
    { key: "norek", label: "No. Rek", nilai: p.bankAccountNumber, mono: true },
    { key: "nama", label: "Atas nama", nilai: p.bankAccountName },
    { key: "nominal", label: "Nominal", nilai: String(Math.round(p.totalFee)), mono: true },
    { key: "berita", label: "Berita", nilai: beritaTransfer(p) },
  ];
  return (
    <div className="mt-3 flex flex-col gap-1 rounded-lg border border-outline-variant bg-surface-container-low px-3 py-2">
      {baris.map((b) => (
        <div key={b.key} className="flex items-center gap-2 font-inter text-body-sm">
          <span className="w-20 shrink-0 text-text-muted">{b.label}</span>
          <span className={`min-w-0 flex-1 truncate text-on-surface-variant ${b.mono ? "tabular-nums" : ""}`}>
            {b.key === "nominal" ? formatRupiah(p.totalFee) : (b.nilai ?? "-")}
          </span>
          {b.nilai && (
            <button
              type="button"
              onClick={() => salin(b.key, b.nilai as string)}
              title={`Salin ${b.label.toLowerCase()}`}
              className="flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 font-geist text-label-sm text-primary transition-colors hover:bg-surface-container"
            >
              <span className="material-symbols-outlined text-[16px]">
                {disalin === b.key ? "check" : "content_copy"}
              </span>
              {disalin === b.key ? "Disalin" : "Salin"}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export default function PayslipPage() {
  const [payslips, setPayslips] = useState<Payslip[]>([]);
  const [trainers, setTrainers] = useState<Trainer[]>([]);
  const [karyawanList, setKaryawanList] = useState<Karyawan[]>([]);
  const [kelasList, setKelasList] = useState<Kelas[]>([]);
  const [statusFilter, setStatusFilter] = useState("all");
  // Filter periode buat analytics & list - "all" = semua periode.
  const [periodeFilter, setPeriodeFilter] = useState("all");
  const [trainerFilter, setTrainerFilter] = useState("all");
  const [kelasFilter, setKelasFilter] = useState("all");
  const [loading, setLoading] = useState(true);

  const [wizardOpen, setWizardOpen] = useState(false);
  // "trainer" = alur lama (pilih trainer -> kelas -> sesi). "karyawan" =
  // non-trainer, langsung isi nominal - gak ada kelas/sesi buat direkap.
  const [wTipe, setWTipe] = useState<"trainer" | "karyawan">("trainer");
  // Mode "manual": payslip sekali jalan tanpa kelas/sesi (nominal + keterangan
  // kegiatan), untuk trainer MAUPUN karyawan. Di backend sama dengan tipe karyawan.
  const [wManual, setWManual] = useState(false);
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const [wTrainerId, setWTrainerId] = useState("");
  const [wKaryawanId, setWKaryawanId] = useState("");
  const [wNominal, setWNominal] = useState("");
  // Deskripsi tambahan buat PDF - opsional, ditempel setelah deskripsi otomatis.
  const [wDeskripsi, setWDeskripsi] = useState("");
  // Bisa lebih dari satu - satu payslip boleh nyakup sesi dari beberapa
  // kelas sekaligus (mis. trainer A ngajar 3 kelas, digabung jadi 1 payslip).
  const [wKelasIds, setWKelasIds] = useState<Set<string>>(new Set());
  const [wSesiDetail, setWSesiDetail] = useState<SesiDetail[]>([]);
  const [wSesiLoading, setWSesiLoading] = useState(false);
  const [wChecked, setWChecked] = useState<Set<string>>(new Set());
  // Input range pemilihan sesi, mis. "1-33" atau "1-10, 15, 20-25".
  const [wRangeInput, setWRangeInput] = useState("");
  const [wRangeMsg, setWRangeMsg] = useState<string | null>(null);
  const [wBulan, setWBulan] = useState(BULAN[new Date().getMonth()]);
  const [wTahun, setWTahun] = useState(String(currentYear()));
  const [wCreating, setWCreating] = useState(false);
  const [wMsg, setWMsg] = useState<string | null>(null);
  // Kalau kepasang, wizard lagi mode edit payslip draft ini (bukan bikin baru).
  const [wEditingId, setWEditingId] = useState<string | null>(null);
  // "Sekarang" dibekukan sekali per mount (lazy init, bukan Date.now() di
  // render/useMemo) - itungan hari tunggakan gak perlu update tiap detik,
  // dan React nolak impure call langsung di badan komponen/useMemo.
  const [now] = useState(() => Date.now());

  // Modal export ke format n8n. null = tertutup. `ids` bisa lebih dari satu
  // kalau admin milih beberapa payslip trainer yang sama buat digabung jadi
  // satu baris export (lihat exportSelection di bawah).
  const [exportTarget, setExportTarget] = useState<{
    ids: string[];
    label: string;
    jadwalPembayaran: string | null;
  } | null>(null);
  const [exportJadwal, setExportJadwal] = useState("");
  // Nomor WA penerima - diisi dari data trainer, boleh diketik manual kalau
  // belum ada (disimpan ke data trainer pas kirim).
  const [exportNoWa, setExportNoWa] = useState("");
  const [exportSaving, setExportSaving] = useState(false);
  const [exportSent, setExportSent] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [testWa, setTestWa] = useState("");
  const [exportInfo, setExportInfo] = useState<string | null>(null);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  // Filter pengiriman (hasil callback n8n) + riwayat pengiriman.
  const [kirimFilter, setKirimFilter] = useState<"all" | "sudah" | "belum">("all");
  const [pengirimanList, setPengirimanList] = useState<Pengiriman[]>([]);
  const [showRiwayat, setShowRiwayat] = useState(false);

  // Konfirmasi manual: payslip dikirim/dibayar di luar n8n (WA, email biasa).
  const [manualTarget, setManualTarget] = useState<Payslip | null>(null);
  const [manualDibayar, setManualDibayar] = useState(false);
  const [manualSaving, setManualSaving] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);

  // Centang beberapa payslip (trainer/karyawan yang sama) buat digabung
  // jadi satu baris export n8n - lihat tombol "Export Gabungan" di list.
  const [exportSelection, setExportSelection] = useState<Set<string>>(new Set());

  async function load() {
    setLoading(true);
    const [p, t, kw, k, pg] = await Promise.all([
      fetch("/api/payslip").then((r) => r.json()),
      fetch("/api/trainer").then((r) => r.json()),
      fetch("/api/trainer?tipe=karyawan").then((r) => r.json()),
      fetch("/api/kelas").then((r) => r.json()),
      fetch("/api/payslip/pengiriman").then((r) => r.json()),
    ]);
    setPengirimanList(Array.isArray(pg) ? pg : []);
    setPayslips(p);
    setTrainers(t);
    setKaryawanList(kw);
    setKelasList(k);
    setLoading(false);
  }

  useEffect(() => {
    load();
  }, []);

  function openWizard() {
    setStep(0);
    setWTipe("trainer");
    setWManual(false);
    setWEditingId(null);
    setWTrainerId("");
    setWKaryawanId("");
    setWNominal("");
    setWDeskripsi("");
    setWKelasIds(new Set());
    setWSesiDetail([]);
    setWChecked(new Set());
    setWRangeInput("");
    setWRangeMsg(null);
    setWBulan(BULAN[new Date().getMonth()]);
    setWTahun(String(currentYear()));
    setWMsg(null);
    setWizardOpen(true);
  }

  function chooseTipe(tipe: "trainer" | "karyawan" | "manual") {
    setWManual(tipe === "manual");
    setWTipe(tipe === "manual" ? "karyawan" : tipe);
    setStep(1);
  }

  // Buka wizard buat edit payslip draft yang udah ada - field-nya di-prefill
  // dari payslip itu, beda alur tergantung tipe-nya.
  async function openEditWizard(p: Payslip) {
    setWEditingId(p.id);
    setWTipe(p.tipe);
    setWRangeInput("");
    setWRangeMsg(null);
    const [bulan, tahun] = [p.periode.split("-")[1], p.periode.split("-")[0]];
    setWBulan(bulan);
    setWTahun(tahun);
    setWDeskripsi(p.deskripsiTambahan ?? "");
    setWMsg(null);
    setWizardOpen(true);

    if (p.tipe === "karyawan") {
      setWManual(!p.posisi);
      setWKaryawanId(p.trainerId);
      setWNominal(p.nominal != null ? String(p.nominal) : "");
      setStep(3);
      return;
    }

    // Payslip ini bisa nyakup sesi dari lebih dari satu kelas - kumpulin
    // semua kelasId unik yang ada di sesi-sesinya, bukan cuma yang pertama.
    const kelasIds = new Set(
      p.sesi.map((s) => s.kelasId).filter((k): k is string => !!k)
    );
    setWTrainerId(p.trainerId);
    setWKelasIds(kelasIds);
    setWSesiLoading(true);
    setStep(3);
    const data = await fetch(`/api/fee/detail?trainerId=${p.trainerId}`).then((r) => r.json());
    const sesiKelas = (data.sesi ?? []).filter((s: SesiDetail) => kelasIds.has(s.kelasId));
    setWSesiDetail(sesiKelas);
    // Sesi yang udah nempel di payslip INI SENDIRI dianggep boleh dicentang
    // (bukan "kepakai payslip lain") - makanya di-preselect di sini.
    setWChecked(new Set(p.sesi.map((s) => s.sesiId)));
    setWSesiLoading(false);
  }

  function closeWizard() {
    setWizardOpen(false);
  }

  /** Nama & id buat ditampilin - satu tabel trainer buat trainer maupun karyawan. */
  function namaPayslip(p: Payslip) {
    return p.trainerNama;
  }
  function idPayslip(p: Payslip) {
    return p.trainerId;
  }

  async function pickTrainer(trainerId: string) {
    setWTrainerId(trainerId);
    setWKelasIds(new Set());
    setWChecked(new Set());
    setStep(2);
  }

  function pickKaryawan(karyawanId: string) {
    setWKaryawanId(karyawanId);
    setStep(3);
  }

  /** Centang/lepas satu kelas di step "Kelas" - bisa milih lebih dari satu. */
  function toggleKelas(kelasId: string) {
    setWKelasIds((prev) => {
      const next = new Set(prev);
      if (next.has(kelasId)) next.delete(kelasId);
      else next.add(kelasId);
      return next;
    });
  }

  /** Lanjut ke step sesi - ambil sesi dari SEMUA kelas yang dicentang. */
  async function lanjutKeSesi() {
    if (wKelasIds.size === 0) return;
    setWChecked(new Set());
    setWRangeInput("");
    setWRangeMsg(null);
    setWSesiLoading(true);
    const data = await fetch(`/api/fee/detail?trainerId=${wTrainerId}`).then((r) => r.json());
    setWSesiDetail((data.sesi ?? []).filter((s: SesiDetail) => wKelasIds.has(s.kelasId)));
    setWSesiLoading(false);
    setStep(3);
  }

  function toggleChecked(sesiId: string) {
    setWChecked((prev) => {
      const next = new Set(prev);
      if (next.has(sesiId)) next.delete(sesiId);
      else next.add(sesiId);
      return next;
    });
  }

  /**
   * Parse input range jadi daftar nomor pertemuan.
   * Format yang didukung: "1-33", "5", "1-10, 15, 20-25".
   * Balikin null kalau formatnya gak valid.
   */
  function parseRange(input: string): number[] | null {
    const trimmed = input.trim();
    if (!trimmed) return null;
    const hasil: number[] = [];

    for (const bagian of trimmed.split(",")) {
      const potongan = bagian.trim();
      if (!potongan) continue;

      const range = potongan.match(/^(\d+)\s*-\s*(\d+)$/);
      if (range) {
        let awal = parseInt(range[1], 10);
        let akhir = parseInt(range[2], 10);
        // Toleran kalau user nulis kebalik ("33-1").
        if (awal > akhir) [awal, akhir] = [akhir, awal];
        for (let i = awal; i <= akhir; i++) hasil.push(i);
        continue;
      }

      const tunggal = potongan.match(/^\d+$/);
      if (tunggal) {
        hasil.push(parseInt(potongan, 10));
        continue;
      }

      return null; // ada potongan yang gak kebaca -> anggap invalid semua
    }

    return hasil.length ? hasil : null;
  }

  /** Centang sesi sesuai range yang diketik, skip yang udah kepakai payslip lain. */
  function pilihRange() {
    const nomor = parseRange(wRangeInput);
    if (!nomor) {
      setWRangeMsg('Format gak kebaca. Contoh yang bener: "1-33" atau "1-10, 15, 20-25".');
      return;
    }

    const set = new Set(nomor);
    const cocok = wSesiDetail.filter((s) => set.has(s.pertemuanKe));
    const bisaDipilih = cocok.filter((s) => !s.sudahDiPayslip || s.payslipId === wEditingId);
    const terkunci = cocok.length - bisaDipilih.length;
    const takAda = nomor.filter((n) => !wSesiDetail.some((s) => s.pertemuanKe === n));

    setWChecked((prev) => {
      const next = new Set(prev);
      for (const s of bisaDipilih) next.add(s.sesiId);
      return next;
    });

    // Kasih tau kalau ada yang gak bisa dipilih, biar user gak bingung
    // kenapa jumlah yang kecentang beda dari yang diketik.
    const catatan: string[] = [`${bisaDipilih.length} sesi dicentang`];
    if (terkunci > 0) catatan.push(`${terkunci} dilewati (udah di payslip lain)`);
    if (takAda.length > 0) catatan.push(`${takAda.length} nomor gak ada di kelas ini`);
    setWRangeMsg(catatan.join(" · "));
  }

  function pilihSemua() {
    const bisaDipilih = wSesiDetail.filter(
      (s) => !s.sudahDiPayslip || s.payslipId === wEditingId
    );
    setWChecked(new Set(bisaDipilih.map((s) => s.sesiId)));
    setWRangeMsg(`${bisaDipilih.length} sesi dicentang`);
  }

  function bersihkanPilihan() {
    setWChecked(new Set());
    setWRangeMsg(null);
  }

  const wPeriode = `${wTahun}-${wBulan}`;
  const wCheckedTotal = wSesiDetail
    .filter((s) => wChecked.has(s.sesiId))
    .reduce((sum, s) => sum + s.ratePerSesi, 0);

  async function simpanPayslip() {
    if (wTipe === "karyawan") {
      if (!wKaryawanId || !wNominal || Number(wNominal) <= 0) return;
      setWCreating(true);
      setWMsg(null);
      const res = wEditingId
        ? await fetch(`/api/payslip/${wEditingId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              periode: wPeriode,
              nominal: Number(wNominal),
              deskripsiTambahan: wDeskripsi,
            }),
          })
        : await fetch("/api/payslip", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              tipe: "karyawan",
              trainerId: wKaryawanId,
              periode: wPeriode,
              nominal: Number(wNominal),
              deskripsiTambahan: wDeskripsi,
            }),
          });
      const data = await res.json();
      if (!res.ok) {
        setWMsg(`Gagal: ${data.error}`);
        setWCreating(false);
        return;
      }
      setWCreating(false);
      setWizardOpen(false);
      load();
      return;
    }

    if (wChecked.size === 0) return;
    setWCreating(true);
    setWMsg(null);

    const res = wEditingId
      ? await fetch(`/api/payslip/${wEditingId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            periode: wPeriode,
            sesiIds: Array.from(wChecked),
            deskripsiTambahan: wDeskripsi,
          }),
        })
      : await fetch("/api/payslip", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            trainerId: wTrainerId,
            periode: wPeriode,
            sesiIds: Array.from(wChecked),
            deskripsiTambahan: wDeskripsi,
          }),
        });

    const data = await res.json();
    if (!res.ok) {
      setWMsg(`Gagal: ${data.error}`);
      setWCreating(false);
      return;
    }
    setWCreating(false);
    setWizardOpen(false);
    load();
  }

  async function ubahStatus(id: string, status: string) {
    const res = await fetch(`/api/payslip/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (res.ok) load();
  }

  async function konfirmasiManual() {
    if (!manualTarget) return;
    setManualSaving(true);
    setManualError(null);
    try {
      const res = await fetch(`/api/payslip/${manualTarget.id}/konfirmasi-manual`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dibayar: manualDibayar }),
      });
      if (res.ok) {
        setManualTarget(null);
        load();
      } else {
        const d = await res.json();
        setManualError(d.error ?? "Gagal menyimpan konfirmasi");
      }
    } catch (e) {
      setManualError(e instanceof Error ? e.message : String(e));
    }
    setManualSaving(false);
  }

  async function batalkan(id: string) {
    const res = await fetch(`/api/payslip/${id}`, { method: "DELETE" });
    if (res.ok) load();
  }

  /** Buka modal kirim payslip buat SATU payslip - isi jadwal dari yang udah ada (kalau ada). */
  function openExport(p: Payslip) {
    setExportTarget({ ids: [p.id], label: namaPayslip(p), jadwalPembayaran: p.jadwalPembayaran });
    setExportJadwal(p.jadwalPembayaran ?? "");
    setExportNoWa(p.noWa ?? "");
    setExportSent(false);
    setExportInfo(null);
    setTestMsg(null);
    setExportError(null);
  }

  function toggleExportSelection(id: string) {
    setExportSelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** Buka modal kirim payslip buat BEBERAPA payslip trainer yang sama sekaligus - digabung jadi satu baris. */
  function openExportBatch() {
    const dipilih = payslips.filter((p) => exportSelection.has(p.id));
    if (dipilih.length === 0) return;
    setExportTarget({
      ids: dipilih.map((p) => p.id),
      label: namaPayslip(dipilih[0]),
      jadwalPembayaran: null,
    });
    setExportJadwal("");
    setExportNoWa(dipilih[0].noWa ?? "");
    setExportSent(false);
    setExportInfo(null);
    setTestMsg(null);
    setExportError(null);
  }

  /** Kirim tes ke email sendiri - gak nyatat riwayat & gak ngubah status payslip. */
  async function kirimTes() {
    if (!exportTarget) return;
    setExportSaving(true);
    setTestMsg(null);
    try {
      const res = await fetch("/api/payslip/kirim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ids: exportTarget.ids,
          jadwalPembayaran: exportJadwal,
          ...(testEmail && { testEmail }),
          ...(testWa && { testWa }),
        }),
      });
      const data = await res.json();
      const detail = Array.isArray(data.hasil)
        ? data.hasil.map((h: { info: string }) => h.info).join(" | ")
        : data.error;
      setTestMsg({ ok: res.ok, text: detail ?? "Gagal mengirim tes" });
    } catch (e) {
      setTestMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
    setExportSaving(false);
  }

  /**
   * Kirim payslip ke webhook n8n lewat server. Status payslip BELUM berubah
   * di sini - baru naik ke "terkirim" setelah n8n manggil callback sukses
   * (workflow selesai kirim email), jadi riwayat/filter mencerminkan
   * pengiriman yang beneran terjadi.
   */
  /** Simpan jadwal dulu (PDF butuh jadwal), lalu buka PDF di tab baru buat dicek. */
  async function lihatPdf() {
    if (!exportTarget) return;
    if (exportJadwal) {
      await Promise.all(
        exportTarget.ids.map((id) =>
          fetch(`/api/payslip/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jadwalPembayaran: exportJadwal }),
          })
        )
      );
    }
    window.open(`/api/payslip/pdf?ids=${exportTarget.ids.join(",")}`, "_blank");
  }

  async function kirimKeN8n() {
    if (!exportTarget) return;
    setExportSaving(true);
    setExportError(null);
    try {
      const res = await fetch("/api/payslip/kirim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ids: exportTarget.ids,
          jadwalPembayaran: exportJadwal,
          noWa: exportNoWa.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setExportError(data.error ?? "Gagal mengirim payslip");
      } else {
        setExportInfo(`${data.email?.info ?? ""} | ${data.wa?.info ?? ""}`);
        setExportSent(true);
        setExportSelection(new Set());
      }
      load(); // riwayat selalu ikut ke-refresh, termasuk kalau gagal
    } catch (e) {
      setExportError(e instanceof Error ? e.message : String(e));
    }
    setExportSaving(false);
  }

  // Kelas trainer ini = dia trainer utama ATAU dia salah satu trainer
  // tambahan (kelas multi-trainer). Sebelumnya cuma cek trainerId (trainer
  // utama), jadi kelas yang Gabriel ajar sebagai trainer tambahan gak
  // muncul di wizard - padahal sesi & fee dia beneran ada di kelas itu.
  const kelasTrainer = kelasList.filter(
    (k) =>
      k.trainerId === wTrainerId ||
      (k.trainers ?? []).some((t) => t.trainerId === wTrainerId)
  );
  const wTrainerNama = trainers.find((t) => t.id === wTrainerId)?.nama ?? "";
  // Mode manual boleh memilih trainer maupun karyawan.
  const penerimaManual: { id: string; nama: string; posisi: string }[] = [
    ...trainers.map((t) => ({ id: t.id, nama: t.nama, posisi: "Trainer" })),
    ...karyawanList.filter((k) => !trainers.some((t) => t.id === k.id)),
  ];
  const daftarPenerima = wManual ? penerimaManual : karyawanList;
  const wKaryawanNama = daftarPenerima.find((k) => k.id === wKaryawanId)?.nama ?? "";
  const wKelasNamaGabungan = kelasList
    .filter((k) => wKelasIds.has(k.id))
    .map((k) => k.nama)
    .join(", ");

  // Periode yang beneran ada payslip-nya, terbaru dulu - buat dropdown filter.
  const periodeOptions = useMemo(
    () => Array.from(new Set(payslips.map((p) => p.periode))).sort().reverse(),
    [payslips]
  );

  // Filter periode nge-scope SEMUA di bawahnya (analytics + list), sesuai
  // pola "filters scope everything below them" - biar angkanya selalu sinkron.
  // Trainer & kelas ikut nge-scope (nama variabel tetap "periodePayslips"
  // karena dipakai di banyak tempat di bawah).
  const trainerOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of payslips) m.set(p.trainerId, p.trainerNama);
    return Array.from(m, ([id, nama]) => ({ id, nama })).sort((a, b) => a.nama.localeCompare(b.nama));
  }, [payslips]);
  const kelasOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of payslips)
      for (const s of p.sesi ?? []) if (s.kelasId) m.set(s.kelasId, s.kelasNama ?? s.kelasId);
    return Array.from(m, ([id, nama]) => ({ id, nama })).sort((a, b) => a.nama.localeCompare(b.nama));
  }, [payslips]);

  const periodePayslips = useMemo(
    () =>
      payslips
        .filter((p) => periodeFilter === "all" || p.periode === periodeFilter)
        .filter((p) => trainerFilter === "all" || p.trainerId === trainerFilter)
        .filter(
          (p) => kelasFilter === "all" || (p.sesi ?? []).some((s) => s.kelasId === kelasFilter)
        ),
    [payslips, periodeFilter, trainerFilter, kelasFilter]
  );

  const visiblePayslips = useMemo(
    () =>
      periodePayslips
        .filter((p) => statusFilter === "all" || p.status === statusFilter)
        .filter(
          (p) =>
            kirimFilter === "all" ||
            (kirimFilter === "sudah" ? p.dikirimAt !== null : p.dikirimAt === null)
        ),
    [periodePayslips, statusFilter, kirimFilter]
  );

  // Ringkasan per kelas dari payslip yang lagi kelihatan (ikut filter
  // status/periode/trainer/pengiriman): berapa payslip, sesi, dan nominalnya.
  const kelasRingkas = useMemo(() => {
    const m = new Map<
      string,
      { id: string; nama: string; payslipIds: Set<string>; trainer: Set<string>; sesi: number; total: number }
    >();
    for (const p of visiblePayslips) {
      for (const s of p.sesi ?? []) {
        if (!s.kelasId) continue;
        const e = m.get(s.kelasId) ?? {
          id: s.kelasId,
          nama: s.kelasNama ?? s.kelasId,
          payslipIds: new Set<string>(),
          trainer: new Set<string>(),
          sesi: 0,
          total: 0,
        };
        e.payslipIds.add(p.id);
        e.trainer.add(p.trainerNama);
        e.sesi += 1;
        e.total += s.ratePerSesi;
        m.set(s.kelasId, e);
      }
    }
    return Array.from(m.values()).sort((a, b) => b.total - a.total);
  }, [visiblePayslips]);

  // --- Analytics, dihitung dari periodePayslips (udah discope filter periode) ---
  const analytics = useMemo(() => {
    // "Belum Dibayar" di analytics nyakup dua status - "belum_dibayar" DAN
    // "terkirim" (udah di-export, tinggal nunggu transfer) - dua-duanya
    // sama-sama duit yang masih harus dibayar, cuma beda udah dikabarin
    // ke trainer atau belum.
    const belumDibayar = periodePayslips.filter(
      (p) => p.status === "belum_dibayar" || p.status === "terkirim"
    );
    const totalBelumDibayar = belumDibayar.reduce((a, p) => a + p.totalFee, 0);

    const lunas = periodePayslips.filter((p) => p.status === "lunas");
    const totalLunas = lunas.reduce((a, p) => a + p.totalFee, 0);

    // Tunggakan terlama = payslip belum_dibayar dengan finalizedAt paling
    // lama - itu tanggal dia "dikunci", jadi patokan wajar buat "udah
    // nunggak berapa lama", bukan createdAt (draft) atau tanggal hari ini.
    const tunggakan = belumDibayar
      .filter((p) => p.finalizedAt)
      .map((p) => ({
        ...p,
        hariTertunggak: Math.floor((now - new Date(p.finalizedAt as string).getTime()) / 86_400_000),
      }))
      .sort((a, b) => b.hariTertunggak - a.hariTertunggak);
    const tunggakanTerlama = tunggakan[0] ?? null;

    // Breakdown per orang (trainer maupun karyawan): lunas vs belum dibayar,
    // diurutin dari total terbesar biar yang paling perlu perhatian ada di atas.
    const perTrainerMap = new Map<
      string,
      { trainerId: string; trainerNama: string; lunas: number; belumDibayar: number }
    >();
    for (const p of periodePayslips) {
      if (p.status === "draft") continue; // draft belum final, gak masuk breakdown
      const row = perTrainerMap.get(p.trainerId) ?? {
        trainerId: p.trainerId,
        trainerNama: p.trainerNama,
        lunas: 0,
        belumDibayar: 0,
      };
      if (p.status === "lunas") row.lunas += p.totalFee;
      else row.belumDibayar += p.totalFee;
      perTrainerMap.set(p.trainerId, row);
    }
    const perTrainer = Array.from(perTrainerMap.values()).sort(
      (a, b) => b.lunas + b.belumDibayar - (a.lunas + a.belumDibayar)
    );

    // Tren per periode - SELALU dari payslips penuh (bukan periodePayslips),
    // karena filter periode itu sendiri gak masuk akal dipakai buat nge-scope
    // chart "tren ANTAR periode". 6 bulan terakhir yang ada datanya.
    const perPeriodeMap = new Map<string, number>();
    for (const p of payslips) {
      if (p.status === "draft") continue;
      perPeriodeMap.set(p.periode, (perPeriodeMap.get(p.periode) ?? 0) + p.totalFee);
    }
    const tren = Array.from(perPeriodeMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6);

    // Menunggu transfer = udah terkirim (n8n atau manual) tapi belum
    // ditandai lunas. Subset dari belumDibayar di atas.
    const menungguTransfer = periodePayslips.filter((p) => p.status === "terkirim");
    const totalMenungguTransfer = menungguTransfer.reduce((a, p) => a + p.totalFee, 0);
    const jadwalTerdekat =
      menungguTransfer
        .map((p) => p.jadwalPembayaran)
        .filter((j): j is string => Boolean(j))
        .sort()[0] ?? null;

    return {
      totalBelumDibayar,
      jumlahBelumDibayar: belumDibayar.length,
      totalMenungguTransfer,
      jumlahMenungguTransfer: menungguTransfer.length,
      jadwalTerdekat,
      totalLunas,
      tunggakanTerlama,
      perTrainer,
      tren,
    };
  }, [periodePayslips, payslips, now]);

  const inputClass =
    "w-full rounded-lg border border-outline-variant bg-surface px-3 py-2 font-inter text-body-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary";

  return (
    <div className="flex flex-col gap-stack-lg">
      {/* Header */}
      <div className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-end">
        <div>
          <h1 className="mb-2 font-geist text-headline-lg-mobile text-primary md:text-headline-lg">
            Payslip
          </h1>
          <p className="font-inter text-body-md text-text-muted">
            Bikin dan pantau payslip fee trainer per periode. Tandai lunas begitu udah dibayar.
          </p>
        </div>
        <button
          type="button"
          onClick={openWizard}
          disabled={!trainers.length && !karyawanList.length}
          className="flex items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-primary px-6 py-2.5 font-geist text-label-md text-on-primary shadow-sm transition-colors hover:bg-primary-container disabled:opacity-50"
        >
          <span className="material-symbols-outlined text-[18px]">add</span>
          Buat Payslip
        </button>
      </div>

      {/* Filter periode - nge-scope analytics + list di bawahnya (bukan chart
          tren, itu sengaja selalu semua periode - lihat komentar analytics). */}
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="periode-filter" className="font-geist text-label-sm text-text-muted">
          Periode
        </label>
        <select
          id="periode-filter"
          value={periodeFilter}
          onChange={(e) => setPeriodeFilter(e.target.value)}
          className="rounded-lg border border-outline-variant bg-surface px-3 py-2 font-inter text-body-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary"
        >
          <option value="all">Semua periode</option>
          {periodeOptions.map((p) => {
            const [y, m] = p.split("-");
            return (
              <option key={p} value={p}>
                {BULAN_LABEL[m] ?? m} {y}
              </option>
            );
          })}
        </select>
        <label htmlFor="trainer-filter" className="ml-2 font-geist text-label-sm text-text-muted">
          Trainer
        </label>
        <select
          id="trainer-filter"
          value={trainerFilter}
          onChange={(e) => setTrainerFilter(e.target.value)}
          className="rounded-lg border border-outline-variant bg-surface px-3 py-2 font-inter text-body-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary"
        >
          <option value="all">Semua trainer</option>
          {trainerOptions.map((t) => (
            <option key={t.id} value={t.id}>
              {t.nama}
            </option>
          ))}
        </select>
        <label htmlFor="kelas-filter" className="ml-2 font-geist text-label-sm text-text-muted">
          Kelas
        </label>
        <select
          id="kelas-filter"
          value={kelasFilter}
          onChange={(e) => setKelasFilter(e.target.value)}
          className="max-w-[260px] rounded-lg border border-outline-variant bg-surface px-3 py-2 font-inter text-body-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary"
        >
          <option value="all">Semua kelas</option>
          {kelasOptions.map((k) => (
            <option key={k.id} value={k.id}>
              {k.nama}
            </option>
          ))}
        </select>
      </div>

      {/* Stat tiles */}
      <div className="grid grid-cols-1 gap-stack-md sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-5">
          <p className="font-inter text-label-sm text-text-muted">Belum Dibayar</p>
          <p className="mt-1 font-geist text-headline-md text-warning">
            {formatRupiah(analytics.totalBelumDibayar)}
          </p>
          <p className="mt-1 font-inter text-label-sm text-text-muted">
            {analytics.jumlahBelumDibayar} payslip &middot; termasuk menunggu transfer
          </p>
        </div>
        <button
          type="button"
          onClick={() => setStatusFilter("terkirim")}
          title="Klik untuk memfilter payslip yang menunggu transfer"
          className="rounded-xl border border-outline-variant bg-surface-container-lowest p-5 text-left transition-colors hover:bg-surface-container-low"
        >
          <p className="font-inter text-label-sm text-text-muted">Menunggu Transfer</p>
          <p className="mt-1 font-geist text-headline-md text-secondary">
            {formatRupiah(analytics.totalMenungguTransfer)}
          </p>
          <p className="mt-1 font-inter text-label-sm text-text-muted">
            {analytics.jumlahMenungguTransfer} payslip sudah terkirim
            {analytics.jadwalTerdekat && (
              <>
                {" "}
                &middot; jadwal terdekat{" "}
                {(() => {
                  const [y, m, d] = analytics.jadwalTerdekat.split("-");
                  return `${d} ${(BULAN_LABEL[m] ?? m).slice(0, 3)} ${y}`;
                })()}
              </>
            )}
          </p>
        </button>
        <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-5">
          <p className="font-inter text-label-sm text-text-muted">Lunas</p>
          <p className="mt-1 font-geist text-headline-md text-success">
            {formatRupiah(analytics.totalLunas)}
          </p>
          <p className="mt-1 font-inter text-label-sm text-text-muted">
            {periodeFilter === "all" ? "sepanjang waktu" : "periode ini"}
          </p>
        </div>
        <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-5">
          <p className="font-inter text-label-sm text-text-muted">Payslip Aktif</p>
          <p className="mt-1 font-geist text-headline-md text-primary">
            {periodePayslips.filter((p) => p.status !== "draft").length}
          </p>
          <p className="mt-1 font-inter text-label-sm text-text-muted">belum dibayar + lunas</p>
        </div>
        <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-5">
          <p className="font-inter text-label-sm text-text-muted">Tunggakan Terlama</p>
          {analytics.tunggakanTerlama ? (
            <>
              <p className="mt-1 truncate font-geist text-headline-sm text-error">
                {namaPayslip(analytics.tunggakanTerlama)}
              </p>
              <p className="mt-1 font-inter text-label-sm text-text-muted">
                {analytics.tunggakanTerlama.hariTertunggak} hari &middot;{" "}
                {formatRupiah(analytics.tunggakanTerlama.totalFee)}
              </p>
            </>
          ) : (
            <p className="mt-1 font-geist text-headline-sm text-text-muted">-</p>
          )}
        </div>
      </div>

      {/* Breakdown per trainer & tren per periode */}
      {(analytics.perTrainer.length > 0 || analytics.tren.length > 0) && (
        <div className="grid grid-cols-1 gap-stack-md lg:grid-cols-2">
          {analytics.perTrainer.length > 0 && (
            <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-5">
              <h2 className="mb-4 font-geist text-label-lg text-primary">Per Orang</h2>
              <div className="flex flex-col gap-3">
                {analytics.perTrainer.map((row) => {
                  const total = row.lunas + row.belumDibayar;
                  const maxTotal = Math.max(
                    ...analytics.perTrainer.map((r) => r.lunas + r.belumDibayar)
                  );
                  const pctLunas = total > 0 ? (row.lunas / total) * 100 : 0;
                  const pctBelum = total > 0 ? (row.belumDibayar / total) * 100 : 0;
                  const widthPct = maxTotal > 0 ? (total / maxTotal) * 100 : 0;
                  return (
                    <div key={row.trainerId} className="flex flex-col gap-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-inter text-body-sm text-on-surface-variant">
                          {row.trainerNama}
                        </span>
                        <span className="whitespace-nowrap font-geist text-label-sm text-primary tabular-nums">
                          {formatRupiah(total)}
                        </span>
                      </div>
                      <div
                        className="h-2.5 overflow-hidden rounded-full bg-surface-container-high"
                        role="img"
                        aria-label={`${row.trainerNama}: ${formatRupiah(row.lunas)} lunas, ${formatRupiah(row.belumDibayar)} belum dibayar`}
                      >
                        <div className="flex h-full" style={{ width: `${widthPct}%` }}>
                          {row.lunas > 0 && (
                            <div
                              className="h-full bg-success"
                              style={{ width: `${pctLunas}%` }}
                              title={`Lunas: ${formatRupiah(row.lunas)}`}
                            />
                          )}
                          {row.belumDibayar > 0 && (
                            <div
                              className="h-full bg-warning"
                              style={{ width: `${pctBelum}%` }}
                              title={`Belum dibayar: ${formatRupiah(row.belumDibayar)}`}
                            />
                          )}
                        </div>
                      </div>
                      {/* Angka eksplisit, bukan cuma warna+tooltip - success/warning
                          di atas surface ini kontrasnya di bawah 3:1 (WARN dari
                          validator), jadi nilainya wajib kebaca tanpa hover. */}
                      <div className="flex items-center gap-3 font-inter text-label-sm text-text-muted">
                        {row.lunas > 0 && <span>Lunas {formatRupiah(row.lunas)}</span>}
                        {row.belumDibayar > 0 && (
                          <span>Belum dibayar {formatRupiah(row.belumDibayar)}</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="mt-4 flex items-center gap-4 border-t border-outline-variant/60 pt-3">
                <span className="flex items-center gap-1.5 font-inter text-label-sm text-text-muted">
                  <span className="h-2.5 w-2.5 rounded-full bg-success" /> Lunas
                </span>
                <span className="flex items-center gap-1.5 font-inter text-label-sm text-text-muted">
                  <span className="h-2.5 w-2.5 rounded-full bg-warning" /> Belum dibayar
                </span>
              </div>
            </div>
          )}

          {analytics.tren.length > 0 && (
            <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-5">
              <h2 className="mb-1 font-geist text-label-lg text-primary">Tren Fee per Bulan</h2>
              <p className="mb-4 font-inter text-label-sm text-text-muted">
                Payslip belum dibayar + lunas, 6 periode terakhir
              </p>
              <div className="flex items-end gap-3" style={{ height: 160 }}>
                {(() => {
                  const maxVal = Math.max(...analytics.tren.map(([, v]) => v), 1);
                  return analytics.tren.map(([periode, val]) => {
                    const [y, m] = periode.split("-");
                    const isActive = periodeFilter === periode;
                    const hPct = (val / maxVal) * 100;
                    return (
                      <button
                        key={periode}
                        type="button"
                        onClick={() => setPeriodeFilter(isActive ? "all" : periode)}
                        className="group flex h-full flex-1 flex-col items-center gap-2"
                        title={`${BULAN_LABEL[m] ?? m} ${y}: ${formatRupiah(val)}`}
                      >
                        <span className="font-inter text-label-sm tabular-nums text-text-muted opacity-0 transition-opacity group-hover:opacity-100">
                          {formatRupiah(val)}
                        </span>
                        <div className="flex min-h-0 w-full flex-1 items-end">
                          <div
                            className={`w-full rounded-t transition-colors ${
                              isActive
                                ? "bg-primary"
                                : "bg-primary-fixed-dim group-hover:bg-primary"
                            }`}
                            style={{ height: `${Math.max(hPct, 3)}%` }}
                          />
                        </div>
                        <span
                          className={`font-geist text-label-sm ${isActive ? "text-primary" : "text-text-muted"}`}
                        >
                          {(BULAN_LABEL[m] ?? m).slice(0, 3)}
                        </span>
                      </button>
                    );
                  });
                })()}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Filter status */}
      <div className="flex flex-wrap gap-2">
        {[
          { key: "all", label: "Semua" },
          { key: "draft", label: "Draft" },
          { key: "belum_dibayar", label: "Belum Dibayar" },
          { key: "terkirim", label: "Menunggu Transfer" },
          { key: "lunas", label: "Lunas" },
        ].map((opt) => (
          <button
            key={opt.key}
            type="button"
            onClick={() => setStatusFilter(opt.key)}
            className={
              statusFilter === opt.key
                ? "rounded-lg bg-primary px-4 py-2 font-geist text-label-sm text-on-primary"
                : "rounded-lg border border-outline-variant bg-surface px-4 py-2 font-geist text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container"
            }
          >
            {opt.label}
            {opt.key !== "all" &&
              // Discope periodeFilter juga - kalau nggak, badge di sini bisa
              // nyebut angka yang beda dari jumlah kartu yang kelihatan
              // (mis. "(2)" padahal cuma 1 kartu, karena yang satu lagi
              // ternyata payslip periode lain).
              ` (${periodePayslips.filter((p) => p.status === opt.key).length})`}
          </button>
        ))}
      </div>

      {/* Kelas dari payslip yang lagi kelihatan (ikut filter status dll). Klik = filter kelas. */}
      {kelasRingkas.length > 0 && (
        <div className="flex flex-col overflow-hidden rounded-xl border border-outline-variant bg-surface-container-lowest">
          <div className="flex items-center justify-between border-b border-outline-variant bg-surface-container-low px-5 py-3">
            <h2 className="font-geist text-label-lg text-primary">
              Kelas {statusFilter === "all" ? "di semua payslip" : `· ${STATUS_LABEL[statusFilter] ?? statusFilter}`}
            </h2>
            <span className="font-inter text-label-sm text-text-muted">{kelasRingkas.length} kelas</span>
          </div>
          <div className="flex flex-col divide-y divide-outline-variant/60">
            {kelasRingkas.map((k) => (
              <button
                key={k.id}
                type="button"
                onClick={() => setKelasFilter(kelasFilter === k.id ? "all" : k.id)}
                className={`flex items-center justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-surface-container-low ${
                  kelasFilter === k.id ? "bg-surface-container-low" : ""
                }`}
              >
                <div className="min-w-0">
                  <p className="truncate font-inter text-body-sm text-on-surface-variant">{k.nama}</p>
                  <p className="truncate font-inter text-label-sm text-text-muted">
                    {Array.from(k.trainer).join(", ")} &middot; {k.payslipIds.size} payslip &middot; {k.sesi} sesi
                  </p>
                </div>
                <span className="whitespace-nowrap font-geist text-label-md text-primary tabular-nums">
                  {formatRupiah(k.total)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Filter pengiriman + toggle riwayat */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-geist text-label-sm text-text-muted">Pengiriman:</span>
        {(
          [
            { key: "all", label: "Semua" },
            { key: "sudah", label: "Sudah dikirim" },
            { key: "belum", label: "Belum dikirim" },
          ] as const
        ).map((opt) => (
          <button
            key={opt.key}
            type="button"
            onClick={() => setKirimFilter(opt.key)}
            className={
              kirimFilter === opt.key
                ? "rounded-lg bg-primary px-4 py-2 font-geist text-label-sm text-on-primary"
                : "rounded-lg border border-outline-variant bg-surface px-4 py-2 font-geist text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container"
            }
          >
            {opt.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setShowRiwayat((v) => !v)}
          className="ml-auto flex items-center gap-1.5 rounded-lg border border-outline-variant bg-surface px-4 py-2 font-geist text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container"
        >
          <span className="material-symbols-outlined text-[16px]">history</span>
          Riwayat Pengiriman ({pengirimanList.length})
        </button>
      </div>

      {showRiwayat && (
        <div className="overflow-hidden rounded-xl border border-outline-variant bg-surface-container-lowest">
          {pengirimanList.length === 0 ? (
            <p className="p-5 font-inter text-body-sm text-text-muted">
              Belum ada pengiriman payslip.
            </p>
          ) : (
            <div className="flex flex-col divide-y divide-outline-variant/60">
              {pengirimanList.map((g) => (
                <div key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <p className="font-inter text-body-sm text-on-surface-variant">
                      {g.trainerNama} &middot; {g.periode}
                      {g.metode === "manual" && (
                        <span className="ml-2 rounded-full bg-surface-container px-2 py-0.5 font-geist text-label-sm text-on-surface-variant">
                          Manual
                        </span>
                      )}
                      {g.payslipIds.length > 1 && ` (${g.payslipIds.length} payslip)`}
                    </p>
                    <p className="font-inter text-label-sm text-text-muted">
                      {g.email ?? "-"} &middot; dikirim {formatWaktu(g.createdAt)}
                      {g.status === "sukses" && ` · terkonfirmasi ${formatWaktu(g.completedAt)}`}
                    </p>
                    {g.error && (
                      <p className="font-inter text-label-sm text-error">{g.error}</p>
                    )}
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 font-geist text-label-sm ${
                      g.status === "sukses"
                        ? "bg-success/10 text-success"
                        : g.status === "gagal"
                          ? "bg-error-container/40 text-on-error-container"
                          : "bg-warning/10 text-warning"
                    }`}
                  >
                    {g.status === "sukses" ? "Terkirim" : g.status === "gagal" ? "Gagal" : "Menunggu"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Bar aksi gabungan - muncul begitu ada payslip yang dicentang buat export gabungan */}
      {exportSelection.size > 0 && (() => {
        const dipilih = payslips.filter((p) => exportSelection.has(p.id));
        const trainerIdsDipilih = new Set(dipilih.map((p) => p.trainerId));
        const beda = trainerIdsDipilih.size > 1;
        return (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-5 py-3">
            <span className="font-inter text-body-sm text-on-surface-variant">
              {dipilih.length} payslip dipilih
              {!beda && ` dari ${namaPayslip(dipilih[0])}`}
              {beda && (
                <span className="ml-2 text-error">
                  - harus dari trainer/karyawan yang sama buat digabung
                </span>
              )}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setExportSelection(new Set())}
                className="rounded-lg border border-outline-variant bg-surface px-4 py-2 font-geist text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container"
              >
                Batal pilih
              </button>
              <button
                type="button"
                onClick={openExportBatch}
                disabled={beda}
                className="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 font-geist text-label-sm text-on-primary transition-colors hover:bg-primary-container disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[16px]">output</span>
                Kirim Gabungan
              </button>
            </div>
          </div>
        );
      })()}

      {/* List payslip */}
      <div className="flex flex-col gap-stack-md">
        {loading && (
          <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-6 text-center font-inter text-body-sm text-text-muted">
            Memuat...
          </div>
        )}

        {!loading && visiblePayslips.length === 0 && (
          <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-6 text-center font-inter text-body-sm text-text-muted">
            {payslips.length === 0
              ? "Belum ada payslip. Klik \"Buat Payslip\" buat mulai."
              : "Nggak ada payslip yang cocok sama filter ini."}
          </div>
        )}

        {visiblePayslips.map((p) => (
          <div
            key={p.id}
            className="flex flex-col gap-4 rounded-xl border border-outline-variant bg-surface-container-lowest p-5 transition-shadow hover:shadow-md lg:flex-row lg:items-center lg:justify-between"
          >
            <div className="flex items-start gap-4">
              {p.status !== "draft" && p.status !== "lunas" && (
                <input
                  type="checkbox"
                  aria-label={`Pilih payslip ${namaPayslip(p)} periode ${p.periode} buat export gabungan`}
                  checked={exportSelection.has(p.id)}
                  onChange={() => toggleExportSelection(p.id)}
                  className="mt-3 h-4 w-4 shrink-0 rounded border-outline-variant text-primary focus:ring-primary"
                />
              )}
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold ${avatarClass(
                  idPayslip(p)
                )}`}
              >
                {initials(namaPayslip(p))}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-geist text-headline-sm text-primary">{namaPayslip(p)}</h3>
                  {p.tipe === "karyawan" && (
                    <span className="inline-flex items-center rounded-full bg-surface-container px-2.5 py-1 font-geist text-label-sm text-on-surface-variant">
                      {p.posisi ?? "Manual"}
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-1 font-geist text-label-sm ${STATUS_STYLE[p.status]}`}
                  >
                    {STATUS_LABEL[p.status] ?? p.status}
                  </span>
                  {p.dikirimAt && (
                    <span
                      title="Payslip sudah terkirim (email / WhatsApp)"
                      className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2.5 py-1 font-geist text-label-sm text-success"
                    >
                      <span className="material-symbols-outlined text-[14px]">mark_email_read</span>
                      Terkirim {formatWaktu(p.dikirimAt)}
                    </span>
                  )}
                </div>
                <p className="mt-1 font-inter text-body-sm text-text-muted">
                  Periode {BULAN_LABEL[p.periode.split("-")[1]] ?? p.periode.split("-")[1]}{" "}
                  {p.periode.split("-")[0]}
                  {p.tipe === "trainer" && ` · ${p.jumlahSesi} sesi`}
                </p>
                {p.tipe === "trainer" && (
                  <p className="mt-1 font-inter text-body-sm text-text-muted">
                    {Array.from(new Set(p.sesi.map((s) => s.kelasNama))).join(", ")}
                  </p>
                )}
                {(p.status === "belum_dibayar" || p.status === "terkirim") && (
                  <RekeningTransfer p={p} />
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-4">
              <div className="text-right">
                <div className="font-geist text-headline-sm text-primary">
                  {formatRupiah(p.totalFee)}
                </div>
                {p.status === "lunas" && p.paidAt && (
                  <div className="font-inter text-label-sm text-text-muted">
                    Lunas {new Date(p.paidAt).toLocaleDateString("id-ID")}
                  </div>
                )}
              </div>

              <div className="flex gap-2">
                {p.status === "draft" && (
                  <>
                    <button
                      onClick={() => openEditWizard(p)}
                      className="flex items-center gap-1.5 rounded-lg border border-outline-variant px-4 py-2 font-geist text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container"
                    >
                      <span className="material-symbols-outlined text-[16px]">edit</span>
                      Edit
                    </button>
                    <button
                      onClick={() => ubahStatus(p.id, "belum_dibayar")}
                      className="rounded-lg bg-primary px-4 py-2 font-geist text-label-sm text-on-primary transition-colors hover:bg-primary-container"
                    >
                      Finalisasi
                    </button>
                    <button
                      onClick={() => batalkan(p.id)}
                      className="rounded-lg border border-outline-variant px-4 py-2 font-geist text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container"
                    >
                      Batalkan
                    </button>
                  </>
                )}
                {p.status === "belum_dibayar" && (
                  <>
                    <span
                      title="Kirim dulu payslip ke trainer sebelum bisa ditandai lunas"
                      className="flex items-center gap-1.5 self-center font-inter text-label-sm text-text-muted"
                    >
                      <span className="material-symbols-outlined text-[16px]">info</span>
                      Belum dikirim
                    </span>
                    <button
                      onClick={() => ubahStatus(p.id, "draft")}
                      title="Balikin ke draft buat koreksi sesi"
                      className="rounded-lg border border-outline-variant px-4 py-2 font-geist text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container"
                    >
                      Batalkan Finalisasi
                    </button>
                    <button
                      onClick={() => {
                        setManualTarget(p);
                        setManualDibayar(false);
                        setManualError(null);
                      }}
                      title="Konfirmasi payslip ini sudah dikirim (dan/atau dibayar) secara manual"
                      className="flex items-center gap-1.5 rounded-lg border border-outline-variant px-4 py-2 font-geist text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container"
                    >
                      <span className="material-symbols-outlined text-[16px]">task_alt</span>
                      Konfirmasi Manual
                    </button>
                  </>
                )}
                {p.status === "terkirim" && (
                  <>
                    <button
                      onClick={() => ubahStatus(p.id, "lunas")}
                      className="flex items-center gap-1.5 rounded-lg bg-success px-4 py-2 font-geist text-label-sm text-white transition-colors hover:opacity-90"
                    >
                      <span className="material-symbols-outlined text-[16px]">check_circle</span>
                      Tandai Lunas
                    </button>
                    <button
                      onClick={() => ubahStatus(p.id, "belum_dibayar")}
                      title="Balikin ke belum dibayar kalau ada yang perlu dikoreksi setelah export"
                      className="rounded-lg border border-outline-variant px-4 py-2 font-geist text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container"
                    >
                      Batalkan Kirim
                    </button>
                  </>
                )}
                {p.status === "lunas" && (
                  <button
                    type="button"
                    disabled
                    title="Payslip sudah lunas, tidak bisa dikirim ulang"
                    className="flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-outline-variant px-4 py-2 font-geist text-label-sm text-on-surface-variant opacity-50"
                  >
                    <span className="material-symbols-outlined text-[16px]">output</span>
                    Sudah lunas
                  </button>
                )}
                {(p.status === "belum_dibayar" || p.status === "terkirim") && (
                  <button
                    onClick={() => openExport(p)}
                    title="Kirim payslip ke trainer lewat email + WhatsApp"
                    className="flex items-center gap-1.5 rounded-lg border border-outline-variant px-4 py-2 font-geist text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container"
                  >
                    <span className="material-symbols-outlined text-[16px]">output</span>
                    {p.dikirimAt ? "Kirim ulang" : "Kirim Payslip"}
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Wizard buat payslip - modal sederhana */}
      {wizardOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-on-surface/40 p-4">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-surface-container-lowest shadow-lg">
            <div className="flex items-center justify-between border-b border-outline-variant px-6 py-4">
              <h2 className="font-geist text-headline-sm text-primary">
                {wEditingId ? "Edit Payslip" : "Buat Payslip Baru"}
              </h2>
              <button
                onClick={closeWizard}
                className="rounded-full p-1.5 text-text-muted transition-colors hover:bg-surface-container"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            {/* Step indicator */}
            <div className="flex items-center gap-2 border-b border-outline-variant/60 px-6 py-3 font-geist text-label-sm text-text-muted">
              <span className={step >= 0 ? "text-primary" : ""}>1. Tipe</span>
              <span className="material-symbols-outlined text-[14px]">chevron_right</span>
              <span className={step >= 1 ? "text-primary" : ""}>
                2. {wTipe === "karyawan" ? "Karyawan" : "Trainer"}
              </span>
              {wTipe === "trainer" && (
                <>
                  <span className="material-symbols-outlined text-[14px]">chevron_right</span>
                  <span className={step >= 2 ? "text-primary" : ""}>3. Kelas</span>
                </>
              )}
              <span className="material-symbols-outlined text-[14px]">chevron_right</span>
              <span className={step >= 3 ? "text-primary" : ""}>
                {wTipe === "karyawan" ? "4. Nominal & Periode" : "4. Sesi & Periode"}
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              {/* Step 0: pilih tipe payslip */}
              {step === 0 && (
                <div className="flex flex-col gap-3">
                  <button
                    onClick={() => chooseTipe("trainer")}
                    className="flex items-center justify-between rounded-lg border border-outline-variant px-4 py-4 text-left transition-colors hover:border-primary hover:bg-neutral-light-bg"
                  >
                    <div>
                      <p className="font-geist text-label-md text-primary">Trainer</p>
                      <p className="mt-0.5 font-inter text-body-sm text-text-muted">
                        Direkap dari sesi kelas yang udah selesai diajar.
                      </p>
                    </div>
                    <span className="material-symbols-outlined text-[18px] text-outline">
                      chevron_right
                    </span>
                  </button>
                  <button
                    onClick={() => chooseTipe("manual")}
                    className="flex items-center justify-between rounded-lg border border-outline-variant px-4 py-4 text-left transition-colors hover:border-primary hover:bg-neutral-light-bg"
                  >
                    <div>
                      <p className="font-geist text-label-md text-primary">
                        Manual (tanpa kelas)
                      </p>
                      <p className="mt-0.5 font-inter text-body-sm text-text-muted">
                        Kegiatan sekali jalan, mis. private course 1 hari - isi nominal dan
                        keterangan langsung, tanpa kelas atau sheet navigator.
                      </p>
                    </div>
                    <span className="material-symbols-outlined text-[18px] text-outline">
                      chevron_right
                    </span>
                  </button>
                  <button
                    onClick={() => chooseTipe("karyawan")}
                    disabled={!karyawanList.length}
                    className="flex items-center justify-between rounded-lg border border-outline-variant px-4 py-4 text-left transition-colors hover:border-primary hover:bg-neutral-light-bg disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <div>
                      <p className="font-geist text-label-md text-primary">
                        Karyawan (non-trainer)
                      </p>
                      <p className="mt-0.5 font-inter text-body-sm text-text-muted">
                        {karyawanList.length
                          ? "Marketing, admin, dst - fee diisi manual per bulan."
                          : "Belum ada data karyawan. Tambah dulu di halaman Trainer."}
                      </p>
                    </div>
                    <span className="material-symbols-outlined text-[18px] text-outline">
                      chevron_right
                    </span>
                  </button>
                </div>
              )}

              {/* Step 1: pilih trainer atau karyawan */}
              {step === 1 && wTipe === "karyawan" && (
                <div className="flex flex-col gap-2">
                  {daftarPenerima.map((k) => (
                    <button
                      key={k.id}
                      onClick={() => pickKaryawan(k.id)}
                      className="flex items-center gap-3 rounded-lg border border-outline-variant px-4 py-3 text-left transition-colors hover:border-primary hover:bg-neutral-light-bg"
                    >
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${avatarClass(
                          k.id
                        )}`}
                      >
                        {initials(k.nama)}
                      </div>
                      <span className="flex flex-col">
                        <span className="font-inter text-body-sm text-primary">{k.nama}</span>
                        <span className="font-inter text-label-sm text-text-muted">
                          {k.posisi}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {step === 1 && wTipe === "trainer" && (
                <div className="flex flex-col gap-2">
                  {trainers.map((t) => (
                    <button
                      key={t.id}
                      onClick={() => pickTrainer(t.id)}
                      className="flex items-center gap-3 rounded-lg border border-outline-variant px-4 py-3 text-left transition-colors hover:border-primary hover:bg-neutral-light-bg"
                    >
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${avatarClass(
                          t.id
                        )}`}
                      >
                        {initials(t.nama)}
                      </div>
                      <span className="font-inter text-body-sm text-primary">{t.nama}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Step 2: pilih kelas - bisa lebih dari satu, digabung jadi 1 payslip */}
              {step === 2 && (
                <div className="flex flex-col gap-3">
                  <button
                    onClick={() => setStep(1)}
                    className="flex w-fit items-center gap-1 font-geist text-label-sm text-text-muted hover:text-primary"
                  >
                    <span className="material-symbols-outlined text-[16px]">arrow_back</span>
                    Ganti trainer ({wTrainerNama})
                  </button>
                  {kelasTrainer.length === 0 && (
                    <p className="font-inter text-body-sm text-text-muted">
                      Trainer ini belum punya kelas.
                    </p>
                  )}
                  {kelasTrainer.length > 0 && (
                    <p className="font-inter text-body-sm text-text-muted">
                      Centang satu atau beberapa kelas - kalau lebih dari satu, sesinya digabung
                      jadi satu payslip.
                    </p>
                  )}
                  <div className="flex flex-col gap-2">
                    {kelasTrainer.map((k) => (
                      <label
                        key={k.id}
                        className="flex cursor-pointer items-center gap-3 rounded-lg border border-outline-variant px-4 py-3 text-left transition-colors hover:border-primary hover:bg-neutral-light-bg"
                      >
                        <input
                          type="checkbox"
                          checked={wKelasIds.has(k.id)}
                          onChange={() => toggleKelas(k.id)}
                          className="h-4 w-4 rounded border-outline-variant text-primary focus:ring-primary"
                        />
                        <span className="font-inter text-body-sm text-primary">{k.nama}</span>
                      </label>
                    ))}
                  </div>
                  {kelasTrainer.length > 0 && (
                    <button
                      type="button"
                      onClick={lanjutKeSesi}
                      disabled={wKelasIds.size === 0}
                      className="self-start rounded-lg bg-primary px-6 py-2.5 font-geist text-label-md text-on-primary transition-colors hover:bg-primary-container disabled:opacity-50"
                    >
                      Lanjut ({wKelasIds.size} kelas dipilih)
                    </button>
                  )}
                </div>
              )}

              {/* Step 3 (karyawan): nominal fee + periode manual */}
              {step === 3 && wTipe === "karyawan" && (
                <div className="flex flex-col gap-4">
                  <button
                    onClick={() => setStep(1)}
                    className="flex w-fit items-center gap-1 font-geist text-label-sm text-text-muted hover:text-primary"
                  >
                    <span className="material-symbols-outlined text-[16px]">arrow_back</span>
                    {wManual ? "Ganti penerima" : "Ganti karyawan"} ({wKaryawanNama})
                  </button>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="w-nominal" className="font-geist text-label-sm text-text-muted">
                      Nominal fee (Rp)
                    </label>
                    <input
                      id="w-nominal"
                      type="number"
                      className={inputClass}
                      placeholder="3000000"
                      value={wNominal}
                      onChange={(e) => setWNominal(e.target.value)}
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    <span className="font-geist text-label-sm text-text-muted">
                      Periode payslip (bulan fee ini)
                    </span>
                    <div className="flex gap-2">
                      <select
                        className={inputClass}
                        value={wBulan}
                        onChange={(e) => setWBulan(e.target.value)}
                      >
                        {BULAN.map((b) => (
                          <option key={b} value={b}>
                            {BULAN_LABEL[b]}
                          </option>
                        ))}
                      </select>
                      <select
                        className={inputClass}
                        value={wTahun}
                        onChange={(e) => setWTahun(e.target.value)}
                      >
                        {[currentYear() - 1, currentYear(), currentYear() + 1].map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="w-deskripsi" className="font-geist text-label-sm text-text-muted">
                      {wManual ? "Keterangan kegiatan di PDF (wajib)" : "Deskripsi tambahan di PDF (opsional)"}
                    </label>
                    <textarea
                      id="w-deskripsi"
                      rows={2}
                      maxLength={500}
                      className={inputClass}
                      placeholder={
                        wManual
                          ? "Mis. Mengajar Private Course Python (4 jam), 3 November 2026"
                          : "Mis. Termasuk 1 sesi pengganti tanggal 12 November"
                      }
                      value={wDeskripsi}
                      onChange={(e) => setWDeskripsi(e.target.value)}
                    />
                    <span className="font-inter text-label-sm text-text-muted">
                      Kosong = pakai deskripsi otomatis. Kalau diisi, ditambahkan setelah deskripsi otomatis.
                    </span>
                  </div>

                  {wMsg && <p className="font-inter text-body-sm text-error">{wMsg}</p>}
                </div>
              )}

              {/* Step 3 (trainer): centang sesi + pilih periode */}
              {step === 3 && wTipe === "trainer" && (
                <div className="flex flex-col gap-4">
                  <button
                    onClick={() => setStep(2)}
                    className="flex w-fit items-center gap-1 font-geist text-label-sm text-text-muted hover:text-primary"
                  >
                    <span className="material-symbols-outlined text-[16px]">arrow_back</span>
                    Ganti kelas ({wKelasNamaGabungan})
                  </button>

                  {wSesiLoading && (
                    <p className="font-inter text-body-sm text-text-muted">Memuat sesi...</p>
                  )}
                  {!wSesiLoading && wSesiDetail.length === 0 && (
                    <p className="font-inter text-body-sm text-text-muted">
                      Belum ada sesi selesai di kelas ini.
                    </p>
                  )}

                  {/* Pilih banyak sekaligus - ngetik range jauh lebih cepat
                      daripada nyentang 30+ sesi satu-satu. Cuma muncul kalau
                      1 kelas dipilih - nomor pertemuan bisa collide antar
                      kelas kalau digabung, jadi range gak masuk akal dipakai. */}
                  {!wSesiLoading && wSesiDetail.length > 0 && (
                    <div className="flex flex-col gap-2 rounded-lg border border-outline-variant bg-surface-container-low p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {wKelasIds.size === 1 && (
                          <>
                            <label
                              htmlFor="range-sesi"
                              className="font-geist text-label-sm text-text-muted"
                            >
                              Pilih range:
                            </label>
                            <input
                              id="range-sesi"
                              className={`${inputClass} w-40`}
                              placeholder="mis. 1-33"
                              value={wRangeInput}
                              onChange={(e) => {
                                setWRangeInput(e.target.value);
                                setWRangeMsg(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  pilihRange();
                                }
                              }}
                            />
                            <button
                              type="button"
                              onClick={pilihRange}
                              disabled={!wRangeInput.trim()}
                              className="rounded-lg bg-primary px-4 py-2 font-geist text-label-sm text-on-primary transition-colors hover:bg-primary-container disabled:opacity-50"
                            >
                              Centang
                            </button>
                            <span className="text-outline-variant">|</span>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={pilihSemua}
                          className="rounded-lg border border-outline-variant bg-surface px-3 py-2 font-geist text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container"
                        >
                          Pilih Semua
                        </button>
                        <button
                          type="button"
                          onClick={bersihkanPilihan}
                          disabled={wChecked.size === 0}
                          className="rounded-lg border border-outline-variant bg-surface px-3 py-2 font-geist text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container disabled:opacity-50"
                        >
                          Bersihkan
                        </button>
                      </div>
                      {wRangeMsg && (
                        <p className="font-inter text-label-sm text-text-muted">{wRangeMsg}</p>
                      )}
                    </div>
                  )}

                  {!wSesiLoading && wSesiDetail.length > 0 && (
                    <div className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-lg border border-outline-variant">
                      {wSesiDetail.map((s) => {
                        // Sesi yang nempel di payslip yang LAGI DIEDIT ini
                        // sendiri boleh dicentang/lepas bebas - cuma sesi
                        // yang kepakai payslip LAIN yang beneran di-lock.
                        const locked = s.sudahDiPayslip && s.payslipId !== wEditingId;
                        return (
                          <label
                            key={s.sesiId}
                            className={`flex items-center gap-3 border-b border-outline-variant/40 px-4 py-2.5 last:border-b-0 ${
                              locked
                                ? "cursor-not-allowed opacity-50"
                                : "cursor-pointer hover:bg-neutral-light-bg"
                            }`}
                          >
                            <input
                              type="checkbox"
                              disabled={locked}
                              checked={wChecked.has(s.sesiId)}
                              onChange={() => toggleChecked(s.sesiId)}
                              className="h-4 w-4 rounded border-outline-variant text-primary focus:ring-primary"
                            />
                            <span className="w-16 shrink-0 font-geist text-label-sm text-text-muted">
                              Sesi {s.pertemuanKe}
                            </span>
                            <span className="flex-1 truncate font-inter text-body-sm text-on-surface-variant">
                              {wKelasIds.size > 1 && (
                                <span className="mr-1.5 rounded-full bg-surface-container px-2 py-0.5 font-geist text-label-sm text-text-muted">
                                  {s.kelasNama}
                                </span>
                              )}
                              {s.materi ?? "-"}
                            </span>
                            <span className="w-24 shrink-0 text-right font-inter text-body-sm text-primary">
                              {formatRupiah(s.ratePerSesi)}
                            </span>
                            {locked && (
                              <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 font-geist text-label-sm text-primary">
                                {s.payslipPeriode}
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex flex-col gap-2">
                    <span className="font-geist text-label-sm text-text-muted">
                      Periode payslip
                    </span>
                    <div className="flex gap-2">
                      <select
                        className={inputClass}
                        value={wBulan}
                        onChange={(e) => setWBulan(e.target.value)}
                      >
                        {BULAN.map((b) => (
                          <option key={b} value={b}>
                            {BULAN_LABEL[b]}
                          </option>
                        ))}
                      </select>
                      <select
                        className={inputClass}
                        value={wTahun}
                        onChange={(e) => setWTahun(e.target.value)}
                      >
                        {[currentYear() - 1, currentYear(), currentYear() + 1].map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="w-deskripsi" className="font-geist text-label-sm text-text-muted">
                      Deskripsi tambahan di PDF (opsional)
                    </label>
                    <textarea
                      id="w-deskripsi"
                      rows={2}
                      maxLength={500}
                      className={inputClass}
                      placeholder="Mis. Termasuk 1 sesi pengganti tanggal 12 November"
                      value={wDeskripsi}
                      onChange={(e) => setWDeskripsi(e.target.value)}
                    />
                    <span className="font-inter text-label-sm text-text-muted">
                      Kosong = pakai deskripsi otomatis. Kalau diisi, ditambahkan setelah deskripsi otomatis.
                    </span>
                  </div>

                  {wMsg && <p className="font-inter text-body-sm text-error">{wMsg}</p>}
                </div>
              )}
            </div>

            {step === 3 && wTipe === "karyawan" && (
              <div className="flex items-center justify-between border-t border-outline-variant px-6 py-4">
                <span className="font-inter text-body-sm text-text-muted">
                  {wNominal && Number(wNominal) > 0
                    ? `Nominal ${formatRupiah(Number(wNominal))}`
                    : "Isi nominal fee dulu"}
                </span>
                <button
                  onClick={simpanPayslip}
                  disabled={wCreating || !wNominal || Number(wNominal) <= 0 || (wManual && !wDeskripsi.trim())}
                  className="flex items-center gap-2 rounded-lg bg-primary px-6 py-2.5 font-geist text-label-md text-on-primary shadow-sm transition-colors hover:bg-primary-container disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[18px]">receipt_long</span>
                  {wCreating ? "Menyimpan..." : wEditingId ? "Simpan Perubahan" : "Buat Payslip"}
                </button>
              </div>
            )}

            {step === 3 && wTipe === "trainer" && (
              <div className="flex items-center justify-between border-t border-outline-variant px-6 py-4">
                <span className="font-inter text-body-sm text-text-muted">
                  {wChecked.size > 0
                    ? `${wChecked.size} sesi dipilih · ${formatRupiah(wCheckedTotal)}`
                    : "Belum ada sesi dipilih"}
                </span>
                <button
                  onClick={simpanPayslip}
                  disabled={wCreating || wChecked.size === 0}
                  className="flex items-center gap-2 rounded-lg bg-primary px-6 py-2.5 font-geist text-label-md text-on-primary shadow-sm transition-colors hover:bg-primary-container disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[18px]">receipt_long</span>
                  {wCreating ? "Menyimpan..." : wEditingId ? "Simpan Perubahan" : "Buat Payslip"}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal konfirmasi manual */}
      {manualTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-on-surface/40 p-4">
          <div className="flex w-full max-w-md flex-col overflow-hidden rounded-xl bg-surface-container-lowest shadow-lg">
            <div className="flex items-center justify-between border-b border-outline-variant px-6 py-4">
              <h2 className="font-geist text-headline-sm text-primary">Konfirmasi Manual</h2>
              <button
                onClick={() => setManualTarget(null)}
                className="rounded-full p-1.5 text-text-muted transition-colors hover:bg-surface-container"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <div className="flex flex-col gap-stack-md p-6">
              <p className="font-inter text-body-sm text-on-surface-variant">
                Payslip <strong>{namaPayslip(manualTarget)}</strong> &middot; periode{" "}
                {manualTarget.periode} &middot; {formatRupiah(manualTarget.totalFee)}
              </p>
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-outline-variant p-3">
                <input
                  type="radio"
                  name="manual-opsi"
                  checked={!manualDibayar}
                  onChange={() => setManualDibayar(false)}
                  className="mt-1"
                />
                <span className="font-inter text-body-sm text-on-surface-variant">
                  <strong>Sudah dikirim</strong> ke trainer (manual) &mdash; status jadi
                  &quot;Menunggu Transfer&quot;.
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-outline-variant p-3">
                <input
                  type="radio"
                  name="manual-opsi"
                  checked={manualDibayar}
                  onChange={() => setManualDibayar(true)}
                  className="mt-1"
                />
                <span className="font-inter text-body-sm text-on-surface-variant">
                  <strong>Sudah dikirim dan sudah dibayar</strong> &mdash; status langsung
                  &quot;Lunas&quot;.
                </span>
              </label>
              <p className="font-inter text-label-sm text-text-muted">
                Tercatat di Riwayat Pengiriman sebagai pengiriman manual.
              </p>
              {manualError && (
                <p className="rounded-lg border border-error-container bg-error-container/40 p-3 font-inter text-body-sm text-on-error-container">
                  {manualError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setManualTarget(null)}
                  className="rounded-lg border border-outline-variant px-4 py-2 font-geist text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={konfirmasiManual}
                  disabled={manualSaving}
                  className="rounded-lg bg-primary px-5 py-2 font-geist text-label-md text-on-primary transition-colors hover:bg-primary-container disabled:opacity-50"
                >
                  {manualSaving ? "Menyimpan..." : "Konfirmasi"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal export ke format n8n */}
      {exportTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-on-surface/40 p-4">
          <div className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-xl bg-surface-container-lowest shadow-lg">
            <div className="flex items-center justify-between border-b border-outline-variant px-6 py-4">
              <h2 className="font-geist text-headline-sm text-primary">
                Kirim Payslip &mdash; {exportTarget.label}
                {exportTarget.ids.length > 1 && ` (${exportTarget.ids.length} payslip digabung)`}
              </h2>
              <button
                onClick={() => setExportTarget(null)}
                className="rounded-full p-1.5 text-text-muted transition-colors hover:bg-surface-container"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              <div className="flex flex-col gap-stack-md">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="export-jadwal"
                    className="font-geist text-label-sm text-text-muted"
                  >
                    Jadwal pembayaran (estimasi tanggal transfer)
                  </label>
                  <input
                    id="export-jadwal"
                    type="date"
                    className={inputClass}
                    value={exportJadwal}
                    onChange={(e) => setExportJadwal(e.target.value)}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="export-wa" className="font-geist text-label-sm text-text-muted">
                    Nomor WhatsApp penerima
                    {!exportNoWa && " (belum ada - isi manual, otomatis disimpan ke data trainer)"}
                  </label>
                  <input
                    id="export-wa"
                    type="tel"
                    placeholder="08xxxxxxxxxx"
                    className={inputClass}
                    value={exportNoWa}
                    onChange={(e) => setExportNoWa(e.target.value)}
                  />
                </div>

                <button
                  type="button"
                  onClick={kirimKeN8n}
                  disabled={exportSaving || !exportJadwal || exportSent}
                  className="self-start rounded-lg bg-primary px-5 py-2 font-geist text-label-md text-on-primary transition-colors hover:bg-primary-container disabled:opacity-50"
                >
                  {exportSaving ? "Mengirim..." : "Kirim Email + WA"}
                </button>
                <button
                  type="button"
                  onClick={lihatPdf}
                  disabled={!exportJadwal}
                  className="self-start rounded-lg border border-outline-variant px-4 py-2 font-geist text-label-sm text-primary transition-colors hover:bg-surface-container disabled:opacity-50"
                >
                  Lihat PDF dulu
                </button>

                <div className="flex flex-col gap-1.5 rounded-lg border border-outline-variant bg-surface-container-low p-3">
                  <label htmlFor="test-email" className="font-geist text-label-sm text-text-muted">
                    Tes dulu ke email / WA sendiri (gak dicatat, status payslip gak berubah)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="test-email"
                      type="email"
                      placeholder="emailkamu@gmail.com"
                      className={inputClass}
                      value={testEmail}
                      onChange={(e) => setTestEmail(e.target.value)}
                    />
                    <input
                      type="tel"
                      placeholder="08xx (opsional)"
                      className={inputClass}
                      value={testWa}
                      onChange={(e) => setTestWa(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={kirimTes}
                      disabled={exportSaving || !exportJadwal || (!testEmail && !testWa)}
                      className="whitespace-nowrap rounded-lg border border-outline-variant bg-surface px-4 py-2 font-geist text-label-sm text-primary transition-colors hover:bg-surface-container disabled:opacity-50"
                    >
                      {exportSaving ? "Mengirim..." : "Kirim tes"}
                    </button>
                  </div>
                  {testMsg && (
                    <p className={`font-inter text-label-sm ${testMsg.ok ? "text-success" : "text-error"}`}>
                      {testMsg.text}
                    </p>
                  )}
                </div>

                {exportError && (
                  <p className="rounded-lg border border-error-container bg-error-container/40 p-3 font-inter text-body-sm text-on-error-container">
                    {exportError}
                  </p>
                )}

                {exportSent && (
                  <p className="rounded-lg border border-success/30 bg-success/10 p-3 font-inter text-body-sm text-success">
                    Payslip terkirim: {exportInfo}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
