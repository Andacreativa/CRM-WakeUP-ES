import { createHash } from "crypto";
import * as XLSX from "xlsx";
import type { Prisma, PrismaClient } from "@prisma/client";
import { nomeCompleto } from "./dipendenti";
import { syncCommissioneFattura } from "./commissioni";
import { caricaContestoRegistro, proponiRegistro, type ContestoRegistro } from "./registro-banca";
import { lordo } from "./fatture";
import {
  ESCLUDI,
  CATEGORIA_DEFAULT,
  REGOLE_BANCA_DEFAULT,
  categoriaValida,
  type RegolaBanca,
  type VoceMemoria,
  type ImpostazioniBanca,
  type CandidatoSpesa,
  type Suggerimento,
  type FatturaCandidata,
  type SuggerimentoEntrata,
  type CategoriaAltroIngresso,
} from "./banca-shared";

export * from "./banca-shared";

type Db = PrismaClient | Prisma.TransactionClient;

const r2 = (n: number) => Math.round(n * 100) / 100;
export const centesimi = (n: number) => Math.round(Math.abs(n) * 100);
export const pulisci = (v: unknown) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim();
export const meseAnno = (d: Date) => ({
  mese: d.getUTCMonth() + 1,
  anno: d.getUTCFullYear(),
});
// Testo normalizzato per confronti: minuscolo, senza accenti e punteggiatura
export const norm = (s: string | null | undefined) =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
// Beneficiario mascherato dalla banca ("***************")
export const mascherato = (s: string | null | undefined) =>
  !s || /^[*\s]+$/.test(s);

// ─── Parsing file BBVA "Histórico movimientos" ───────────────────────
export interface RigaEstratto {
  impronta: string;
  dataContabile: Date;
  dataValore: Date | null;
  codice: string | null;
  concetto: string;
  beneficiario: string | null;
  osservazioni: string | null;
  importo: number;
  saldo: number | null;
}
// Movimento che la banca non ha ancora contabilizzato: nell'export del
// giorno compare con REMESA "-" e senza ordinante. Non si importa (non ha
// ancora un riferimento stabile): entra col primo estratto che lo riporta
// contabilizzato.
export interface RigaInAttesa {
  dataContabile: Date;
  concetto: string;
  osservazioni: string | null;
  importo: number;
}
export interface EstrattoParsed {
  conto: string | null;
  titolare: string | null;
  periodoDa: Date | null;
  periodoA: Date | null;
  righe: RigaEstratto[];
  inAttesa: RigaInAttesa[];
  hashFile: string;
}

export function parseData(v: unknown): Date | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    return new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()));
  }
  if (typeof v === "number") {
    const d = XLSX.SSF.parse_date_code(v);
    return d ? new Date(Date.UTC(d.y, d.m - 1, d.d)) : null;
  }
  const s = pulisci(v);
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + parseInt(m[3], 10) : parseInt(m[3], 10);
    return new Date(Date.UTC(y, parseInt(m[2], 10) - 1, parseInt(m[1], 10)));
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    return new Date(Date.UTC(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10)));
  }
  return null;
}

// Accetta numeri, "1,123.00" (BBVA), "1.123,00" (europeo), "-315.00"
export function parseImporto(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return isNaN(v) ? null : v;
  let s = String(v).trim().replace(/[€\s]/g, "");
  if (/,\d{1,2}$/.test(s) && s.indexOf(".") < s.lastIndexOf(",")) {
    s = s.replace(/\./g, "").replace(",", ".");
  } else {
    s = s.replace(/,/g, "");
  }
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}

const sha1 = (s: string) => createHash("sha1").update(s).digest("hex");

export function parseEstrattoBBVA(buffer: Buffer): EstrattoParsed {
  const hashFile = createHash("sha256").update(buffer).digest("hex");
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const sheetName =
    wb.SheetNames.find((n) => /hist[óo]rico/i.test(n)) ?? wb.SheetNames[0];
  const ws = sheetName ? wb.Sheets[sheetName] : undefined;
  if (!ws) throw new Error("Foglio dei movimenti non trovato nel file.");

  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    raw: true,
    defval: null,
  });

  // Riga intestazione: quella che contiene "F. CONTABLE"
  const hi = aoa.findIndex((r) =>
    (r ?? []).some((c) => typeof c === "string" && /CONTABLE/i.test(c)),
  );
  if (hi < 0) {
    throw new Error(
      'Formato non riconosciuto: manca l\'intestazione "F. CONTABLE". Usa l\'export XLSX "Histórico movimientos" di BBVA.',
    );
  }
  const header = (aoa[hi] ?? []).map((c) => norm(typeof c === "string" ? c : ""));
  const col = (...keys: string[]) =>
    header.findIndex((h) => keys.some((k) => h.includes(k)));
  const C = {
    data: col("contable"),
    valor: col("valor"),
    codice: col("codigo"),
    concetto: col("concepto"),
    beneficiario: col("beneficiario", "ordenante"),
    osservazioni: col("observaciones"),
    importo: col("importe"),
    saldo: col("saldo"),
    remesa: col("remesa"),
  };
  if (C.data < 0 || C.importo < 0 || C.concetto < 0) {
    throw new Error("Formato non riconosciuto: colonne F. CONTABLE / CONCEPTO / IMPORTE mancanti.");
  }

  // Metadati sopra l'intestazione (Titular, Cuenta, Periodo): etichetta +
  // primo valore non vuoto sulla stessa riga.
  const meta: Record<string, string> = {};
  for (let i = 0; i < hi; i++) {
    const cells = (aoa[i] ?? []).map((c) => pulisci(c)).filter(Boolean);
    if (cells.length >= 2) meta[norm(cells[0])] = cells[1];
  }
  const conto = meta.cuenta ?? null;
  const titolare = meta.titular ?? null;
  let periodoDa: Date | null = null;
  let periodoA: Date | null = null;
  if (meta.periodo) {
    const parti = meta.periodo.split(/\s*-\s*/);
    periodoDa = parseData(parti[0]);
    periodoA = parseData(parti[1]);
  }

  const cell = (row: unknown[], idx: number) => (idx >= 0 ? row[idx] : null);
  const testo = (row: unknown[], idx: number) => {
    const s = pulisci(cell(row, idx));
    return s ? s : null;
  };

  const righe: RigaEstratto[] = [];
  const inAttesa: RigaInAttesa[] = [];
  const visti = new Map<string, number>();
  for (let i = hi + 1; i < aoa.length; i++) {
    const row = aoa[i] ?? [];
    const dataContabile = parseData(cell(row, C.data));
    const importo = parseImporto(cell(row, C.importo));
    if (!dataContabile || importo === null || importo === 0) continue;
    const concetto = testo(row, C.concetto) ?? "";
    const beneficiarioRaw = testo(row, C.beneficiario);
    const beneficiario = mascherato(beneficiarioRaw) ? null : beneficiarioRaw;
    const osservazioni = testo(row, C.osservazioni);
    const codice = testo(row, C.codice);
    const remesa = testo(row, C.remesa);
    // REMESA valorizzata ma senza lettere né cifre ("-"): segnaposto dei
    // movimenti del giorno. Con quello come impronta sarebbero tutti uguali.
    if (remesa && !/[a-z0-9]/i.test(remesa)) {
      inAttesa.push({
        dataContabile,
        concetto,
        osservazioni,
        importo: Math.round(importo * 100) / 100,
      });
      continue;
    }
    let impronta: string;
    if (remesa) {
      impronta = `bbva:${remesa}`;
    } else {
      const base = [
        dataContabile.toISOString().slice(0, 10),
        importo.toFixed(2),
        norm(concetto),
        norm(beneficiarioRaw),
        norm(osservazioni),
      ].join("|");
      const n = (visti.get(base) ?? 0) + 1;
      visti.set(base, n);
      impronta = `h:${sha1(`${base}|${n}`)}`;
    }
    righe.push({
      impronta,
      dataContabile,
      dataValore: parseData(cell(row, C.valor)),
      codice,
      concetto,
      beneficiario,
      osservazioni,
      importo: Math.round(importo * 100) / 100,
      saldo: parseImporto(cell(row, C.saldo)),
    });
  }

  if (!periodoDa || !periodoA) {
    for (const r of righe) {
      if (!periodoDa || r.dataContabile < periodoDa) periodoDa = r.dataContabile;
      if (!periodoA || r.dataContabile > periodoA) periodoA = r.dataContabile;
    }
  }
  return { conto, titolare, periodoDa, periodoA, righe, inAttesa, hashFile };
}

// ─── Impostazioni banca: regole di categoria + memoria beneficiari ───
const CHIAVE = "banca";

export const chiaveMemoria = (beneficiario: string | null | undefined) => {
  if (mascherato(beneficiario)) return "";
  const k = norm(beneficiario);
  return k.length >= 3 ? k : "";
};

export function sanificaRegole(input: unknown): RegolaBanca[] {
  if (!Array.isArray(input)) return [];
  const out: RegolaBanca[] = [];
  for (const r of input) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const pattern = pulisci(o.pattern);
    if (!pattern || !categoriaValida(o.categoria)) continue;
    try {
      new RegExp(pattern, "i");
    } catch {
      continue;
    }
    out.push({ pattern, categoria: o.categoria, fornitore: pulisci(o.fornitore) });
  }
  return out;
}

function sanificaMemoria(input: unknown): Record<string, VoceMemoria> {
  const out: Record<string, VoceMemoria> = {};
  if (!input || typeof input !== "object") return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!k || !v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    if (!categoriaValida(o.categoria) || o.categoria === ESCLUDI) continue;
    out[k] = { categoria: o.categoria, fornitore: pulisci(o.fornitore) };
  }
  return out;
}

export async function getImpostazioniBanca(db: Db): Promise<ImpostazioniBanca> {
  const row = await db.impostazione.findUnique({ where: { chiave: CHIAVE } });
  if (!row) return { regole: [...REGOLE_BANCA_DEFAULT], memoria: {} };
  let saved: Partial<ImpostazioniBanca> = {};
  try {
    saved = JSON.parse(row.valore) as Partial<ImpostazioniBanca>;
  } catch {
    saved = {};
  }
  return {
    regole: Array.isArray(saved.regole)
      ? sanificaRegole(saved.regole)
      : [...REGOLE_BANCA_DEFAULT],
    memoria: sanificaMemoria(saved.memoria),
  };
}

export async function salvaImpostazioniBanca(
  db: Db,
  patch: Partial<ImpostazioniBanca>,
): Promise<ImpostazioniBanca> {
  const attuali = await getImpostazioniBanca(db);
  const next: ImpostazioniBanca = {
    regole: patch.regole !== undefined ? sanificaRegole(patch.regole) : attuali.regole,
    memoria: patch.memoria !== undefined ? sanificaMemoria(patch.memoria) : attuali.memoria,
  };
  await db.impostazione.upsert({
    where: { chiave: CHIAVE },
    create: { chiave: CHIAVE, valore: JSON.stringify(next) },
    update: { valore: JSON.stringify(next) },
  });
  return next;
}

// Apprendimento: alla conferma di una categoria/fornitore per un
// beneficiario, la scelta vale per i movimenti successivi dello stesso.
// Non impara dai movimenti intestati a persone in anagrafica (soci,
// dipendenti): ricevono pagamenti di tipo diverso (stipendio, rimborsi,
// anticipi) e una sola categoria ricordata sbaglierebbe le altre.
export async function imparaBanca(
  db: Db,
  beneficiario: string | null | undefined,
  voce: VoceMemoria,
) {
  const key = chiaveMemoria(beneficiario);
  if (!key || !categoriaValida(voce.categoria) || voce.categoria === ESCLUDI) return;
  const persone = await db.dipendente.findMany({ select: { nome: true, cognome: true } });
  if (persone.some((d) => {
    const k = norm(nomeCompleto(d));
    return k.includes(" ") && (key.includes(k) || k.includes(key));
  })) {
    return;
  }
  const attuali = await getImpostazioniBanca(db);
  attuali.memoria[key] = { categoria: voce.categoria, fornitore: pulisci(voce.fornitore) };
  await salvaImpostazioniBanca(db, { memoria: attuali.memoria });
}

export interface RegolaCompilata {
  re: RegExp;
  categoria: string;
  fornitore: string;
}
export function compilaRegole(regole: RegolaBanca[]): RegolaCompilata[] {
  const out: RegolaCompilata[] = [];
  for (const r of regole) {
    try {
      out.push({ re: new RegExp(r.pattern, "i"), categoria: r.categoria, fornitore: r.fornitore });
    } catch {
      // regola malformata: ignorata
    }
  }
  return out;
}

export interface MovimentoLike {
  codice?: string | null;
  concetto: string;
  beneficiario?: string | null;
  osservazioni?: string | null;
  importo: number;
  dataContabile: Date;
}
export const testoMovimento = (m: MovimentoLike) =>
  [m.codice, m.concetto, m.beneficiario, m.osservazioni].map(pulisci).filter(Boolean).join(" ");

export const regolaPer = (m: MovimentoLike, regole: RegolaCompilata[]) => {
  const t = testoMovimento(m);
  return regole.find((r) => r.re.test(t)) ?? null;
};

// ─── Suggerimenti per le uscite ──────────────────────────────────────
type SpesaCtx = Prisma.SpesaGetPayload<{
  include: {
    pagamentoMensile: { select: { voce: true; dipendente: { select: { nome: true; cognome: true } } } };
  };
}>;
export interface ContestoSuggerimenti {
  impostazioni: ImpostazioniBanca;
  regole: RegolaCompilata[];
  spese: SpesaCtx[];
  dipendenti: { id: number; nome: string; key: string }[];
  fornitori: { id: number; nome: string; key: string }[];
  // commissioni già proposte a un movimento precedente: non si ripropongono
  riservate?: Set<number>;
  // registro pagamenti dei dipendenti (stipendi, Seguridad Social, benefit, IRPF)
  registro?: ContestoRegistro;
}

// Carica una volta sola ciò che serve per suggerire su molti movimenti:
// spese non ancora abbinate degli anni interessati (±1), persone, fornitori.
export async function caricaContestoSuggerimenti(
  db: Db,
  anni: number[],
): Promise<ContestoSuggerimenti> {
  const anniEstesi = Array.from(new Set(anni.flatMap((a) => [a - 1, a, a + 1])));
  const [impostazioni, spese, dipendenti, fornitori, registro] = await Promise.all([
    getImpostazioniBanca(db),
    anniEstesi.length
      ? db.spesa.findMany({
          where: { anno: { in: anniEstesi }, abbinamentiBancari: { none: {} } },
          include: {
            pagamentoMensile: {
              select: { voce: true, dipendente: { select: { nome: true, cognome: true } } },
            },
          },
        })
      : Promise.resolve([] as SpesaCtx[]),
    db.dipendente.findMany({ select: { id: true, nome: true, cognome: true } }),
    db.fornitore.findMany({ select: { id: true, nome: true } }),
    caricaContestoRegistro(db, anniEstesi),
  ]);
  return {
    registro,
    impostazioni,
    regole: compilaRegole(impostazioni.regole),
    spese,
    dipendenti: dipendenti.map((d) => {
      const nome = nomeCompleto(d);
      return { id: d.id, nome, key: norm(nome) };
    }),
    fornitori: fornitori.map((f) => ({ id: f.id, nome: f.nome, key: norm(f.nome) })),
  };
}

const VOCE_LABEL: Record<string, string> = {
  stipendio: "Stipendio",
  seguridad: "Seguridad Social",
  irpf: "IRPF",
  rimborsi: "Rimborsi",
  benefit: "Benefit",
  commissioni: "Commissioni",
};

// Parole che non dicono COSA si rimborsa: se nel bonifico "REEMBOLSO…" a un
// socio resta solo questo, è il rimborso spese al socio (registro); se resta
// altro ("REEMBOLSO CLAUDE") è un costo aziendale pagato con la carta propria.
const PAROLE_RIMBORSO = new Set([
  "reembolso", "rembolso", "reembolsos", "rimborso", "rimborsi", "anticipo", "anticipos", "anticipi",
  "de", "del", "la", "las", "los", "el", "di", "y", "e", "gastos", "gasto", "spese", "socio", "socios", "socia",
  "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "setiembre", "octubre",
  "noviembre", "diciembre", "gennaio", "febbraio", "aprile", "maggio", "giugno", "luglio", "settembre", "ottobre",
  "dicembre", "mes", "mese",
]);
const VOCI_REGISTRO = new Set(["Rimborsi", "Benefit", "Commissioni"]);
const titolo = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

// Spese (ordinate dalla più vecchia) la cui somma è l'importo. Una sola
// spesa con l'importo esatto: la più recente non successiva al pagamento
// (le più vecchie con lo stesso importo sono state pagate prima, magari da
// movimenti non importati). Più spese insieme: coppie, terne… fino a 5,
// dalle più vecchie.
function sommaSpese<T extends { importo: number; anno: number; mese: number }>(
  spese: T[],
  cents: number,
  periodo: number, // anno * 12 + mese del movimento
): T[] {
  const esatte = spese.filter((s) => Math.abs(centesimi(s.importo) - cents) <= 1);
  if (esatte.length) {
    const prima = esatte.filter((s) => s.anno * 12 + s.mese <= periodo);
    return [prima.length ? prima[prima.length - 1] : esatte[0]];
  }
  const n = Math.min(spese.length, 18);
  const scegli = (k: number, da: number, acc: T[], somma: number): T[] | null => {
    if (acc.length === k) return Math.abs(somma - cents) <= 1 ? acc : null;
    for (let i = da; i < n; i++) {
      const v = centesimi(spese[i].importo);
      if (somma + v > cents + 1) continue;
      const r = scegli(k, i + 1, [...acc, spese[i]], somma + v);
      if (r) return r;
    }
    return null;
  };
  for (let k = 2; k <= 5; k++) {
    const r = scegli(k, 0, [], 0);
    if (r) return r;
  }
  return [];
}

export function suggerisci(m: MovimentoLike, ctx: ContestoSuggerimenti): Suggerimento {
  const testo = testoMovimento(m);
  const testoN = norm(testo);
  const { mese, anno } = meseAnno(m.dataContabile);
  const benefKey = chiaveMemoria(m.beneficiario);

  let categoria = CATEGORIA_DEFAULT;
  let fornitore = "";
  let descrizione = pulisci(m.osservazioni) || pulisci(m.concetto);
  let origine: Suggerimento["origine"] = "default";
  let escludi = false;
  const mem = benefKey ? ctx.impostazioni.memoria[benefKey] : undefined;
  const regola = regolaPer(m, ctx.regole);

  // Persona citata nel movimento (nomine, rimborsi soci) o indicata dalla
  // regola (la carta delle commissioni di Finn ha il suo nome come fornitore)
  const persona =
    ctx.dipendenti.find((d) => d.key && testoN.includes(d.key)) ??
    (regola?.fornitore ? ctx.dipendenti.find((d) => d.key === norm(regola.fornitore)) : undefined) ??
    null;

  // Rimborso a un socio: generico = rimborso spese (registro della persona);
  // con una specifica = costo aziendale anticipato con la carta propria.
  const rimborso =
    !!persona && /\b(REEMBOLSOS?|REMBOLSO|RIMBORS[OI]|ANTICIPOS?)\b/i.test(testo) && !/TARJETA/i.test(testo);
  if (rimborso && persona) {
    const nomePersona = new Set(norm(persona.nome).split(" "));
    const specifica = norm(pulisci(m.osservazioni) || pulisci(m.concetto))
      .split(" ")
      .filter((w) => w.length > 1 && !/^\d+$/.test(w) && !PAROLE_RIMBORSO.has(w) && !nomePersona.has(w))
      .join(" ");
    origine = "regola";
    if (!specifica) {
      categoria = "Rimborsi";
      fornitore = persona.nome;
    } else {
      const r = regolaPer({ ...m, concetto: specifica, beneficiario: null, osservazioni: null, codice: null }, ctx.regole);
      categoria = r && r.categoria !== ESCLUDI && !VOCI_REGISTRO.has(r.categoria) ? r.categoria : "Costi Aziendali";
      fornitore = (r && r.categoria !== ESCLUDI && r.fornitore) || titolo(specifica);
      descrizione = `${titolo(specifica)} · pagata con la carta di ${persona.nome}`;
    }
  } else if (mem) {
    categoria = mem.categoria;
    fornitore = mem.fornitore;
    origine = "memoria";
  } else if (regola) {
    if (regola.categoria === ESCLUDI) {
      escludi = true;
    } else {
      categoria = regola.categoria;
    }
    fornitore = regola.fornitore;
    origine = "regola";
  }
  if (!fornitore) {
    fornitore =
      persona?.nome ||
      (!mascherato(m.beneficiario) ? pulisci(m.beneficiario) : "") ||
      pulisci(m.concetto);
  }
  const fornKey = norm(fornitore);
  const fornitoreMatch =
    ctx.fornitori.find((f) => f.key === fornKey) ??
    ctx.fornitori.find((f) => f.key.length >= 6 && fornKey.length >= 6 && (f.key.includes(fornKey) || fornKey.includes(f.key))) ??
    null;
  if (fornitoreMatch) fornitore = fornitoreMatch.nome;

  // Spese esistenti compatibili: stesso importo, stesso mese o adiacente,
  // non ancora collegate a un movimento.
  const cents = centesimi(m.importo);
  const candidati: CandidatoSpesa[] = [];
  for (const s of ctx.spese) {
    if (centesimi(s.importo) !== cents) continue;
    const diff = (s.anno - anno) * 12 + (s.mese - mese);
    if (Math.abs(diff) > 1) continue;
    // Punteggio: la proposta viene preselezionata da 50 in su (client).
    // Stesso importo e stesso mese da soli non bastano: serve un altro
    // indizio (persona, fornitore, categoria). Tra mesi diversi servono
    // nome e categoria, e mai a cavallo d'anno.
    let p = diff === 0 ? 40 : 10;
    if (s.anno !== anno) p -= 15;
    let registro: string | null = null;
    if (s.pagamentoMensile) {
      const nome = nomeCompleto(s.pagamentoMensile.dipendente);
      registro = `${VOCE_LABEL[s.pagamentoMensile.voce] ?? s.pagamentoMensile.voce} · ${nome}`;
      p += 5;
      if (persona && norm(nome) === persona.key) p += 30;
    }
    const sk = norm(s.fornitore);
    if (sk && (testoN.includes(sk) || (fornKey && (sk === fornKey || sk.includes(fornKey) || fornKey.includes(sk))))) {
      p += 30;
    }
    if (s.categoria === categoria) p += 10;
    candidati.push({
      id: s.id,
      categoria: s.categoria,
      fornitore: s.fornitore,
      descrizione: s.descrizione,
      importo: s.importo,
      mese: s.mese,
      anno: s.anno,
      registro,
      stessoMese: diff === 0,
      punteggio: p,
    });
  }
  // Commissioni di una persona: le commissioni nate dalle fatture incassate
  // e non ancora pagate, anche di mesi prima e anche più d'una insieme
  // (una ricarica può pagarne tre). Proposta certa se la somma torna.
  if (categoria === "Commissioni" && persona) {
    const aperte = ctx.spese
      .filter(
        (s) =>
          !ctx.riservate?.has(s.id) &&
          s.pagamentoMensile?.voce === "commissioni" &&
          norm(nomeCompleto(s.pagamentoMensile.dipendente)) === persona.key,
      )
      .sort((a, b) => a.anno - b.anno || a.mese - b.mese || a.id - b.id);
    const scelte = sommaSpese(aperte, cents, anno * 12 + mese);
    if (scelte.length) {
      for (const s of scelte) ctx.riservate?.add(s.id);
      const voce = (s: (typeof scelte)[number]) =>
        `${s.descrizione ?? s.fornitore} ${MESI_BREVI[s.mese - 1]} ${String(s.anno).slice(2)}`;
      const proposta: CandidatoSpesa =
        scelte.length === 1
          ? {
              id: scelte[0].id,
              categoria: scelte[0].categoria,
              fornitore: scelte[0].fornitore,
              descrizione: voce(scelte[0]),
              importo: scelte[0].importo,
              mese: scelte[0].mese,
              anno: scelte[0].anno,
              registro: `Commissioni · ${persona.nome}`,
              stessoMese: scelte[0].mese === mese && scelte[0].anno === anno,
              punteggio: 90,
            }
          : {
              id: -1,
              ids: scelte.map((s) => s.id),
              categoria: "Commissioni",
              fornitore: persona.nome,
              descrizione: `${scelte.length} commissioni: ${scelte.map(voce).join(", ")}`,
              importo: scelte.reduce((t, s) => t + s.importo, 0),
              mese: scelte[0].mese,
              anno: scelte[0].anno,
              registro: `Commissioni · ${persona.nome}`,
              stessoMese: false,
              punteggio: 90,
            };
      const resto = candidati.filter((c) => !(proposta.ids ?? [proposta.id]).includes(c.id));
      candidati.splice(0, candidati.length, proposta, ...resto);
    }
  }
  candidati.sort((a, b) => b.punteggio - a.punteggio || a.id - b.id);
  // Pagamento dei dipendenti: righe del registro. Le spese del registro
  // (anche di altri mesi) passano dalla proposta; con la spesa unica
  // (Metropolitan, AEAT) la fattura già in Spese si collega invece di
  // crearne un'altra.
  const registro = ctx.registro
    ? proponiRegistro(
        { importo: m.importo, dataContabile: m.dataContabile, categoria, fornitore, descrizione, persona, testo, testoN },
        ctx.registro,
      )
    : null;
  if (registro) {
    for (let i = candidati.length - 1; i >= 0; i--) {
      if (candidati[i].registro) candidati.splice(i, 1);
    }
    const fattura = registro.copertura ? candidati.find((c) => !c.ids && c.punteggio >= 50) : undefined;
    if (registro.copertura && fattura) {
      registro.copertura = {
        spesaId: fattura.id,
        categoria: fattura.categoria,
        fornitore: fattura.fornitore,
        descrizione: fattura.descrizione ?? "",
        mese: fattura.mese,
        anno: fattura.anno,
      };
      candidati.splice(candidati.indexOf(fattura), 1);
    }
  }

  return {
    registro,
    categoria,
    fornitore,
    fornitoreId: fornitoreMatch?.id ?? null,
    descrizione,
    escludi,
    origine,
    // la persona serve al registro solo per rimborsi, benefit e commissioni
    dipendenteId: persona && VOCI_REGISTRO.has(categoria) ? persona.id : null,
    dipendenteNome: persona && VOCI_REGISTRO.has(categoria) ? persona.nome : null,
    candidati: candidati.slice(0, 5),
  };
}
const MESI_BREVI = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];

// Include standard per le API dei movimenti
export const INCLUDE_MOVIMENTO = {
  abbinamenti: {
    include: {
      spesa: {
        select: {
          id: true,
          categoria: true,
          fornitore: true,
          descrizione: true,
          importo: true,
          mese: true,
          anno: true,
          pagamentoMensile: {
            select: { voce: true, dipendente: { select: { nome: true, cognome: true } } },
          },
        },
      },
      fattura: {
        select: { id: true, numero: true, importo: true, cliente: { select: { nome: true } } },
      },
      acconto: { select: { id: true, importo: true, fatturaId: true } },
      altroIngresso: { select: { id: true, fonte: true, importo: true, categoria: true } },
    },
    orderBy: { id: "asc" },
  },
  import: { select: { id: true, nomeFile: true, createdAt: true } },
} satisfies Prisma.MovimentoBancarioInclude;
export type MovimentoConAbbinamenti = Prisma.MovimentoBancarioGetPayload<{
  include: typeof INCLUDE_MOVIMENTO;
}>;


// ─── Riconciliazione entrate ─────────────────────────────────────────
type FatturaCtx = Prisma.FatturaGetPayload<{
  include: {
    cliente: { select: { id: true; nome: true } };
    acconti: { select: { importo: true } };
    abbinamentiBancari: { select: { movimentoId: true } };
  };
}>;
export interface ContestoEntrate {
  fatture: FatturaCtx[];
}

// Fatture che un bonifico può saldare: tutte quelle degli anni interessati
// (±1) non ancora collegate a un movimento bancario. Le già segnate
// incassate a mano restano candidate (storico): l'abbinamento crea
// l'acconto retroattivo senza toccare lo stato.
export async function caricaContestoEntrate(db: Db, anni: number[]): Promise<ContestoEntrate> {
  const anniEstesi = Array.from(new Set(anni.flatMap((a) => [a - 1, a, a + 1])));
  const fatture = anniEstesi.length
    ? await db.fattura.findMany({
        where: { anno: { in: anniEstesi }, origine: { not: "sales" }, annullata: false, stato: "emessa" },
        include: {
          cliente: { select: { id: true, nome: true } },
          acconti: { select: { importo: true } },
          abbinamentiBancari: { select: { movimentoId: true } },
        },
      })
    : [];
  return { fatture };
}

// ─── Riferimenti alla fattura nel testo del bonifico ─────────────────
// Numeri citati per intero: "F202685", "Factura F20266", "n. 202649 202671"
// (senza F), "F2026-105", "F 2026 105", "2026/105", "105/2026". Numeri
// corti dopo una parola chiave ("fattura 105", "factura nº 105", "fra 95"):
// si confrontano col solo progressivo della fattura. Mesi citati
// ("septiembre26", "Julio 2026") per scegliere tra fatture uguali di mesi
// diversi. Tutto normalizzato in maiuscolo senza spazi né trattini.
export const normNumero = (n: string | null | undefined) =>
  String(n ?? "")
    .toUpperCase()
    .replace(/[\s\-_./]/g, "");

type Serie = "F" | "R" | "PF";
const serieDiPrefisso = (p: string | undefined): Serie => (p === "R" ? "R" : p === "PF" ? "PF" : "F");
export interface RiferimentiBonifico {
  interi: { serie: Serie; cifre: string }[];
  corti: number[];
  mesi: { mese: number; anno: number | null }[];
}
const MESI_CITATI: Record<string, number> = {
  enero: 1, gennaio: 1, ene: 1, gen: 1, febrero: 2, febbraio: 2, feb: 2, marzo: 3, mar: 3, abril: 4, aprile: 4, abr: 4, apr: 4,
  mayo: 5, maggio: 5, may: 5, mag: 5, junio: 6, giugno: 6, jun: 6, giu: 6, julio: 7, luglio: 7, jul: 7, lug: 7, agosto: 8, ago: 8,
  septiembre: 9, setiembre: 9, settembre: 9, sep: 9, sept: 9, set: 9, sett: 9, octubre: 10, ottobre: 10, oct: 10, ott: 10,
  noviembre: 11, novembre: 11, nov: 11, diciembre: 12, dicembre: 12, dic: 12,
};
const MESI_INTERI = new Set(Object.keys(MESI_CITATI).filter((k) => k.length > 4));

export function estraiRiferimenti(testo: string): RiferimentiBonifico {
  const T = testo.toUpperCase().replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g, " "); // via le date
  const interi = new Map<string, { serie: Serie; cifre: string }>();
  const addIntero = (prefisso: string | undefined, cifre: string) => {
    const serie = serieDiPrefisso(prefisso);
    interi.set(`${serie}${cifre}`, { serie, cifre });
  };
  // prefisso + anno + progressivo, con o senza separatori: F202685, F 2026 105, F2026-105, PF-2026/12, R20262
  for (const m of T.matchAll(/(?<![A-Z0-9])([A-Z]{1,3})\s*[-_./]?\s*(20\d{2})\s*[-_./]?\s*(\d{1,4})(?![\d])/g)) addIntero(m[1], m[2] + m[3]);
  // prefisso F + cifre qualsiasi (formati senza anno): F000105
  for (const m of T.matchAll(/(?<![A-Z0-9])F\s?[-_]?(\d{5,8})(?![\d])/g)) addIntero("F", m[1]);
  // solo cifre che iniziano con l'anno: 202649; anno/progressivo: 2026/105, 105/2026
  for (const m of T.matchAll(/(?<![\dA-Z])(20\d{2}\d{2,4})(?![\d])/g)) addIntero(undefined, m[1]);
  for (const m of T.matchAll(/(?<![\dA-Z])(20\d{2})\s*\/\s*(\d{1,4})(?![\d])/g)) addIntero(undefined, m[1] + m[2]);
  for (const m of T.matchAll(/(?<![\dA-Z])(\d{1,4})\s*\/\s*(20\d{2})(?![\d])/g)) addIntero(undefined, m[2] + m[1]);
  // numero corto (1-3 cifre, anche "000105") dopo una parola chiave, in
  // spagnolo, italiano o inglese: factura nº 105, fattura n. 105, fatt. 95,
  // ft 105, F.T. 105, fra 105, F105, invoice 12; fino a tre numeri in fila
  // ("fatture 105 e 106", "fatt. 105-106"). Non un importo ("fattura 105,50").
  const corti = new Set<number>();
  const NUM = String.raw`0*(\d{1,3})(?![\d.,]?\d)`;
  const SEP = String.raw`\s*(?:,|;|E|Y|&|\+|-|/|AND)\s*`;
  const reCorti = new RegExp(
    String.raw`(?<![A-Z])(?:FACTURAS?|FATTUR[AE]|FATT|FACT|FRA|F\.?T\.?|INVOICES?|INV|NUMERO|NUM|NR|N[ºO°]?|F)\.?\s*(?:N[ºO°]?\.?|NR\.?|NUM\.?|NUMERO)?\s*${NUM}(?:${SEP}${NUM})?(?:${SEP}${NUM})?`,
    "g",
  );
  for (const m of T.matchAll(reCorti)) {
    for (const g of m.slice(1)) {
      const n = g ? parseInt(g, 10) : 0;
      if (n > 0) corti.add(n);
    }
  }
  // mesi citati: nome intero sempre, abbreviazione solo con l'anno accanto
  const mesi: { mese: number; anno: number | null }[] = [];
  for (const m of norm(testo).matchAll(/\b([a-z]{3,10})\s*(20\d{2}|\d{2})?\b/g)) {
    const mese = MESI_CITATI[m[1]];
    if (!mese) continue;
    const anno = m[2] ? (m[2].length === 2 ? 2000 + parseInt(m[2], 10) : parseInt(m[2], 10)) : null;
    if (anno === null && !MESI_INTERI.has(m[1])) continue;
    mesi.push({ mese, anno });
  }
  return { interi: Array.from(interi.values()), corti: Array.from(corti), mesi };
}
// Compatibilità: i numeri interi citati, nella vecchia forma "F202685"
export const estraiNumeriFattura = (testo: string) => estraiRiferimenti(testo).interi.map((r) => `${r.serie}${r.cifre}`);

// Come si può citare una fattura: serie (F / R / PF), cifre complete e
// progressivo. "F2026105" dell'anno 2026 → cifre 2026105 (anche 26105), progressivo 105.
export function chiaviFattura(numero: string | null | undefined, anno: number) {
  const n = normNumero(numero);
  const m = n.match(/^([A-Z]*)(\d+)$/);
  if (!m) return null;
  const serie = serieDiPrefisso(m[1]);
  const cifre = new Set([m[2]]);
  let prog: number | null = null;
  const aaaa = String(anno);
  const aa = aaaa.slice(2);
  if (m[2].length > 4 && m[2].startsWith(aaaa)) prog = parseInt(m[2].slice(4), 10);
  else if (m[2].length > 2 && m[2].startsWith(aa)) prog = parseInt(m[2].slice(2), 10);
  if (prog !== null && Number.isFinite(prog)) {
    cifre.add(`${aaaa}${prog}`);
    cifre.add(`${aa}${prog}`);
  } else prog = null;
  return { serie, cifre, prog };
}

const PAROLE_VUOTE = new Set([
  "srl", "srls", "sas", "snc", "spa", "sl", "slu", "sa", "ltd", "limited", "di", "de", "del", "della",
  "e", "and", "the", "il", "la", "lo", "le", "gli", "dott", "dr", "studio", "ditta", "societa", "società",
  "responsabilita", "responsabilità", "limitata", "societa", "club", "asd", "ass", "sportiva", "dilettantistica",
]);
// Parole del nome cliente da cercare nel testo del bonifico: almeno 3
// lettere, oppure sigle con cifre ("b2", "3d"); via le forme societarie.
const tokenCliente = (nome: string) =>
  norm(nome)
    .split(" ")
    .filter((t) => (t.length >= 3 || (t.length === 2 && /\d/.test(t))) && !PAROLE_VUOTE.has(t));

// Entrate che non sono incassi di fatture
const REGOLE_ALTRO: { re: RegExp; categoria: CategoriaAltroIngresso | "escludi" }[] = [
  { re: /CASHBACK|BONIF\. ?DEVOLUCION|DEVOLUCI[OÓ]N IMPUESTOS|PROMOCI[OÓ]N COMERCIAL/i, categoria: "cashback" },
  { re: /DEVOLUCIONES TRIBUTARIAS|AEAT|AGENCIA TRIBUTARIA|HACIENDA|TRIBUTOS/i, categoria: "rimborso_tasse" },
  { re: /TARJETA VIRTUAL|TRASPASO|RECARGA|TRANSFERENCIA INTERNA|ABONO .*TARJETA/i, categoria: "escludi" },
  { re: /APORTACI[OÓ]N|APORTE .*SOCIO|AMPLIACI[OÓ]N CAPITAL/i, categoria: "apporto_socio" },
];

// Importo "simile": commissioni bancarie trattenute sul bonifico estero (in
// meno: 2 % dell'importo, almeno 3 €, al massimo 30 €) o arrotondamento (in
// più: fino a 1 €).
const importoSimile = (bonifico: number, fattura: number) => {
  const diff = bonifico - fattura;
  return diff < 0 ? -diff <= Math.min(30, Math.max(3, fattura * 0.02)) : diff <= 1;
};
const MOTIVI_IMPORTO_ESATTO = ["importo", "residuo"];
const fmtEuro = (n: number) => `${n < 0 ? "−" : "+"}${Math.abs(n).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const etichetta = (c: FatturaCandidata) => `N. ${c.numero ?? c.id} (${c.cliente})`;

export function suggerisciEntrata(m: MovimentoLike, ctx: ContestoEntrate): SuggerimentoEntrata {
  const testo = testoMovimento(m);
  const testoN = norm(testo);
  const { mese, anno } = meseAnno(m.dataContabile);
  const cents = centesimi(m.importo);

  const altro = REGOLE_ALTRO.find((r) => r.re.test(testo));
  if (altro) {
    return {
      candidati: [],
      proposti: [],
      certo: altro.categoria !== "escludi",
      altro: altro.categoria === "escludi" ? null : altro.categoria,
      escludi: altro.categoria === "escludi",
      motivo: altro.categoria === "escludi" ? "Giroconto o movimento tecnico: da escludere" : "Non è l'incasso di una fattura",
    };
  }

  const rif = estraiRiferimenti(testo);
  const candidati: FatturaCandidata[] = [];
  // fatture aperte per cliente, per cercare la combinazione che somma il bonifico
  const apertePerCliente = new Map<number, FatturaCandidata[]>();
  const nuovoCandidato = (f: FatturaCtx, dovuto: number, incassato: number, residuo: number): FatturaCandidata => ({
    id: f.id,
    numero: f.numero,
    cliente: f.cliente?.nome ?? "—",
    clienteId: f.cliente?.id ?? null,
    importo: dovuto,
    incassato,
    residuo,
    pagato: f.pagato,
    mese: f.mese,
    anno: f.anno,
    azienda: f.azienda,
    punteggio: 0,
    motivi: [],
  });
  for (const f of ctx.fatture) {
    if (f.abbinamentiBancari.length) continue;
    const incassato = f.acconti.reduce((t, a) => t + a.importo, 0);
    // il cliente paga il lordo (imponibile + IGIC)
    const dovuto = lordo(f);
    if (dovuto <= 0) continue; // rettificative negative, fatture a zero
    const residuo = f.pagato ? 0 : Math.max(0, dovuto - incassato);
    const c = nuovoCandidato(f, dovuto, incassato, residuo);
    const motivi = c.motivi;
    let p = 0;
    const chiavi = chiaviFattura(f.numero, f.anno);
    if (chiavi && rif.interi.some((r) => r.serie === chiavi.serie && chiavi.cifre.has(r.cifre))) {
      p += 100;
      motivi.push("numero citato");
    } else if (chiavi && chiavi.prog !== null && chiavi.serie === "F" && rif.corti.includes(chiavi.prog) && (f.anno === anno || f.anno === anno - 1)) {
      p += f.anno === anno ? 60 : 50;
      motivi.push("numero corto");
    }
    const tok = tokenCliente(f.cliente?.nome ?? "");
    const presenti = tok.filter((t) => testoN.includes(t));
    if (tok.length && presenti.length) {
      p += presenti.length === tok.length ? 50 : presenti.length >= 2 ? 45 : 30;
      motivi.push("cliente");
    }
    const diffMesi = (anno - f.anno) * 12 + (mese - f.mese); // >0 = bonifico dopo la fattura
    if (centesimi(dovuto) === cents) {
      p += 35;
      motivi.push("importo");
    } else if (residuo > 0 && centesimi(residuo) === cents) {
      p += 40;
      motivi.push("residuo");
    } else if (centesimi(f.importo) === cents && centesimi(f.importo) !== centesimi(dovuto)) {
      // pagato l'imponibile, dimenticando l'IGIC
      p += 25;
      motivi.push("importo senza IGIC");
      c.differenza = r2(m.importo - dovuto);
    } else {
      const base = residuo > 0 ? residuo : dovuto;
      if (importoSimile(m.importo, base)) {
        p += 20;
        motivi.push("importo simile");
        c.differenza = r2(m.importo - base);
      }
    }
    if (rif.mesi.some((x) => x.mese === f.mese && (x.anno === null || x.anno === f.anno))) {
      p += 15;
      motivi.push("mese citato");
    }
    // Fattura emessa dopo il bonifico: quasi mai è il suo incasso (es. 22/09
    // Jorbis 1.200 → F202687 di settembre, non F202694 del 01/10)
    const emessa = f.data ? f.data.getTime() : Date.UTC(f.anno, f.mese - 1, 1);
    const dopo = emessa > m.dataContabile.getTime();
    if (!dopo && diffMesi >= 0 && diffMesi <= 2) {
      p += 10;
      motivi.push("mese");
    } else if (dopo) {
      p -= 40;
      motivi.push("emessa dopo");
    } else if (diffMesi > 6) p -= 10;
    if (f.pagato && !motivi.includes("numero citato")) p -= 10; // meglio le aperte
    c.punteggio = p;
    if (!dopo && residuo > 0 && c.clienteId !== null) {
      const lista = apertePerCliente.get(c.clienteId) ?? [];
      lista.push(c);
      apertePerCliente.set(c.clienteId, lista);
    }
    if (p > 0) candidati.push(c);
  }
  const ordina = () => candidati.sort((a, b) => b.punteggio - a.punteggio || b.anno - a.anno || b.mese - a.mese);
  ordina();

  // Proposta: le fatture citate per numero; altrimenti la migliore se è
  // convincente (cliente + importo); se un cliente ha più fatture che sommate
  // fanno il bonifico, tutte quelle. Senza nome né numero: l'unica fattura
  // aperta con lo stesso importo, poi la somma di fatture di un cliente,
  // poi l'imponibile senza IGIC o un importo simile (da confermare).
  let citate = candidati.filter((c) => c.motivi.includes("numero citato"));
  if (!citate.length) {
    // numero corto: se più fatture hanno lo stesso progressivo (anni diversi), la più recente
    const corte = candidati.filter((c) => c.motivi.includes("numero corto"));
    const perProg = new Map<number, FatturaCandidata>();
    for (const c of corte) {
      const prog = chiaviFattura(c.numero, c.anno)?.prog ?? -1;
      const gia = perProg.get(prog);
      if (!gia || c.anno > gia.anno || (c.anno === gia.anno && c.punteggio > gia.punteggio)) perProg.set(prog, c);
    }
    citate = Array.from(perProg.values());
  }
  let proposti: FatturaCandidata[] = [];
  let spiegazione = "";
  const top = candidati[0];
  if (citate.length) proposti = citate;
  else if (top && top.punteggio >= 75) proposti = [top];
  else if (top && top.motivi.includes("cliente")) {
    // combinazione di fatture dello stesso cliente che quadra l'importo
    const stesse = candidati.filter((c) => c.clienteId === top.clienteId && c.motivi.includes("cliente")).slice(0, 6);
    const combo = trovaCombinazione(stesse, cents);
    if (combo.length > 1) proposti = combo;
  }
  if (!proposti.length && !(top && top.motivi.includes("cliente"))) {
    // Nessun nome riconosciuto: si ragiona sull'importo, solo tra le fatture
    // aperte emesse prima del bonifico e negli ultimi sei mesi (le più
    // vecchie restano nell'elenco dei candidati). Sempre «da confermare».
    const mesiPrima = (c: FatturaCandidata) => (anno - c.anno) * 12 + (mese - c.mese);
    const aperta = (c: FatturaCandidata) => !c.pagato && c.residuo > 0 && !c.motivi.includes("emessa dopo") && mesiPrima(c) <= 6;
    const stessoCliente = (lista: FatturaCandidata[]) => lista.every((c) => c.clienteId !== null && c.clienteId === lista[0].clienteId);
    const numeroDi = (c: FatturaCandidata) => "N. " + (c.numero ?? c.id);
    const esatte = candidati.filter((c) => aperta(c) && c.motivi.some((x) => MOTIVI_IMPORTO_ESATTO.includes(x)));
    if (esatte.length === 1) {
      proposti = esatte;
      spiegazione = `Nessun nome riconosciuto: stesso importo della fattura ${etichetta(esatte[0])}, l'unica aperta con questa cifra. Da confermare`;
    } else if (esatte.length > 1 && stessoCliente(esatte)) {
      proposti = [esatte[0]];
      spiegazione = `Stesso importo di ${esatte.length} fatture aperte di ${esatte[0].cliente}: proposta ${esatte[0].motivi.includes("mese citato") ? "quella del mese citato" : "la più recente prima del bonifico"} (${numeroDi(esatte[0])}). Da confermare`;
    } else if (esatte.length > 1) {
      const [a, b] = esatte;
      if (a.punteggio - b.punteggio >= 15) {
        proposti = [a];
        spiegazione = `Stesso importo di più fatture aperte: ${etichetta(a)} è la più vicina per data${a.motivi.includes("mese citato") ? " e mese citato" : ""}. Da confermare`;
      } else spiegazione = `Stesso importo di più fatture aperte (${esatte.slice(0, 3).map(etichetta).join(", ")}): scegli tu`;
    } else {
      // somma di 2-3 fatture aperte degli ultimi sei mesi di uno stesso cliente
      const combos: FatturaCandidata[][] = [];
      for (const lista of apertePerCliente.values()) {
        const utili = lista
          .filter(aperta)
          .sort((x, y) => y.anno - x.anno || y.mese - x.mese)
          .slice(0, 8);
        if (utili.length < 2) continue;
        const combo = trovaCombinazione(utili, cents);
        if (combo.length > 1 && combo.length <= 3) combos.push(combo);
      }
      if (combos.length) {
        for (const combo of combos)
          for (const c of combo) {
            c.punteggio += 30;
            c.motivi.push("somma fatture");
            if (!candidati.includes(c)) candidati.push(c);
          }
        ordina();
        if (combos.length === 1) {
          proposti = combos[0];
          spiegazione = `La somma delle fatture ${combos[0].map(numeroDi).join(" + ")} di ${combos[0][0].cliente} fa esattamente il bonifico. Da confermare`;
        } else spiegazione = `Il bonifico è la somma di più fatture di ${combos.map((k) => k[0].cliente).join(" o di ")}: scegli tu`;
      } else {
        const senzaIgic = candidati.filter((c) => aperta(c) && c.motivi.includes("importo senza IGIC"));
        const simili = candidati.filter((c) => aperta(c) && c.motivi.includes("importo simile"));
        if (senzaIgic.length === 1 || (senzaIgic.length > 1 && stessoCliente(senzaIgic))) {
          proposti = [senzaIgic[0]];
          spiegazione = `Importo pari all'imponibile della fattura ${etichetta(senzaIgic[0])}: pagata senza IGIC? Da confermare`;
        } else if (!senzaIgic.length && (simili.length === 1 || (simili.length > 1 && stessoCliente(simili)))) {
          proposti = [simili[0]];
          spiegazione = `Importo simile alla fattura ${etichetta(simili[0])} (differenza ${fmtEuro(simili[0].differenza ?? 0)}): commissioni bancarie? Da confermare`;
        } else if (senzaIgic.length + simili.length > 1) {
          spiegazione = `Importo vicino a più fatture aperte (${[...senzaIgic, ...simili].slice(0, 3).map(etichetta).join(", ")}): scegli tu`;
        }
      }
    }
  }
  const somma = proposti.reduce((t, c) => t + (c.residuo > 0 ? c.residuo : c.importo), 0);
  const quadra = proposti.length > 0 && Math.abs(centesimi(somma) - cents) <= 5;
  const certo = quadra && (citate.length > 0 || proposti.every((c) => c.motivi.includes("cliente")));
  let motivo = "";
  if (!candidati.length) motivo = "Nessuna fattura compatibile: scegli dall'elenco o registra un altro ingresso";
  else if (certo) motivo = citate.length ? "Numero di fattura citato nel bonifico, importo che quadra" : "Cliente e importo che quadrano";
  else if (spiegazione) motivo = spiegazione;
  else if (proposti.length) motivo = quadra ? "Proposta da confermare" : `Proposta da confermare: ${somma < m.importo ? "resta un residuo" : "il bonifico è minore"}`;
  else motivo = "Fatture possibili: scegli quella giusta";
  // le proposte in testa all'elenco
  const idProposti = new Set(proposti.map((c) => c.id));
  const elenco = [...proposti, ...candidati.filter((c) => !idProposti.has(c.id))];
  return { candidati: elenco.slice(0, 8), proposti: proposti.map((c) => c.id), certo, altro: null, escludi: false, motivo };
}

// Sottoinsieme di fatture (max 8) la cui somma dei residui è l'importo
function trovaCombinazione(fatture: FatturaCandidata[], cents: number): FatturaCandidata[] {
  const n = Math.min(fatture.length, 8);
  let best: FatturaCandidata[] = [];
  for (let mask = 1; mask < 1 << n; mask++) {
    let somma = 0;
    const sel: FatturaCandidata[] = [];
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) {
        const c = fatture[i];
        somma += centesimi(c.residuo > 0 ? c.residuo : c.importo);
        sel.push(c);
      }
    }
    if (Math.abs(somma - cents) <= 5 && (best.length === 0 || sel.length < best.length)) best = sel;
  }
  return best;
}

// ─── Effetti dell'incasso di una fattura (come il PATCH di /api/fatture) ──
// Quando lo stato "pagato" cambia: commissione del commerciale.
export const NOTA_BANCA = "Incasso da banca";
export const NOTA_GIA_INCASSATA = "fattura già segnata incassata a mano";
export async function dopoCambioIncasso(prisma: PrismaClient, fatturaId: number, primaPagato: boolean) {
  const f = await prisma.fattura.findUnique({
    where: { id: fatturaId },
    include: { cliente: { select: { nome: true } } },
  });
  if (!f || f.pagato === primaPagato) return;
  await syncCommissioneFattura(prisma, f.id);
}
