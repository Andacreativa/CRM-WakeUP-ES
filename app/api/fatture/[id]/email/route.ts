import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getImpostazioniFatture } from "@/lib/impostazioni";
import { messaggioFattura, nomeFileCortesia, nomeFilePDF } from "@/lib/fattura-pdf";
import { inviaMail, mailConfigurata } from "@/lib/mail";

export const runtime = "nodejs";

// Manda la fattura al cliente dalla casella aziendale, con il PDF allegato
// (lo genera il browser e lo passa qui in base64), e la segna come inviata.
// Con «copia» allega anche la copia di cortesia (italiano o inglese) e
// l'email parte nella lingua della copia.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!mailConfigurata()) {
    return NextResponse.json({ error: "Posta non configurata" }, { status: 501 });
  }
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as {
    pdf?: string;
    filename?: string;
    copia?: { pdf?: string; filename?: string; lingua?: string };
  };
  if (!body.pdf || body.pdf.length > 8_000_000) {
    return NextResponse.json({ error: "PDF mancante o troppo grande" }, { status: 400 });
  }
  const linguaCopia = body.copia?.lingua === "it" || body.copia?.lingua === "en" ? body.copia.lingua : null;
  if (body.copia && (!linguaCopia || !body.copia.pdf || body.copia.pdf.length > 8_000_000)) {
    return NextResponse.json({ error: "Copia di cortesia non valida" }, { status: 400 });
  }
  const fattura = await prisma.fattura.findUnique({
    where: { id: parseInt(id, 10) || 0 },
    include: { cliente: true },
  });
  if (!fattura) return NextResponse.json({ error: "Fattura non trovata" }, { status: 404 });
  const cfg = await getImpostazioniFatture(prisma);
  const msg = messaggioFattura(fattura, cfg, linguaCopia ? { lingua: linguaCopia, copia: linguaCopia } : {});
  if (!msg) {
    return NextResponse.json({ error: "Il cliente non ha un indirizzo email" }, { status: 400 });
  }
  // Nome dell'allegato nella lingua del PDF («Factura Cliente_F2026105.pdf»):
  // via solo i caratteri che un nome di file non può avere
  const pulisci = (nome: string) =>
    nome
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const allegati = [
    {
      filename: pulisci(body.filename || nomeFilePDF(fattura, cfg)),
      content: Buffer.from(body.pdf, "base64"),
      contentType: "application/pdf",
    },
  ];
  if (linguaCopia && body.copia?.pdf) {
    allegati.push({
      filename: pulisci(body.copia.filename || nomeFileCortesia(fattura, linguaCopia)),
      content: Buffer.from(body.copia.pdf, "base64"),
      contentType: "application/pdf",
    });
  }
  try {
    await inviaMail({
      a: msg.a,
      oggetto: msg.oggetto,
      testo: msg.testo,
      html: msg.html,
      nomeMittente: cfg.ragioneSociale,
      allegati,
    });
  } catch (e) {
    console.error("[POST /api/fatture/[id]/email]", e);
    return NextResponse.json(
      { error: `Invio non riuscito: ${e instanceof Error ? e.message : String(e)}` },
      { status: 502 },
    );
  }
  const dataInvio = new Date();
  await prisma.fattura.update({
    where: { id: fattura.id },
    data: { inviata: true, dataInvio },
  });
  return NextResponse.json({ ok: true, a: msg.a, dataInvio });
}
