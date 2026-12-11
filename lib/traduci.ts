// Traduzione dei testi di una fattura (lato browser) con /api/traduci-righe.
// I testi vuoti non si mandano e tornano vuoti; l'ordine resta quello dato.
// null = traduzione non riuscita (chi chiama lascia scrivere a mano).

export type LinguaTesti = "it" | "es" | "en";

export const NOME_LINGUA: Record<LinguaTesti, string> = {
  it: "italiano",
  es: "spagnolo",
  en: "inglese",
};

export async function traduciTesti(testi: string[], lingua: LinguaTesti): Promise<string[] | null> {
  const puliti = testi.map((t) => t.trim());
  const pieni = puliti.map((t, i) => [t, i] as const).filter(([t]) => t);
  if (!pieni.length) return puliti;
  try {
    const res = await fetch("/api/traduci-righe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lingua, testi: pieni.map(([t]) => t) }),
    });
    const j = (await res.json().catch(() => ({}))) as { testi?: unknown };
    if (!res.ok || !Array.isArray(j.testi) || j.testi.length !== pieni.length) return null;
    const out = [...puliti];
    pieni.forEach(([t, i], k) => {
      out[i] = String((j.testi as unknown[])[k] ?? "").trim() || t;
    });
    return out;
  } catch {
    return null;
  }
}
