import nodemailer from "nodemailer";
import type { ExportPayload } from "@/lib/payslipExport";

// Pengiriman payslip langsung dari aplikasi (pengganti workflow n8n):
//   - Email lewat SMTP mailbox Intelligo (mis. learning@intelligo.id)
//   - WhatsApp lewat WAHA (WhatsApp HTTP API)
// Semua konfigurasi dari env:
//   SMTP_HOST, SMTP_PORT (default 465), SMTP_USER, SMTP_PASS, SMTP_FROM (opsional)
//   FONNTE_TOKEN (kalau diisi, WA lewat Fonnte), atau
//   WAHA_URL, WAHA_API_KEY, WAHA_SESSION (default "default") sebagai cadangan

export type HasilKanal = { ok: boolean; info: string };

export function namaFilePayslip(data: ExportPayload): string {
  return `${data.nama} - Pra-Payment Payslip - ${data.periode}.pdf`.replace(/[\\/:*?"<>|]/g, "-");
}

/** "0812-3456" / "+62 812..." / "812..." -> "62812..." */
export function normalisasiNoWa(no: string): string | null {
  let d = no.replace(/\D/g, "");
  if (d.startsWith("0")) d = "62" + d.slice(1);
  else if (d.startsWith("8")) d = "62" + d;
  return d.length >= 10 ? d : null;
}

function htmlEmail(data: ExportPayload): string {
  const esc = (s: string | null) =>
    String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return `<div style="font-family:'Rubik',Arial,Helvetica,sans-serif;font-size:14px;color:#023047;line-height:1.65;background-color:#F9FAFB;padding:24px;">
  <div style="max-width:620px;margin:0 auto;background-color:#FFFFFF;border-radius:10px;box-shadow:0 4px 12px rgba(2,48,71,0.08);overflow:hidden;">
    <div style="background-color:#023047;padding:20px 24px;">
      <h1 style="margin:0;font-size:18px;font-weight:600;color:#FFFFFF;letter-spacing:0.5px;">PRA-PAYMENT PAYSLIP</h1>
      <p style="margin:4px 0 0 0;font-size:13px;color:#E5E7EB;">${esc(data.periode)}</p>
    </div>
    <div style="padding:24px;">
      <p style="margin:0 0 16px 0;">Halo <strong>${esc(data.nama)}</strong>,</p>
      <p style="margin:0 0 16px 0;">Berikut kami lampirkan <strong>Pre-Payment Payslip</strong> periode <strong>${esc(data.periode)}</strong>.</p>
      <div style="background-color:#FFF3ED;border-left:4px solid #FF5400;padding:14px 16px;margin:0 0 20px 0;border-radius:6px;">
        <p style="margin:0;color:#023047;">Mohon bantuannya untuk melakukan konfirmasi kesesuaian data (<strong>jumlah sesi, nominal, dan rekening</strong>) maksimal dalam waktu <strong style="color:#FF5400;">1 × 24 jam</strong> sejak payslip ini diterima.</p>
      </div>
      <p style="margin:0 0 20px 0;">Konfirmasi <strong>wajib</strong> dilakukan dengan <strong>membalas email ini</strong> dengan <strong>"Sudah sesuai"</strong>. Kalau ada yang tidak sesuai, balas email ini dengan detail koreksinya.</p>
      <p style="margin:0 0 28px 0;">Terima kasih atas kerja sama yang telah diberikan.</p>
      <p style="margin:0;">Salam,<br /><strong style="color:#023047;">Finance Intelligo ID</strong></p>
    </div>
  </div>
</div>`;
}

export async function kirimEmail(
  data: ExportPayload,
  pdf: Uint8Array,
  to: string
): Promise<HasilKanal> {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
    return { ok: false, info: "SMTP belum dikonfigurasi (SMTP_HOST/SMTP_USER/SMTP_PASS)" };
  }
  if (!to) return { ok: false, info: "Email penerima kosong" };
  const port = Number(SMTP_PORT || 465);
  try {
    const transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
    });
    await transporter.sendMail({
      from: SMTP_FROM || `Finance Intelligo ID <${SMTP_USER}>`,
      to,
      subject: `Pre-Payment Payslip – ${data.periode} - Intelligo ID`,
      html: htmlEmail(data),
      attachments: [
        { filename: namaFilePayslip(data), content: Buffer.from(pdf), contentType: "application/pdf" },
      ],
    });
    return { ok: true, info: `Email terkirim ke ${to}` };
  } catch (e) {
    return { ok: false, info: `Email gagal: ${e instanceof Error ? e.message : String(e)}` };
  }
}

function captionWa(data: ExportPayload): string {
  const total = (() => {
    try {
      const items = JSON.parse(data.items_json) as { jumlah_sesi: number; fee_per_sesi: number }[];
      const t = items.reduce((a, it) => a + Math.round(it.jumlah_sesi * it.fee_per_sesi), 0);
      return "Rp" + t.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    } catch {
      return null;
    }
  })();
  return (
    // *...* = tebal di WhatsApp (gak boleh nyebrang baris).
    `Halo ${data.nama}, *Pre-Payment Payslip periode ${data.periode} dari Intelligo ID ` +
    `sudah kami kirim ke email kamu${data.email ? ` (${data.email})` : ""}.*` +
    (total
      ? `\n\nTotal pembayaran: *${total}*\nJadwal pembayaran (estimasi): *${data.jadwal_pembayaran}*`
      : "") +
    `\n\nMohon cek kesesuaian jumlah sesi, nominal, dan rekening di PDF payslip tersebut, ` +
    `lalu konfirmasi maksimal 1x24 jam. Konfirmasi *wajib lewat balasan email* payslip tersebut ` +
    `dengan *"Sudah sesuai"* (bukan lewat WA). Kalau ada yang tidak sesuai, balas email tersebut ` +
    `dengan detail koreksinya ya. Terima kasih.`
  );
}

/** Kirim via Fonnte (api.fonnte.com) - PDF di-upload langsung; kalau ditolak, kirim teks aja. */
async function kirimWaFonnte(
  data: ExportPayload,
  pdf: Uint8Array,
  nomor: string,
  token: string
): Promise<HasilKanal> {
  const kirim = async (withFile: boolean) => {
    const form = new FormData();
    form.append("target", nomor);
    form.append("countryCode", "62");
    form.append(
      "message",
      captionWa(data)
    );
    if (withFile) {
      form.append(
        "file",
        new Blob([Buffer.from(pdf)], { type: "application/pdf" }),
        namaFilePayslip(data)
      );
      form.append("filename", namaFilePayslip(data));
    }
    const res = await fetch("https://api.fonnte.com/send", {
      method: "POST",
      headers: { Authorization: token },
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => ({}))) as { status?: boolean; reason?: string; detail?: string };
    return { ok: res.ok && body.status === true, reason: body.reason ?? body.detail ?? `HTTP ${res.status}` };
  };
  try {
    // PDF cuma dikirim lewat email - WA jadi notifikasi + minta konfirmasi.
    const t = await kirim(false);
    if (t.ok) return { ok: true, info: `WA Fonnte terkirim ke ${nomor}` };
    return { ok: false, info: `WA Fonnte gagal: ${t.reason}` };
  } catch (e) {
    return { ok: false, info: `WA Fonnte gagal: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export async function kirimWa(
  data: ExportPayload,
  pdf: Uint8Array,
  noWa: string | null
): Promise<HasilKanal> {
  const { WAHA_URL, WAHA_API_KEY, FONNTE_TOKEN } = process.env;
  if (FONNTE_TOKEN) {
    const n = noWa ? normalisasiNoWa(noWa) : null;
    if (!n) return { ok: false, info: "Nomor WhatsApp trainer kosong / gak valid" };
    return kirimWaFonnte(data, pdf, n, FONNTE_TOKEN);
  }
  const session = process.env.WAHA_SESSION || "default";
  if (!WAHA_URL) return { ok: false, info: "WA belum dikonfigurasi (FONNTE_TOKEN / WAHA_URL)" };
  const nomor = noWa ? normalisasiNoWa(noWa) : null;
  if (!nomor) return { ok: false, info: "Nomor WhatsApp trainer kosong / gak valid" };

  const base = WAHA_URL.replace(/\/(dashboard\/?)?$/, "").replace(/\/$/, "");
  const headers = {
    "Content-Type": "application/json",
    ...(WAHA_API_KEY && { "X-Api-Key": WAHA_API_KEY }),
  };
  const chatId = `${nomor}@c.us`;
  const caption = captionWa(data);

  try {
    const res = await fetch(`${base}/api/sendFile`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        session,
        chatId,
        caption,
        file: {
          mimetype: "application/pdf",
          filename: namaFilePayslip(data),
          data: Buffer.from(pdf).toString("base64"),
        },
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (res.ok) return { ok: true, info: `WA (dengan PDF) terkirim ke ${nomor}` };

    // WAHA Core gak bisa kirim file - kirim teks aja biar trainer tetap dikabarin.
    const errFile = `${res.status} ${(await res.text()).slice(0, 200)}`;
    const resText = await fetch(`${base}/api/sendText`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        session,
        chatId,
        text: caption + "\n\n(PDF payslip dikirim lewat email.)",
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (resText.ok) {
      return { ok: true, info: `WA teks terkirim ke ${nomor} (kirim PDF gagal: ${errFile})` };
    }
    return {
      ok: false,
      info: `WA gagal: sendFile ${errFile}; sendText ${resText.status} ${(await resText.text()).slice(0, 200)}`,
    };
  } catch (e) {
    return { ok: false, info: `WA gagal: ${e instanceof Error ? e.message : String(e)}` };
  }
}
