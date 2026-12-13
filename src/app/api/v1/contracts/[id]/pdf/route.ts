import { eq } from "drizzle-orm";
import { z } from "zod";
import { verifyContractDownload } from "@/server/booking/crypto";
import { readContractPdf } from "@/server/booking/storage";
import { getDb } from "@/server/db";
import { bookings, contracts } from "@/server/db/schema";

export async function GET(request: Request, context: RouteContext<"/api/v1/contracts/[id]/pdf">) {
  const { id } = await context.params;
  const url = new URL(request.url);
  const exp = url.searchParams.get("exp") ?? "";
  const sig = url.searchParams.get("sig") ?? "";

  if (!z.uuid().safeParse(id).success || !verifyContractDownload(id, exp, sig)) {
    return new Response(null, { status: 403 });
  }

  try {
    const [row] = await getDb().select({
      pdfKey: contracts.pdfKey,
      reference: bookings.reference,
    }).from(contracts)
      .innerJoin(bookings, eq(bookings.id, contracts.bookingId))
      .where(eq(contracts.id, id));

    if (!row?.pdfKey) return new Response(null, { status: 404 });
    const bytes = await readContractPdf(row.pdfKey);
    if (!bytes) return new Response(null, { status: 404 });

    const safeRef = row.reference.replace(/[^A-Za-z0-9-]/g, "");
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="contract-${safeRef}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
