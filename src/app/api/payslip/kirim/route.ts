import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { payslip, payslipPengiriman, trainer } from "@/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { buildExportPayload } from "@/lib/payslipExport";
import { buatPayslipPdf } from "@/lib/payslipPdf";
import { kirimEmail, kirimWa } from "@/lib/kirimPayslip";
import { selesaikanPengiriman } from "@/lib/payslipPengiriman";

export const maxDuration = 60;

// POST /api/payslip/kirim
//   { ids: string[], jadwalPembayaran?: "YYYY-MM-DD", testEmail?: string, testWa?: string }
// Pengganti send-n8n: bikin PDF di aplikasi, kirim email (SMTP) + WhatsApp
// (WAHA). Dianggap terkirim kalau minimal satu kanal berhasil; hasil tiap
// kanal dicatat di riwayat. Mode tes (testEmail/testWa) kirim ke alamat
// tes aja - gak dicatat & status payslip gak berubah.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const ids: string[] = Array.isArray(body?.ids) ? body.ids.filter(Boolean) : [];
  if (ids.length === 0) return NextResponse.json({ error: "ids wajib diisi" }, { status: 400 });

  const isTes = body.testEmail !== undefined || body.testWa !== undefined;

  // Payslip yang sudah lunas tidak boleh dikirim ulang (kirim sungguhan).
  // Kirim tes ke alamat sendiri tetap boleh karena tidak mencatat apa pun.
  if (!isTes) {
    const lunas = await db
      .select({ id: payslip.id })
      .from(payslip)
      .where(and(inArray(payslip.id, ids), eq(payslip.status, "lunas")));
    if (lunas.length > 0) {
      return NextResponse.json(
        { error: `${lunas.length} payslip yang dipilih sudah lunas dan tidak bisa dikirim ulang.` },
        { status: 409 }
      );
    }
  }

  if (body.jadwalPembayaran) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.jadwalPembayaran)) {
      return NextResponse.json({ error: "jadwalPembayaran harus YYYY-MM-DD" }, { status: 400 });
    }
    await db
      .update(payslip)
      .set({ jadwalPembayaran: body.jadwalPembayaran })
      .where(inArray(payslip.id, ids));
  }

  const built = await buildExportPayload(ids);
  if (!built.ok) return NextResponse.json({ error: built.error }, { status: built.status });
  const { data } = built;
  const pdf = await buatPayslipPdf(data);

  if (isTes) {
    const hasil = [];
    if (body.testEmail) hasil.push(await kirimEmail(data, pdf, String(body.testEmail).trim()));
    if (body.testWa) hasil.push(await kirimWa(data, pdf, String(body.testWa)));
    const ok = hasil.some((h) => h.ok);
    return NextResponse.json(
      { test: true, ok, hasil, ...(ok ? {} : { error: hasil.map((h) => h.info).join(" | ") }) },
      { status: ok ? 200 : 502 }
    );
  }

  // Nomor WA boleh diketik manual di modal - disimpan ke data trainer biar
  // pengiriman berikutnya gak perlu isi lagi.
  if (typeof body.noWa === "string" && body.noWa.trim()) {
    await db.update(trainer).set({ noWa: body.noWa.trim() }).where(eq(trainer.id, built.trainerId));
  }
  const [t] = await db.select({ noWa: trainer.noWa }).from(trainer).where(eq(trainer.id, built.trainerId));

  const [pengiriman] = await db
    .insert(payslipPengiriman)
    .values({
      trainerId: built.trainerId,
      trainerNama: data.nama ?? "-",
      email: data.email || null,
      periode: data.periode,
      payslipIds: JSON.stringify(ids),
      metode: "email_wa",
    })
    .returning();

  const email = await kirimEmail(data, pdf, data.email);
  const wa = await kirimWa(data, pdf, t?.noWa ?? null);
  const ringkasan = `${email.info} | ${wa.info}`;

  if (email.ok || wa.ok) {
    await selesaikanPengiriman(pengiriman.id, "sukses");
    // Catatan kanal yang gagal tetap disimpan biar keliatan di riwayat.
    if (!email.ok || !wa.ok) {
      await db.update(payslipPengiriman).set({ error: ringkasan }).where(eq(payslipPengiriman.id, pengiriman.id));
    }
    return NextResponse.json({ ok: true, email, wa });
  }
  await selesaikanPengiriman(pengiriman.id, "gagal", ringkasan);
  return NextResponse.json({ error: ringkasan, email, wa }, { status: 502 });
}
