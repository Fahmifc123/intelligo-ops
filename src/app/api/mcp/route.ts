import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { buatMcpServer } from "@/lib/mcpServer";
import { opsTools } from "@/lib/opsTools";
import { opsToolsData } from "@/lib/opsToolsData";

export const maxDuration = 60; // tool kirim_payslip nunggu SMTP/WA

// Endpoint MCP "Intelligo Ops" (Streamable HTTP, balasan JSON biasa).
// Dipasang di claude.ai sebagai custom connector dengan header
//   Authorization: Bearer <OPS_MCP_TOKEN>   (atau X-Auth-Token: <OPS_MCP_TOKEN>)
// proxy.ts ngebiarin path ini lewat tanpa cookie login, JADI pengecekan token
// di bawah ini satu-satunya gerbangnya: fail-closed (token kosong / terlalu
// pendek = semua ditolak) dan dibandingin konstan-waktu.
function sama(given: string, expected: string): boolean {
  const g = Buffer.from(given);
  const e = Buffer.from(expected);
  return g.length === e.length && timingSafeEqual(g, e);
}

// Dua bentuk yang diterima (form connector claude.ai kadang cuma nyediain
// nama header preset seperti "x-auth-token"):
//   Authorization: Bearer <token>
//   X-Auth-Token: <token>
function tokenValid(req: NextRequest): boolean {
  const token = process.env.OPS_MCP_TOKEN;
  if (!token || token.length < 32) return false;
  return (
    sama(req.headers.get("authorization") ?? "", `Bearer ${token}`) ||
    sama(req.headers.get("x-auth-token") ?? "", token)
  );
}

const server = buatMcpServer(
  {
    name: "intelligo-ops",
    version: "1.0.0",
    instructions:
      "Tool untuk mengelola Intelligo Ops: kelas, sesi, trainer, rekap fee, sync navigator, dan payslip trainer. " +
      "Aksi yang menghapus atau tidak bisa ditarik (kirim_payslip, tandai_lunas, hapus_*, sync semua kelas, konfirmasi_manual_payslip) " +
      "WAJIB dua langkah: panggil tanpa 'konfirmasi' untuk preview, tampilkan ringkasannya ke user, dan jalankan dengan " +
      "konfirmasi=true HANYA setelah user menyetujui secara eksplisit di chat. Jangan menebak id; ambil dari list_*. " +
      "Periode payslip = bulan sesi terakhir (YYYY-MM).",
  },
  [...opsTools, ...opsToolsData]
);

export async function POST(req: NextRequest) {
  if (!tokenValid(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const body = await req.json().catch(() => undefined);
  if (body === undefined) {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON tidak valid" } },
      { status: 400 }
    );
  }
  const hasil = await server.proses(body);
  // Notifikasi (mis. notifications/initialized) -> 202 tanpa isi.
  if (hasil === null) return new NextResponse(null, { status: 202 });
  return NextResponse.json(hasil);
}

// Streaming server->klien (SSE) gak kita sediakan - itu opsional di spec.
export function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}
