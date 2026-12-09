import { PDFDocument, PDFFont, PDFPage, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { ExportPayload } from "@/lib/payslipExport";
import {
  PAYSLIP_LOGO_PNG,
  RUBIK_BOLD_WOFF,
  RUBIK_REGULAR_WOFF,
} from "@/lib/payslipAssets";

// PDF payslip dibikin langsung di aplikasi, meniru template Google Slides
// lama. Header/footer digambar sebagai vektor (tajam di zoom berapa pun),
// logo PNG resolusi tinggi, font Rubik. Koordinat di
// bawah dalam point A4 (595 x 842), diukur dari ATAS halaman lalu dibalik
// ke sistem pdf-lib (origin kiri-bawah) lewat helper `y()`.

const NAVY = rgb(2 / 255, 48 / 255, 71 / 255);
const ORANGE = rgb(1, 84 / 255, 0);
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

/** Poligon terisi; titik dalam koordinat dari ATAS halaman. */
function poly(page: PDFPage, pts: [number, number][], color = NAVY) {
  const d = pts.map(([x, t], i) => `${i ? "L" : "M"} ${x} ${t}`).join(" ") + " Z";
  // drawSvgPath: origin di (0, PAGE_H) dan sumbu y ke bawah - pas sama "dari atas".
  page.drawSvgPath(d, { x: 0, y: PAGE_H, color, borderWidth: 0 });
}

function gambarHeaderFooter(page: PDFPage) {
  // Header
  poly(page, [[0, 0], [352.8, 0], [352.8, 64.6], [0, 64.6]]);
  poly(page, [[352.8, 0], [PAGE_W, 0], [PAGE_W, 41.3], [587.4, 50.7], [352.8, 50.7]]);
  poly(page, [[352.8, 50.7], [446.7, 50.7], [442.2, 64.6], [352.8, 64.6]], ORANGE);
  page.drawCircle({ x: 451.5, y: y(56.3), size: 2.3, color: NAVY });
  page.drawLine({ start: { x: 455, y: y(56.3) }, end: { x: 592, y: y(56.3) }, thickness: 0.9, color: NAVY });
  page.drawLine({ start: { x: 592, y: y(56.3) }, end: { x: PAGE_W, y: y(48) }, thickness: 0.9, color: NAVY });
  // Lingkaran logo: piringan putih, cincin navy
  page.drawCircle({ x: 83, y: y(63.8), size: 64.6, color: WHITE });
  page.drawCircle({ x: 83, y: y(63.8), size: 55.6, borderColor: NAVY, borderWidth: 4, color: WHITE });

  // Footer
  poly(page, [[0, 783.7], [358.5, 783.7], [313.4, 823.9], [0, 823.9]]);
  poly(page, [[0, 823.9], [313.4, 823.9], [332.2, 807.8], [476.7, 807.8], [435.4, PAGE_H], [0, PAGE_H]], ORANGE);
  poly(page, [[435.4, PAGE_H], [502.2, 787.5], [524.7, 787.5], [PAGE_W, 731.2], [PAGE_W, PAGE_H]]);
}

export async function buatPayslipPdf(data: ExportPayload): Promise<Uint8Array> {
  const items: Item[] = JSON.parse(data.items_json);
  const doc = await PDFDocument.create();
  doc.setTitle(`${data.nama} - Pra-Payment Payslip - ${data.periode}`);
  doc.setAuthor("Intelligo ID");

  const page = doc.addPage([PAGE_W, PAGE_H]);
  doc.registerFontkit(fontkit);
  const reg = await doc.embedFont(base64KeBytes(RUBIK_REGULAR_WOFF), { subset: true });
  const bold = await doc.embedFont(base64KeBytes(RUBIK_BOLD_WOFF), { subset: true });

  gambarHeaderFooter(page);
  const logo = await doc.embedPng(base64KeBytes(PAYSLIP_LOGO_PNG));
  const lw = 66;
  const lh = (lw * logo.height) / logo.width;
  page.drawImage(logo, { x: 83 - lw / 2, y: y(63.8) - lh / 2, width: lw, height: lh });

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
    "Jika ada ketidaksesuaian data (jumlah sesi, nominal, atau data rekening), mohon konfirmasi maksimal 1x24 jam setelah dokumen ini diterima. Konfirmasi wajib melalui balasan email.",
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
