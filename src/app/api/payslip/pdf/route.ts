import { NextRequest, NextResponse } from "next/server";
import { buildExportPayload } from "@/lib/payslipExport";
import { buatPayslipPdf } from "@/lib/payslipPdf";
import { namaFilePayslip } from "@/lib/kirimPayslip";

// GET /api/payslip/pdf?ids=id1,id2  -> PDF payslip (preview sebelum dikirim).
export async function GET(req: NextRequest) {
  const ids = (req.nextUrl.searchParams.get("ids") ?? "").split(",").filter(Boolean);
  const built = await buildExportPayload(ids);
  if (!built.ok) return NextResponse.json({ error: built.error }, { status: built.status });
  const pdf = await buatPayslipPdf(built.data);
  return new NextResponse(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${encodeURIComponent(namaFilePayslip(built.data))}"`,
      "Cache-Control": "no-store",
    },
  });
}
