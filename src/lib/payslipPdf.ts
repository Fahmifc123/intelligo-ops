import { PDFDocument, PDFFont, StandardFonts, rgb } from "pdf-lib";
import type { ExportPayload } from "@/lib/payslipExport";
import { PAYSLIP_BG_JPG, PAYSLIP_LOGO_PNG } from "@/lib/payslipAssets";

// PDF payslip dibikin langsung di aplikasi, meniru template Google Slides
// lama (background + logo diambil dari PDF template itu). Koordinat di
// bawah dalam point A4 (595 x 842), diukur dari ATAS halaman lalu dibalik
// ke sistem pdf-lib (origin kiri-bawah) lewat helper `y()`.

const NAVY = rgb(2 / 255, 48 / 255, 71 / 255);
const WHITE = rgb(1, 1, 1);
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const y = (top: number) => PAGE_H - top;

type Item = { program: string; detail: string; jumlah_sesi: number; fee_per_sesi: number };

/**
 * Decode base64 ke Uint8Array mandiri (offset 0). Sengaja gak pakai
 * Buffer.from(...) langsung: di bundle produksi, Buffer bisa nunjuk ke
 * potongan memory bersama dan pdf-lib salah baca header JPEG/PNG-nya.
 */
function base64KeBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function formatRp(n: number): string {
  return "Rp" + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** Font standar PDF cuma WinAnsi - karakter di luar itu diganti biar gak crash. */
function aman(font: PDFFont, s: string): string {
  return Array.from(s)
    .map((ch) => {
      try {
        font.encodeText(ch);
        return ch;
      } catch {
        return "?";
      }
    })
    .join("");
}

function wrap(font: PDFFont, text: string, size: number, maxW: number): string[] {
  const words = aman(font, text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(test, size) <= maxW || !line) line = test;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

export async function buatPayslipPdf(data: ExportPayload): Promise<Uint8Array> {
  const items: Item[] = JSON.parse(data.items_json);
  const doc = await PDFDocument.create();
  doc.setTitle(`${data.nama} - Pra-Payment Payslip - ${data.periode}`);
  doc.setAuthor("Intelligo ID");

  const page = doc.addPage([PAGE_W, PAGE_H]);
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const bg = await doc.embedJpg(base64KeBytes(PAYSLIP_BG_JPG));
  page.drawImage(bg, { x: 0, y: 0, width: PAGE_W, height: PAGE_H });
  const logo = await doc.embedPng(base64KeBytes(PAYSLIP_LOGO_PNG));
  const d = 108;
  page.drawImage(logo, { x: 84 - d / 2, y: y(62) - d / 2, width: d, height: d });

  const text = (s: string, x: number, top: number, size: number, font = reg, color = NAVY) =>
    page.drawText(aman(font, s), { x, y: y(top), size, font, color });

  // Judul
  text("Pre-Payment Payslip", 150, 103, 23, bold);
  text("Intelligo ID", 150, 131, 23, bold);

  // Periode & jadwal
  const LX = 63;
  const VX = 278;
  text("Periode", LX, 170, 13.5, bold);
  text(`: ${data.periode}`, VX, 170, 13.5, bold);
  text("Jadwal Pembayaran (Estimasi)", LX, 188, 13.5);
  text(`: ${data.jadwal_pembayaran}`, VX, 188, 13.5);

  // Data penerima
  text("Data Penerima", LX, 227, 11.5, bold);
  const rows: [string, string, boolean][] = [
    ["Nama", data.nama ?? "-", true],
    ["Nomor Rekening", data.nomor_rekening ?? "-", false],
    ["Bank", data.bank ?? "-", false],
    ["Nama Pemilik Rekening", data.nama_pemilik_rekening ?? "-", false],
  ];
  rows.forEach(([label, val, isBold], i) => {
    const top = 246 + i * 19;
    text(label, LX, top, 11.5, isBold ? bold : reg);
    text(`: ${val}`, VX, top, 11.5, isBold ? bold : reg);
  });

  // Rincian pembayaran
  text("Rincian Pembayaran", LX, 347, 13, bold);
  const ulW = bold.widthOfTextAtSize("Rincian Pembayaran", 13);
  page.drawLine({ start: { x: LX, y: y(350) }, end: { x: LX + ulW, y: y(350) }, thickness: 1, color: NAVY });

  const cols = [62.5, 178.4, 341.4, 397.5, 471.6, 556.6];
  const pad = 6;
  let top = 368;
  const headers = [
    "Program / Kelas / Tanggung Jawab",
    "Detail Kegiatan / Deskripsi",
    "Jumlah Sesi / Bulan",
    "Fee per Sesi / Bulan",
    "Subtotal",
  ];
  const headH = 55;
  page.drawRectangle({ x: cols[0], y: y(top + headH), width: cols[5] - cols[0], height: headH, color: NAVY });
  headers.forEach((h, c) => {
    const w = cols[c + 1] - cols[c] - pad * 2;
    const lines = wrap(bold, h, 9, w);
    const startTop = top + headH / 2 - (lines.length * 11) / 2 + 8;
    lines.forEach((ln, i) => {
      const lw = bold.widthOfTextAtSize(ln, 9);
      const x = cols[c] + (cols[c + 1] - cols[c] - lw) / 2;
      text(ln, x, startTop + i * 11, 9, bold, WHITE);
    });
  });
  top += headH;

  let total = 0;
  for (const it of items) {
    const subtotal = Math.round(it.jumlah_sesi * it.fee_per_sesi);
    total += subtotal;
    const cells = [it.program, it.detail, String(it.jumlah_sesi), formatRp(it.fee_per_sesi), formatRp(subtotal)];
    const wrapped = cells.map((cel, c) => wrap(reg, cel, 9.5, cols[c + 1] - cols[c] - pad * 2));
    const rowH = Math.max(39, Math.max(...wrapped.map((l) => l.length)) * 12 + 16);
    page.drawRectangle({
      x: cols[0],
      y: y(top + rowH),
      width: cols[5] - cols[0],
      height: rowH,
      borderColor: NAVY,
      borderWidth: 0.8,
    });
    for (let c = 1; c < 5; c++) {
      page.drawLine({ start: { x: cols[c], y: y(top) }, end: { x: cols[c], y: y(top + rowH) }, thickness: 0.8, color: NAVY });
    }
    wrapped.forEach((lines, c) =>
      lines.forEach((ln, i) => text(ln, cols[c] + pad, top + 16 + i * 12, 9.5))
    );
    top += rowH;
  }

  // Total & catatan - di bawah tabel, minimal di posisi template.
  const totalTop = Math.max(top + 30, 658);
  text(`Total Pembayaran: ${formatRp(total)}`, LX + 1, totalTop, 12, bold);
  text("Catatan", LX, totalTop + 26, 11, bold);
  const notes = [
    "Pembayaran fee akan dilakukan pada akhir bulan yang berjalan atau awal bulan setelah bulan yang berjalan.",
    "Jika ada ketidaksesuaian data (jumlah sesi, nominal, atau data rekening), mohon konfirmasi maksimal 1x24 jam setelah dokumen ini diterima. Konfirmasi melalui WA.",
  ];
  let nt = totalTop + 42;
  for (const n of notes) {
    text("•", LX + 14, nt, 11);
    for (const ln of wrap(reg, n, 10.5, 440)) {
      text(ln, LX + 36, nt, 10.5);
      nt += 14;
    }
  }

  return doc.save();
}
