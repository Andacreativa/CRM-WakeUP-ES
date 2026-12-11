import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";

export const runtime = "nodejs";
export const maxDuration = 60;

// Traduce i testi di una fattura nella lingua chiesta: le righe (scritte di
// solito in italiano) verso lo spagnolo della fattura emessa, oppure tutto il
// foglio verso italiano o inglese per le copie di cortesia. Chi chiama mostra
// il risultato e l'utente lo rivede prima di usarlo.
const LINGUE: Record<string, string> = {
  es: "spagnolo (castigliano)",
  en: "inglese",
  it: "italiano",
};
const MAX_TESTI = 60;
const MAX_CARATTERI = 4000;

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as { testi?: unknown; lingua?: string };
    const lingua = body.lingua === "en" || body.lingua === "it" ? body.lingua : "es";
    const testi = (Array.isArray(body.testi) ? body.testi : []).map((t) => String(t ?? "").trim());
    if (!testi.length) return NextResponse.json({ testi: [] });
    if (testi.length > MAX_TESTI || testi.some((t) => t.length > MAX_CARATTERI)) {
      return NextResponse.json({ error: "Troppe righe o righe troppo lunghe" }, { status: 400 });
    }
    const apiKey = process.env.LEO_API_KEY ?? process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: "Traduzione non configurata (manca la chiave API)" }, { status: 501 });
    }

    const anthropic = new Anthropic({ apiKey });
    const resp = await anthropic.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      output_config: {
        effort: "low",
        format: {
          type: "json_schema",
          schema: {
            type: "object",
            properties: { testi: { type: "array", items: { type: "string" } } },
            required: ["testi"],
            additionalProperties: false,
          },
        },
      },
      system: `Traduci in ${LINGUE[lingua]} i testi di una fattura di un'agenzia di pubblicità spagnola: righe, descrizione dell'operazione, diciture. Possono essere scritti in qualunque lingua. Tono commerciale formale. Lascia invariati numeri, percentuali, importi, date, nomi propri, marchi, nomi di prodotti, codici, IBAN e indirizzi web. Mantieni gli a capo. Un testo già nella lingua richiesta resta identico, carattere per carattere. Rispondi con lo stesso numero di testi, nello stesso ordine, senza aggiungere nulla.`,
      messages: [{ role: "user", content: JSON.stringify({ testi }) }],
    });
    if (resp.stop_reason === "refusal") {
      return NextResponse.json({ error: "Traduzione non disponibile per questo testo" }, { status: 502 });
    }
    if (resp.stop_reason === "max_tokens") {
      return NextResponse.json({ error: "Traduzione incompleta: testi troppo lunghi" }, { status: 502 });
    }
    const testo = resp.content.find((c) => c.type === "text");
    const parsed = JSON.parse(testo?.type === "text" ? testo.text : "{}") as { testi?: unknown };
    const out = Array.isArray(parsed.testi) ? parsed.testi.map((t) => String(t ?? "").trim()) : [];
    if (out.length !== testi.length) {
      return NextResponse.json({ error: "Traduzione incompleta" }, { status: 502 });
    }
    // Un testo tradotto vuoto non sostituisce l'originale
    return NextResponse.json({ testi: out.map((t, i) => t || testi[i]) });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[POST /api/traduci-righe]", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
