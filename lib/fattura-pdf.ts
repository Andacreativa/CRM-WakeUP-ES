import { fmt, MESI } from "./constants";
import { IMPOSTAZIONI_FATTURE_DEFAULT, compilaTesto, togliInciso, type ImpostazioniFatture } from "./impostazioni";
import { linkGmail } from "./utils";
import {
  leggiVoci,
  nomeFileDocumento,
  nonSoggetta,
  residuo,
  type FatturaDettaglio,
  type ImportiFattura,
} from "./fatture";

// PDF della singola fattura e messaggio email. I dati dell'emittente, la
// lingua, il colore e i testi arrivano da Impostazioni › Fatture.
// L'impostazione è quella delle fatture emesse finora con Billin: logo e
// dati dell'azienda a sinistra, QR tributario a destra, Cliente e Factura
// affiancati, tabella dei concetti, totali e metodi di pagamento.

type Lingua = "it" | "es" | "en";
type RGB = [number, number, number];

const MESI_L: Record<Lingua, string[]> = {
  it: MESI,
  es: [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
  ],
  en: [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ],
};

const T = {
  it: {
    titolo: "FATTURA",
    rettificativa: "FATTURA RETTIFICATIVA",
    bozza: "BOZZA",
    rettifica: "Rettifica la fattura n. {numero} del {data}",
    sostituisce: "Rettifica e sostituisce la fattura n. {numero} del {data}",
    numero: "N. fattura",
    data: "Data fattura",
    scadenza: "Scadenza",
    emittente: "Emittente",
    cliente: "CLIENTE",
    colonne: ["Concetti", "Q.tà", "Prezzo unit.", "Imp.", "Totale"],
    servizi: "Servizi",
    imponibile: "Imponibile",
    esente: "Esente",
    nonSoggetta: "Non soggetta",
    totale: "Totale",
    pagamento: "Metodi di pagamento",
    bonifico: "Bonifico bancario sul conto",
    swift: "Codice SWIFT",
    qr: "QR tributario",
    prova: "Ambiente di prova AEAT — senza valore fiscale",
    proforma: "FATTURA PROFORMA",
    numeroProforma: "N. proforma",
    dataProforma: "Data",
    validita: "Valida fino al",
    dicituraProforma: "Documento senza valore fiscale: non sostituisce la fattura.",
    cortesia: "COPIA DI CORTESIA",
    dicituraCortesia: "Copia di cortesia senza valore fiscale: fa fede la fattura originale in spagnolo.",
    locale: "it-IT",
  },
  es: {
    titolo: "FACTURA",
    rettificativa: "FACTURA RECTIFICATIVA",
    bozza: "BORRADOR",
    rettifica: "Rectifica la factura n.º {numero} de fecha {data}",
    sostituisce: "Rectifica y sustituye la factura n.º {numero} de fecha {data}",
    numero: "Nº de factura",
    data: "Fecha factura",
    scadenza: "Fecha vencimiento",
    emittente: "Emisor",
    cliente: "CLIENTE",
    colonne: ["Conceptos", "Cant.", "Precio uni.", "Imp.", "Total"],
    servizi: "Servicios",
    imponibile: "Base Imponible",
    esente: "Exenta",
    nonSoggetta: "No sujeta",
    totale: "Total",
    pagamento: "Métodos de pago",
    bonifico: "Transferencia bancaria al número de cuenta",
    swift: "Código SWIFT",
    qr: "QR tributario",
    prova: "Entorno de pruebas AEAT — sin validez fiscal",
    proforma: "FACTURA PROFORMA",
    numeroProforma: "Nº de proforma",
    dataProforma: "Fecha",
    validita: "Válida hasta",
    dicituraProforma: "Documento sin validez fiscal: no sustituye a la factura.",
    cortesia: "COPIA DE CORTESÍA",
    dicituraCortesia: "Copia de cortesía sin validez fiscal: prevalece la factura original en español.",
    locale: "es-ES",
  },
  en: {
    titolo: "INVOICE",
    rettificativa: "CORRECTIVE INVOICE",
    bozza: "DRAFT",
    rettifica: "Corrects invoice no. {numero} dated {data}",
    sostituisce: "Corrects and replaces invoice no. {numero} dated {data}",
    numero: "Invoice no.",
    data: "Invoice date",
    scadenza: "Due date",
    emittente: "From",
    cliente: "BILL TO",
    colonne: ["Items", "Qty", "Unit price", "Tax", "Total"],
    servizi: "Services",
    imponibile: "Net amount",
    esente: "Exempt",
    nonSoggetta: "Not subject",
    totale: "Total",
    pagamento: "Payment methods",
    bonifico: "Bank transfer to account",
    swift: "SWIFT code",
    qr: "QR tributario",
    prova: "AEAT test environment — no fiscal validity",
    proforma: "PROFORMA INVOICE",
    numeroProforma: "Proforma no.",
    dataProforma: "Date",
    validita: "Valid until",
    dicituraProforma: "Not a tax document: it does not replace the invoice.",
    cortesia: "COURTESY COPY",
    dicituraCortesia: "Courtesy copy with no tax value: the original invoice in Spanish is the valid one.",
    locale: "en-GB",
  },
};

// Il paese è salvato in italiano: sul PDF va nella lingua del documento
const PAESI_L: Record<string, { es: string; en: string }> = {
  Spagna: { es: "España", en: "Spain" },
  Italia: { es: "Italia", en: "Italy" },
  Francia: { es: "Francia", en: "France" },
  Germania: { es: "Alemania", en: "Germany" },
  Portogallo: { es: "Portugal", en: "Portugal" },
  "Regno Unito": { es: "Reino Unido", en: "United Kingdom" },
  Irlanda: { es: "Irlanda", en: "Ireland" },
  "Paesi Bassi": { es: "Países Bajos", en: "Netherlands" },
  Belgio: { es: "Bélgica", en: "Belgium" },
  Lussemburgo: { es: "Luxemburgo", en: "Luxembourg" },
  Austria: { es: "Austria", en: "Austria" },
  Svizzera: { es: "Suiza", en: "Switzerland" },
  "Stati Uniti": { es: "Estados Unidos", en: "United States" },
};
const paeseL = (paese: string | null | undefined, lingua: Lingua) =>
  !paese || paese === "Altro" ? "" : lingua === "it" ? paese : (PAESI_L[paese]?.[lingua] ?? paese);

export interface VoceFattura {
  descrizione: string;
  quantita: number;
  prezzo: number;
  imponibile: number;
}

const nomeImposta = (tipoIva: string) => (tipoIva.startsWith("igic") ? "IGIC" : "IVA");

// Quello che il PDF legge: una fattura (FatturaDettaglio) o una proforma
// portata in questa forma da lib/proforma-pdf.ts
export type DatiPdf = Pick<
  FatturaDettaglio,
  | "numero" | "data" | "scadenza" | "cliente" | "mese" | "anno" | "importo" | "tipoIva" | "iva"
  | "causaIgic" | "descrizione" | "voci" | "stato" | "vfQr" | "tipoFattura" | "tipoRettifica"
> &
  Partial<Pick<FatturaDettaglio, "richiesta" | "contratto" | "rettificaDi">>;

// Le righe sono quelle della fattura. Le fatture di prima non ne hanno: si
// leggono dalla richiesta collegata quando i conti tornano con l'importo,
// altrimenti la fattura è una riga sola.
export function vociFattura(
  f: Pick<DatiPdf, "mese" | "anno" | "voci" | "importo" | "richiesta" | "contratto">,
  lingua: Lingua = "it",
): VoceFattura[] {
  const periodo = `${MESI_L[lingua][f.mese - 1] ?? ""} ${f.anno}`.trim();
  const generica =
    f.richiesta?.descrizione?.trim() || f.contratto?.oggetto?.trim() || T[lingua].servizi;
  const proprie = leggiVoci(f.voci);
  if (proprie.length) {
    return proprie.map((v) => ({
      descrizione: v.descrizione || `${generica} · ${periodo}`,
      quantita: v.quantita,
      prezzo: v.prezzo,
      imponibile: Math.round(v.quantita * v.prezzo * 100) / 100,
    }));
  }
  if (f.richiesta) {
    try {
      const raw = JSON.parse(f.richiesta.voci || "[]") as { descrizione?: string; importo?: number }[];
      const voci = (Array.isArray(raw) ? raw : [])
        .map((v) => ({ descrizione: String(v.descrizione ?? "").trim(), importo: Number(v.importo) || 0 }))
        .filter((v) => v.descrizione || v.importo);
      const somma = voci.reduce((s, v) => s + v.importo, 0);
      if (voci.length && Math.abs(somma - f.importo) < 0.01) {
        return voci.map((v) => ({
          descrizione: v.descrizione || T[lingua].servizi,
          quantita: 1,
          prezzo: v.importo,
          imponibile: v.importo,
        }));
      }
    } catch {
      /* voci non leggibili: riga unica */
    }
  }
  return [
    {
      descrizione: `${generica} · ${periodo}`,
      quantita: 1,
      prezzo: f.importo,
      imponibile: f.importo,
    },
  ];
}

export function totaliFattura(f: { importo: number; iva: number }) {
  const imposta = Math.round(f.importo * (Number(f.iva) || 0)) / 100;
  return { imponibile: f.importo, imposta, totale: f.importo + imposta };
}

const hexToRgb = (hex: string): RGB => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [232, 48, 138];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

// Logo senza i margini bianchi o trasparenti intorno: così ha la stessa
// grandezza nel PDF qualunque sia il file caricato nelle Impostazioni.
async function caricaLogoRifilato(
  src: string,
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = src;
    await img.decode();
    const scala = Math.min(1, 1000 / img.naturalWidth);
    const w = Math.round(img.naturalWidth * scala);
    const h = Math.round(img.naturalHeight * scala);
    const tela = document.createElement("canvas");
    tela.width = w;
    tela.height = h;
    const ctx = tela.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    let x0 = w,
      y0 = h,
      x1 = -1,
      y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (px[i] > 244 && px[i + 1] > 244 && px[i + 2] > 244) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (x1 < 0) return null;
    const cw = x1 - x0 + 1;
    const ch = y1 - y0 + 1;
    const out = document.createElement("canvas");
    out.width = cw;
    out.height = ch;
    out.getContext("2d")?.drawImage(tela, x0, y0, cw, ch, 0, 0, cw, ch);
    return { dataUrl: out.toDataURL("image/jpeg", 0.92), width: cw, height: ch };
  } catch {
    return null;
  }
}

// Logo per gli sfondi scuri: PNG con trasparenza, preso com'è (niente
// rifilatura su bianco, che lo cancellerebbe)
async function caricaLogoPng(src: string): Promise<LogoPdf | null> {
  try {
    const res = await fetch(src);
    if (!res.ok) return null;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((ok, ko) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result));
      r.onerror = () => ko(r.error);
      r.readAsDataURL(blob);
    });
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    return { dataUrl, width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    return null;
  }
}

// Lingua del PDF (Impostazioni › PDF): vale per il foglio e per il nome del file
export const linguaPdf = (cfg: Pick<ImpostazioniFatture, "linguaDefault">): Lingua =>
  cfg.linguaDefault === "es" || cfg.linguaDefault === "en" ? cfg.linguaDefault : "it";

// «FACTURA RECTIFICATIVA» → «Factura Rectificativa»
const titoloFile = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

// Nome del file nella lingua del PDF: «Factura BRAbibione-Srl_F2026105.pdf»
export const nomeFilePDF = (
  f: {
    id: number;
    numero: string | null;
    stato?: string | null;
    tipoFattura?: string | null;
    cliente?: { nome: string } | null;
  },
  cfg: Pick<ImpostazioniFatture, "linguaDefault">,
) => {
  const lingua = linguaPdf(cfg);
  const L = T[lingua];
  const bozza = f.stato === "bozza" || !f.numero;
  const titolo = bozza ? L.bozza : f.tipoFattura && f.tipoFattura !== "F1" ? L.rettificativa : L.titolo;
  return nomeFileDocumento(titoloFile(titolo), f.cliente?.nome, f.numero ?? String(f.id));
};

export async function exportFatturaPDF(f: FatturaDettaglio, cfg: ImpostazioniFatture) {
  (await creaFatturaPDF(f, cfg)).save(nomeFilePDF(f, cfg));
}

// Logo già pronto per il PDF (immagine rifilata, misure in pixel). Nel
// browser lo prepara caricaLogoRifilato; sul server (email automatiche
// degli abbonamenti) lo passa lib/pdf-server.ts, che non ha canvas.
export interface LogoPdf {
  dataUrl: string;
  width: number;
  height: number;
}

export async function creaFatturaPDF(
  f: DatiPdf,
  cfg: ImpostazioniFatture,
  // proforma: stesso foglio, con titolo suo, «valida fino al» al posto della
  // scadenza e la dicitura che non è una fattura. cortesia: copia tradotta di
  // una fattura emessa (vedi copiaCortesia), con il segno e la dicitura che
  // fa fede l'originale; il QR resta, così il cliente la verifica all'AEAT.
  opts: { logo?: LogoPdf | null; logoBianco?: LogoPdf | null; proforma?: boolean; cortesia?: boolean } = {},
) {
  const lingua = linguaPdf(cfg);
  const L = T[lingua];
  const { default: jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");

  // Compresso: senza, il logo PNG e il QR entrano come pixel grezzi (2 MB a
  // foglio) e fattura + copia di cortesia superano i 4,5 MB che Vercel
  // accetta per richiesta, quindi l'email non parte
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  const W = 210,
    H = 297,
    ML = 15,
    MR = 15;
  const ACCENT = hexToRgb(cfg.colore || "#e8308a");
  const NAVY: RGB = [30, 41, 59];
  const DARK: RGB = [40, 40, 40];
  const GRAY: RGB = [85, 85, 85];
  const FONDO: RGB = [242, 242, 242];
  const TESTA: RGB = [158, 158, 158];
  const data = (d: string | null) =>
    d ? new Date(d).toLocaleDateString(L.locale, { day: "2-digit", month: "2-digit", year: "numeric" }) : "—";
  const bozza = f.stato === "bozza";
  const proforma = !!opts.proforma;
  const cortesia = !!opts.cortesia && !bozza && !proforma;
  const c = f.cliente;

  const logo =
    opts.logo !== undefined ? opts.logo : cfg.logoUrl ? await caricaLogoRifilato(cfg.logoUrl) : null;
  const rigaCitta = (cap?: string | null, citta?: string | null, prov?: string | null, paese?: string | null) =>
    [[cap, citta].filter(Boolean).join(" "), prov, paeseL(paese, lingua)].filter(Boolean).join(", ");

  // ── Impostazioni grafiche alternative (lib/fattura-pdf-stili.ts) ────────
  // Stessi dati e testi, foglio disegnato in modo diverso. Il classico segue.
  const stile = cfg.pdfStile || "classico";
  if (stile !== "classico") {
    const { disegnaStile, tonoDa } = await import("./fattura-pdf-stili");
    const logoBianco =
      opts.logoBianco !== undefined
        ? opts.logoBianco
        : cfg.logoBiancoUrl && stile !== "minimal"
          ? await caricaLogoPng(cfg.logoBiancoUrl)
          : null;
    const vociS = vociFattura(f, lingua);
    const totS = totaliFattura(f);
    const impS = nomeImposta(f.tipoIva);
    const zeroS = !(f.iva > 0);
    const etZeroS = nonSoggetta(f.causaIgic) ? L.nonSoggetta : L.esente;
    const conImpS = zeroS ? `${impS} ${etZeroS}` : `${impS} ${f.iva} %`;
    const numS = (n: number) => n.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const rettS = f.tipoFattura !== "F1";
    let qrPng: string | null = null;
    if (f.vfQr && !bozza && !proforma) {
      const { default: QRCode } = await import("qrcode");
      qrPng = await QRCode.toDataURL(f.vfQr, { errorCorrectionLevel: "M", margin: 0, scale: 8 });
    }
    const ibanS = cfg.iban.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();
    const dati: [string, string][] = [
      [proforma ? L.numeroProforma : L.numero, f.numero ?? "—"],
      [proforma ? L.dataProforma : L.data, data(f.data)],
    ];
    if (f.scadenza) dati.push([proforma ? L.validita : L.scadenza, data(f.scadenza)]);
    const note = [
      cortesia ? L.dicituraCortesia : "",
      proforma ? L.dicituraProforma : "",
      rettS && f.rettificaDi?.numero
        ? compilaTesto(f.tipoRettifica === "S" ? L.sostituisce : L.rettifica, {
            numero: f.rettificaDi.numero,
            data: data(f.rettificaDi.data),
          })
        : "",
    ].filter(Boolean);
    const capCitta = [cfg.cap, cfg.citta].filter(Boolean).join(" ");
    const provPaese = [cfg.provincia, paeseL(cfg.paese, lingua)].filter(Boolean).join(", ");
    // Pagamenti: intro, IBAN su riga sua in grassetto (con lo SWIFT), note
    const pagamento = [
      ...(cfg.iban
        ? [
            { t: L.bonifico },
            { t: ibanS, forte: true },
            ...(cfg.bic ? [{ t: `${L.swift}: ${cfg.bic}` }] : []),
          ]
        : []),
      ...cfg.noteDefault
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((r) => ({ t: r })),
    ];
    disegnaStile(stile, {
      doc,
      accent: ACCENT,
      tono: tonoDa(cfg.pdfTonoBanda, ACCENT),
      logo,
      logoBianco,
      qrPng,
      etQr: L.qr,
      prova: f.vfQr?.includes("prewww") ? L.prova : null,
      titolo: proforma ? L.proforma : rettS ? L.rettificativa : L.titolo,
      bozza: bozza ? L.bozza : cortesia ? L.cortesia : null,
      etEmittente: L.emittente,
      etCliente: L.cliente,
      azienda: {
        nome: cfg.ragioneSociale,
        righe: [cfg.nif, cfg.indirizzo, rigaCitta(cfg.cap, cfg.citta, cfg.provincia, cfg.paese)].filter(Boolean),
        righeStrette: [cfg.nif, cfg.indirizzo, capCitta, provPaese].filter(Boolean),
      },
      cliente: {
        nome: c?.nome ?? "—",
        righe: [c?.partitaIva, c?.via, rigaCitta(c?.cap, c?.citta, c?.provincia, c?.paese)].filter(
          (r): r is string => !!r,
        ),
      },
      dati,
      note,
      descr: (f.descrizione || cfg.vfDescrizioneDefault || "").trim(),
      colonne: L.colonne,
      righe: vociS.map((v) => [
        v.descrizione,
        numS(v.quantita),
        fmt(v.prezzo),
        zeroS ? etZeroS : `${f.iva} %`,
        fmt(v.imponibile),
      ]),
      totali: [
        [`${L.imponibile} ${conImpS}`, fmt(totS.imponibile)],
        [conImpS, fmt(totS.imposta)],
      ],
      totale: [L.totale, fmt(totS.totale)],
      esenzione: zeroS && cfg.testoEsenzione.trim() && !nonSoggetta(f.causaIgic) ? cfg.testoEsenzione.trim() : "",
      etPagamento: L.pagamento,
      pagamento,
      piePagina: cfg.piePagina.trim(),
    });
    return doc;
  }

  // ── Testata: logo, azienda e QR tributario ─────────────────────────────
  // Il QR va all'inizio della fattura (FAQ AEAT: «arriba, próximo al margen
  // superior, preferiblemente centrado o, si no, próximo al margen superior
  // izquierdo»); dove metterlo si sceglie in Impostazioni › PDF. Solo per le
  // fatture trasmesse da qui: quelle registrate a mano hanno il loro PDF
  // ufficiale altrove.
  //   centro_solo = QR da solo in cima, al centro; tutto il resto scende
  //   centro      = QR in cima al centro con il logo a fianco; azienda sotto
  //   sinistra    = QR primo elemento a sinistra, logo e azienda a destra
  //   destra      = com'era (il posto di Billin), fuori dalle posizioni FAQ
  const conQr = !!f.vfQr && !bozza && !proforma;
  const posQr = conQr ? cfg.pdfPosizioneQr || "destra" : null;
  const lato = 30;
  const qx = posQr === "sinistra" ? ML : posQr?.startsWith("centro") ? (W - lato) / 2 : W - MR - lato;
  const qy = posQr === "centro_solo" ? 18.5 : posQr === "centro" ? 20.5 : 25;
  // Di quanto scende il resto della testata per lasciare aria al QR
  const dy = posQr === "centro_solo" ? 36 : posQr === "centro" ? 14 : 0;
  const aziendaDestra = posQr === "sinistra";
  if (logo) {
    // Sta in un riquadro di 34×12 mm, senza deformarsi
    const k = Math.min(34 / logo.width, 12 / logo.height);
    const lw = logo.width * k;
    const lx = aziendaDestra ? W - MR - lw : ML + 2;
    doc.addImage(logo.dataUrl, "JPEG", lx, 24 + (posQr === "centro_solo" ? dy : 0), lw, logo.height * k);
  }
  const xA = aziendaDestra ? W - MR : ML;
  const alA = aziendaDestra ? { align: "right" as const } : {};
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...DARK);
  let y = (aziendaDestra ? 42 : 48) + dy;
  doc.text(cfg.ragioneSociale, xA, y, alA);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...GRAY);
  for (const r of [
    cfg.nif,
    cfg.indirizzo,
    [[cfg.cap, cfg.citta].filter(Boolean).join(" "), cfg.provincia, paeseL(cfg.paese, lingua)]
      .filter(Boolean)
      .join(", "),
  ]) {
    if (!r) continue;
    y += 4.6;
    doc.text(r, xA, y, alA);
  }

  // QR 30×30 mm (l'AEAT ammette da 30 a 40), dicitura sopra e sotto
  if (conQr && f.vfQr) {
    const { default: QRCode } = await import("qrcode");
    const png = await QRCode.toDataURL(f.vfQr, { errorCorrectionLevel: "M", margin: 0, scale: 8 });
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(...DARK);
    doc.text(L.qr, qx + lato / 2, qy - 2.5, { align: "center" });
    doc.addImage(png, "PNG", qx, qy, lato, lato);
    doc.text("VERI*FACTU", qx + lato / 2, qy + lato + 5, { align: "center" });
    if (f.vfQr.includes("prewww")) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(200, 30, 30);
      doc.text(L.prova, W - MR, 14, { align: "right" });
    }
  }

  // ── Cliente e Factura affiancati ───────────────────────────────────────
  const xD = 121;
  const yT = 76 + dy;
  const rett = f.tipoFattura !== "F1";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(...NAVY);
  doc.text(L.cliente, ML, yT);
  doc.text(proforma ? L.proforma : rett ? L.rettificativa : L.titolo, xD, yT);
  if (bozza) {
    doc.setTextColor(...ACCENT);
    doc.text(L.bozza, W - MR, yT, { align: "right" });
  }
  if (cortesia) {
    doc.setFontSize(9);
    doc.setTextColor(...ACCENT);
    doc.text(L.cortesia, W - MR, yT - 7, { align: "right" });
  }

  doc.setFontSize(10.5);
  doc.setTextColor(...DARK);
  let yc = 84.5 + dy;
  const nome = doc.splitTextToSize(c?.nome ?? "—", xD - ML - 8) as string[];
  doc.text(nome, ML, yc);
  yc += nome.length * 4.8 - 0.4;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...GRAY);
  for (const r of [
    c?.partitaIva,
    c?.via,
    [[c?.cap, c?.citta].filter(Boolean).join(" "), c?.provincia, paeseL(c?.paese, lingua)]
      .filter(Boolean)
      .join(", "),
  ]) {
    if (!r) continue;
    const parti = doc.splitTextToSize(r, xD - ML - 8) as string[];
    doc.text(parti, ML, yc);
    yc += parti.length * 4.5;
  }

  let yd = 84.5 + dy;
  const rigaDato = (etichetta: string, valore: string, forte = false) => {
    doc.setFont("helvetica", forte ? "bold" : "normal");
    doc.setFontSize(10.5);
    doc.setTextColor(...(forte ? DARK : GRAY));
    doc.text(etichetta, xD, yd);
    doc.text(valore, W - MR, yd, { align: "right" });
    yd += 6.8;
  };
  rigaDato(proforma ? L.numeroProforma : L.numero, f.numero ?? "—", true);
  rigaDato(proforma ? L.dataProforma : L.data, data(f.data));
  if (f.scadenza) rigaDato(proforma ? L.validita : L.scadenza, data(f.scadenza));
  if (proforma || cortesia) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8.5);
    doc.setTextColor(...GRAY);
    const righe = doc.splitTextToSize(
      proforma ? L.dicituraProforma : L.dicituraCortesia,
      W - MR - xD,
    ) as string[];
    doc.text(righe, xD, yd - 1);
    yd += righe.length * 3.6 + 2;
  }
  if (rett && f.rettificaDi?.numero) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8.5);
    doc.setTextColor(...GRAY);
    const t = compilaTesto(f.tipoRettifica === "S" ? L.sostituisce : L.rettifica, {
      numero: f.rettificaDi.numero,
      data: data(f.rettificaDi.data),
    });
    doc.text(doc.splitTextToSize(t, W - MR - xD) as string[], xD, yd - 1);
    yd += 6;
  }

  // ── Descrizione dell'operazione ────────────────────────────────────────
  y = Math.max(yc, yd) + 6;
  const descr = (f.descrizione || cfg.vfDescrizioneDefault || "").trim();
  if (descr) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(...DARK);
    const righe = doc.splitTextToSize(descr, W - ML - MR) as string[];
    doc.text(righe, ML, y);
    y += righe.length * 4.6 + 3;
  }

  // ── Concetti: testata grigia, corpo su fondo chiaro ────────────────────
  const imposta = nomeImposta(f.tipoIva);
  const zero = !(f.iva > 0);
  const etichettaZero = nonSoggetta(f.causaIgic) ? L.nonSoggetta : L.esente;
  const num = (n: number) => n.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const voci = vociFattura(f, lingua);
  const tot = totaliFattura(f);
  // Il fondo chiaro arriva fino ai totali, come un foglio unico
  const yTotali = 226;
  autoTable(doc, {
    head: [L.colonne],
    body: voci.map((v) => [
      v.descrizione,
      num(v.quantita),
      fmt(v.prezzo),
      zero ? etichettaZero : `${f.iva} %`,
      fmt(v.imponibile),
    ]),
    startY: y,
    styles: { fontSize: 9.5, cellPadding: { top: 3.4, bottom: 3.4, left: 2.6, right: 2.6 }, textColor: DARK },
    headStyles: { fillColor: TESTA, textColor: [255, 255, 255], fontStyle: "normal", fontSize: 8.5 },
    bodyStyles: { fillColor: FONDO },
    columnStyles: {
      0: { cellWidth: "auto" },
      1: { cellWidth: 14, halign: "right" },
      2: { cellWidth: 27, halign: "right" },
      3: { cellWidth: 24, halign: "left" },
      4: { cellWidth: 28, halign: "right" },
    },
    didParseCell: (d) => {
      if (d.section === "head" && (d.column.index === 1 || d.column.index === 2 || d.column.index === 4))
        d.cell.styles.halign = "right";
    },
    theme: "plain",
    margin: { left: ML, right: MR, bottom: H - yTotali + 6 },
  });
  const finale = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  if (doc.getNumberOfPages() === 1 && finale < yTotali - 6) {
    doc.setFillColor(...FONDO);
    doc.rect(ML, finale, W - ML - MR, yTotali - 6 - finale, "F");
  }
  doc.setPage(doc.getNumberOfPages());

  // ── Totali ─────────────────────────────────────────────────────────────
  const xT = xD;
  y = Math.max(yTotali, doc.getNumberOfPages() > 1 ? finale + 10 : 0) + 4;
  const rigaTot = (etichetta: string, valore: string) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(...DARK);
    doc.text(etichetta, xT + 3, y);
    doc.text(valore, W - MR, y, { align: "right" });
    y += 7.2;
  };
  const conImposta = zero ? `${imposta} ${etichettaZero}` : `${imposta} ${f.iva} %`;
  rigaTot(`${L.imponibile} ${conImposta}`, fmt(tot.imponibile));
  rigaTot(conImposta, fmt(tot.imposta));
  doc.setFillColor(...FONDO);
  doc.rect(xT, y - 2, W - MR - xT, 10, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...DARK);
  doc.text(L.totale, xT + 3, y + 4.6);
  doc.text(fmt(tot.totale), W - MR, y + 4.6, { align: "right" });
  y += 16;

  // ── Dicitura di esenzione (testo delle Impostazioni) ───────────────────
  if (zero && cfg.testoEsenzione.trim() && !nonSoggetta(f.causaIgic)) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8.5);
    doc.setTextColor(...GRAY);
    doc.text(doc.splitTextToSize(cfg.testoEsenzione.trim(), W - ML - MR) as string[], ML, y - 4);
  }

  // ── Metodi di pagamento ────────────────────────────────────────────────
  const iban = cfg.iban.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();
  const righePag = [
    cfg.iban ? `${L.bonifico} ${iban}${cfg.bic ? ` / ${L.swift}: ${cfg.bic}` : ""}` : "",
    cfg.noteDefault.trim(),
  ].filter(Boolean);
  const testoPag = righePag.flatMap((r) => doc.splitTextToSize(r, W - ML - MR - 5) as string[]);
  const hPag = 8 + testoPag.length * 4;
  doc.setFillColor(...FONDO);
  doc.rect(ML, y, W - ML - MR, hPag, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...DARK);
  doc.text(L.pagamento, ML + 2.5, y + 5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...GRAY);
  doc.text(testoPag, ML + 2.5, y + 9);

  // ── Piè di pagina: testo libero e numero di pagina ─────────────────────
  const pagine = doc.getNumberOfPages();
  for (let p = 1; p <= pagine; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(150, 150, 150);
    if (cfg.piePagina.trim())
      doc.text(doc.splitTextToSize(cfg.piePagina.trim(), W - ML - MR - 20) as string[], ML, H - 10);
    doc.setFontSize(9);
    doc.setTextColor(...DARK);
    doc.text(`${p} / ${pagine}`, W - MR, H - 10, { align: "right" });
  }

  return doc;
}

// ── Email ────────────────────────────────────────────────────────────────
// Destinatario, oggetto e testo del messaggio che accompagna la fattura.
// I testi si cambiano in Impostazioni › Email di invio fattura. Spagnolo per
// i clienti spagnoli, italiano per gli altri (come i solleciti). {riepilogo}
// nel testo è il riquadro con importo, scadenza e dati del bonifico; la
// versione solo testo serve al fallback mailto e a chi non legge l'HTML.
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// nota: riga in fondo al riquadro (es. «in allegato anche la copia di cortesia»)
export type Riepilogo = { importo: string[]; scadenza: string[] | null; bonifico: string[][]; nota?: string };

function riepilogoTesto(r: Riepilogo) {
  return (
    [r.importo, r.scadenza, ...r.bonifico]
      .filter((x): x is string[] => !!x)
      .map(([etichetta, valore]) => `${etichetta}: ${valore}`)
      .join("\n") + (r.nota ? `\n\n${r.nota}` : "")
  );
}

function riepilogoHtml(r: Riepilogo, colore: string) {
  const etichetta = "font-size:12px;line-height:18px;color:#6b7280;text-transform:uppercase;letter-spacing:0.5px";
  const scadenza = r.scadenza
    ? `<td align="right" valign="bottom" style="padding-bottom:3px">` +
      `<div style="${etichetta}">${esc(r.scadenza[0])}</div>` +
      `<div style="font-size:17px;line-height:24px;font-weight:bold;color:#111827">${esc(r.scadenza[1])}</div></td>`
    : "";
  // inline-block: sul telefono il valore scende intero sotto l'etichetta e
  // l'IBAN non si spezza a metà
  const bonifico = r.bonifico
    .map(
      ([e, v]) =>
        `<div style="padding:5px 0"><span style="display:inline-block;min-width:112px;font-size:13px;line-height:21px;color:#6b7280">${esc(e)}</span>` +
        `<span style="display:inline-block;font-size:15px;line-height:21px;font-weight:bold;color:#111827">${esc(v)}</span></div>`,
    )
    .join("");
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" ` +
    `style="border-collapse:collapse;margin:24px 0;background:#f7f7f8;border-top:3px solid ${colore}">` +
    `<tr><td style="padding:20px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>` +
    `<td valign="bottom"><div style="${etichetta}">${esc(r.importo[0])}</div>` +
    `<div style="font-size:28px;line-height:36px;font-weight:bold;color:#111827">${esc(r.importo[1])}</div></td>` +
    scadenza +
    `</tr></table></td></tr>` +
    (bonifico
      ? `<tr><td style="padding:14px 24px 16px;border-top:1px solid #e5e7eb">${bonifico}</td></tr>`
      : "") +
    (r.nota
      ? `<tr><td style="padding:12px 24px 16px;border-top:1px solid #e5e7eb;font-size:13px;line-height:20px;color:#4b5563">${esc(r.nota)}</td></tr>`
      : "") +
    `</table>`
  );
}

const paragrafiHtml = (testo: string) =>
  testo
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((p) => `<p style="margin:0 0 16px">${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");

export function corpoMessaggio(testo: string, v: Record<string, string>, riepilogo: Riepilogo, cfg: ImpostazioniFatture) {
  const colore = /^#[0-9a-f]{3,8}$/i.test(cfg.colore) ? cfg.colore : IMPOSTAZIONI_FATTURE_DEFAULT.colore;
  const parti = compilaTesto(testo, { ...v, riepilogo: "{riepilogo}" }).split("{riepilogo}");
  // Testo senza {riepilogo}: la nota non si perde, va in fondo
  if (parti.length === 1 && riepilogo.nota) {
    return {
      testo: `${parti[0].trimEnd()}\n\n${riepilogo.nota}`,
      html:
        `<div style="max-width:560px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:24px;color:#1f2937">` +
        paragrafiHtml(`${parti[0]}\n\n${riepilogo.nota}`) +
        `</div>`,
    };
  }
  return {
    testo: parti.join(riepilogoTesto(riepilogo)),
    html:
      `<div style="max-width:560px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:24px;color:#1f2937">` +
      parti.map(paragrafiHtml).join(riepilogoHtml(riepilogo, colore)) +
      `</div>`,
  };
}

// Lingua delle email: spagnolo ai clienti spagnoli, italiano agli altri;
// inglese quando parte la copia di cortesia in inglese
export type LinguaMail = "it" | "es" | "en";
const MAIL_L: Record<
  LinguaMail,
  { importo: string; scadenza: string; beneficiario: string; causale: string; documento: string; locale: string }
> = {
  it: { importo: "Importo", scadenza: "Scadenza", beneficiario: "Beneficiario", causale: "Causale", documento: "Fattura", locale: "it-IT" },
  es: { importo: "Importe", scadenza: "Vencimiento", beneficiario: "Beneficiario", causale: "Concepto", documento: "Factura", locale: "es-ES" },
  en: { importo: "Amount", scadenza: "Due date", beneficiario: "Beneficiary", causale: "Reference", documento: "Invoice", locale: "en-GB" },
};
const NOTA_COPIA: Record<LinguaMail, (copia: LinguaCortesia) => string> = {
  it: (c) =>
    `In allegato trova anche una copia di cortesia in ${c === "en" ? "inglese" : "italiano"}: fa fede la fattura originale in spagnolo.`,
  es: (c) =>
    `Se adjunta también una copia de cortesía en ${c === "en" ? "inglés" : "italiano"}: prevalece la factura original en español.`,
  en: (c) =>
    `A courtesy copy in ${c === "en" ? "English" : "Italian"} is also attached: the original invoice in Spanish is the valid one.`,
};

// es: true/false come prima (spagnolo/italiano), oppure la lingua
export const datiBonifico = (
  cfg: ImpostazioniFatture,
  numero: string,
  lingua: boolean | LinguaMail,
  documento?: string,
) => {
  const l = MAIL_L[lingua === true ? "es" : lingua === false ? "it" : lingua];
  return [
    ["IBAN", cfg.iban.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ")],
    [l.beneficiario, cfg.ragioneSociale],
    [l.causale, numero && `${documento ?? l.documento} ${numero}`],
  ].filter(([, valore]) => valore);
};

export function messaggioFattura(
  f: {
    numero: string | null;
    data: string | Date | null;
    scadenza: string | Date | null;
    importo: number;
    iva: number;
    cliente: { nome: string; paese: string; email?: string | null } | null;
  },
  cfg: ImpostazioniFatture,
  // lingua: quella dell'email se non si segue il paese; copia: lingua della
  // copia di cortesia allegata (aggiunge la nota nel riquadro)
  opts: { lingua?: LinguaMail; copia?: LinguaCortesia | null } = {},
): { a: string; oggetto: string; testo: string; html: string } | null {
  if (!f.cliente?.email) return null;
  const lingua: LinguaMail =
    opts.lingua ?? ((f.cliente.paese ?? "").toLowerCase() === "spagna" ? "es" : "it");
  const L = MAIL_L[lingua];
  const loc = L.locale;
  const v = {
    cliente: f.cliente.nome,
    numero: f.numero ?? "",
    data: f.data ? new Date(f.data).toLocaleDateString(loc) : "",
    importo: fmt(totaliFattura(f).totale),
    scadenza: f.scadenza ? new Date(f.scadenza).toLocaleDateString(loc) : "",
    iban: cfg.iban,
    azienda: cfg.ragioneSociale,
  };
  let oggetto = { it: cfg.invioOggettoIt, es: cfg.invioOggettoEs, en: cfg.invioOggettoEn }[lingua];
  let testo = { it: cfg.invioTestoIt, es: cfg.invioTestoEs, en: cfg.invioTestoEn }[lingua];
  if (!f.scadenza) {
    oggetto = togliInciso(oggetto, "{scadenza}");
    testo = togliInciso(testo, "{scadenza}");
  }
  return {
    a: f.cliente.email,
    oggetto: compilaTesto(oggetto, v),
    ...corpoMessaggio(
      testo,
      v,
      {
        importo: [L.importo, v.importo],
        scadenza: v.scadenza ? [L.scadenza, v.scadenza] : null,
        bonifico: datiBonifico(cfg, v.numero, lingua),
        nota: opts.copia ? NOTA_COPIA[lingua](opts.copia) : undefined,
      },
      cfg,
    ),
  };
}

// Sollecito: stessa impaginazione. L'importo è quanto manca da saldare, sul
// lordo: è la cifra che il cliente deve bonificare.
export function messaggioSollecito(
  f: ImportiFattura & {
    numero: string | null;
    scadenza: string | Date | null;
    acconti?: { importo: number }[];
    cliente: { nome: string; paese: string; email?: string | null } | null;
  },
  cfg: ImpostazioniFatture,
): { a: string; oggetto: string; testo: string; html: string } | null {
  if (!f.cliente?.email) return null;
  const es = (f.cliente.paese ?? "").toLowerCase() === "spagna";
  const v = {
    cliente: f.cliente.nome,
    numero: f.numero ?? "",
    importo: fmt(residuo(f)),
    scadenza: f.scadenza ? new Date(f.scadenza).toLocaleDateString(es ? "es-ES" : "it-IT") : "",
    iban: cfg.iban,
    azienda: cfg.ragioneSociale,
  };
  return {
    a: f.cliente.email,
    oggetto: compilaTesto(es ? cfg.sollecitoOggettoEs : cfg.sollecitoOggettoIt, v),
    ...corpoMessaggio(
      es ? cfg.sollecitoTestoEs : cfg.sollecitoTestoIt,
      v,
      {
        importo: [es ? "Importe pendiente" : "Importo da saldare", v.importo],
        scadenza: v.scadenza ? [es ? "Vencimiento" : "Scadenza", v.scadenza] : null,
        bonifico: datiBonifico(cfg, v.numero, es),
      },
      cfg,
    ),
  };
}

// ── Copie di cortesia ────────────────────────────────────────────────────
// La fattura emessa è in spagnolo e fa fede quella. Per il cliente se ne
// scarica una copia in italiano o in inglese: le scritte fisse arrivano da T,
// i testi nostri (righe, descrizione dell'operazione, dicitura di esenzione,
// note di pagamento, piè di pagina) si traducono e si rivedono nel modale.
export type LinguaCortesia = "it" | "en";

export interface TestiCortesia {
  righe: string[];
  descrizione: string;
  esenzione: string;
  note: string;
  piePagina: string;
}

// I testi come stanno sull'originale (nella lingua del PDF)
export function testiCortesia(f: FatturaDettaglio, cfg: ImpostazioniFatture): TestiCortesia {
  const zero = !(f.iva > 0);
  return {
    righe: vociFattura(f, linguaPdf(cfg)).map((v) => v.descrizione),
    descrizione: (f.descrizione || cfg.vfDescrizioneDefault || "").trim(),
    esenzione: zero && !nonSoggetta(f.causaIgic) ? cfg.testoEsenzione.trim() : "",
    note: cfg.noteDefault.trim(),
    piePagina: cfg.piePagina.trim(),
  };
}

// La fattura e le impostazioni con cui si disegna la copia: stessi numeri,
// lingua e testi della copia. Le righe restano quelle dell'originale.
export function copiaCortesia(
  f: FatturaDettaglio,
  cfg: ImpostazioniFatture,
  lingua: LinguaCortesia,
  t: TestiCortesia,
): [FatturaDettaglio, ImpostazioniFatture] {
  const voci = vociFattura(f, linguaPdf(cfg)).map((v, i) => ({
    descrizione: t.righe[i]?.trim() || v.descrizione,
    quantita: v.quantita,
    prezzo: v.prezzo,
  }));
  return [
    { ...f, descrizione: t.descrizione.trim(), voci: JSON.stringify(voci) },
    {
      ...cfg,
      linguaDefault: lingua,
      vfDescrizioneDefault: t.descrizione.trim(),
      testoEsenzione: t.esenzione.trim(),
      noteDefault: t.note.trim(),
      piePagina: t.piePagina.trim(),
    },
  ];
}

// «Fattura AVA-Arte-Vita_F2026110_it.pdf», «Invoice …_F2026110_en.pdf»
export const nomeFileCortesia = (
  f: Pick<FatturaDettaglio, "id" | "numero" | "tipoFattura" | "cliente">,
  lingua: LinguaCortesia,
) => {
  const L = T[lingua];
  const titolo = f.tipoFattura && f.tipoFattura !== "F1" ? L.rettificativa : L.titolo;
  return nomeFileDocumento(titoloFile(titolo), f.cliente?.nome, `${f.numero ?? f.id}_${lingua}`);
};

export async function scaricaCopiaCortesia(
  f: FatturaDettaglio,
  cfg: ImpostazioniFatture,
  lingua: LinguaCortesia,
  t: TestiCortesia,
) {
  const [fc, cfgc] = copiaCortesia(f, cfg, lingua, t);
  (await creaFatturaPDF(fc, cfgc, { cortesia: true })).save(nomeFileCortesia(f, lingua));
}

// ── Azioni pronte per i bottoni (lista e pannello) ───────────────────────
export async function caricaFatturaECfg(id: number): Promise<[FatturaDettaglio, ImpostazioniFatture]> {
  const [f, cfg] = await Promise.all([
    fetch(`/api/fatture/${id}`).then((r) => {
      if (!r.ok) throw new Error("Fattura non trovata");
      return r.json();
    }),
    fetch("/api/impostazioni/fatture").then((r) => r.json()),
  ]);
  return [f, cfg];
}

export async function scaricaFatturaPDF(id: number) {
  const [f, cfg] = await caricaFatturaECfg(id);
  await exportFatturaPDF(f, cfg);
}

// Stato della casella aziendale (Impostazioni › Posta): se è collegata
// l'email parte da lì, altrimenti si scaricano i PDF e si apre Gmail
export async function statoPosta(): Promise<{ configurata: boolean; mittente: string | null } | null> {
  return fetch("/api/mail")
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
}

// Quando la risposta non arriva dalla nostra route (che dice sempre il motivo)
export const erroreInvio = (status: number) =>
  status === 413
    ? "Invio non riuscito: i PDF allegati sono troppo pesanti (limite 4,5 MB)"
    : `Invio non riuscito (errore ${status})`;

export type CopiaDaInviare = { lingua: LinguaCortesia; testi: TestiCortesia };

// Manda la fattura al cliente e la segna come inviata; restituisce la data
// d'invio. Con «copia» allega anche la copia di cortesia e l'email parte
// nella lingua della copia. Nessuna conferma qui: la chiede chi chiama.
export async function spedisciFattura(
  f: FatturaDettaglio,
  cfg: ImpostazioniFatture,
  copia: CopiaDaInviare | null,
  postaConfigurata: boolean,
): Promise<string> {
  const msg = messaggioFattura(f, cfg, copia ? { lingua: copia.lingua, copia: copia.lingua } : {});
  if (!msg) throw new Error("Il cliente non ha un indirizzo email");
  const originale = await creaFatturaPDF(f, cfg);
  let docCopia: Awaited<ReturnType<typeof creaFatturaPDF>> | null = null;
  if (copia) {
    const [fc, cfgc] = copiaCortesia(f, cfg, copia.lingua, copia.testi);
    docCopia = await creaFatturaPDF(fc, cfgc, { cortesia: true });
  }

  if (postaConfigurata) {
    const b64 = (d: typeof originale) => d.output("datauristring").split("base64,")[1] ?? "";
    const res = await fetch(`/api/fatture/${f.id}/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pdf: b64(originale),
        filename: nomeFilePDF(f, cfg),
        copia:
          copia && docCopia
            ? { pdf: b64(docCopia), filename: nomeFileCortesia(f, copia.lingua), lingua: copia.lingua }
            : undefined,
      }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error ?? erroreInvio(res.status));
    return String(j.dataInvio);
  }

  originale.save(nomeFilePDF(f, cfg));
  if (copia && docCopia) docCopia.save(nomeFileCortesia(f, copia.lingua));
  window.open(linkGmail(msg.a, msg.oggetto, msg.testo), "_blank");
  const dataInvio = new Date().toISOString();
  await fetch(`/api/fatture/${f.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ inviata: true, dataInvio }),
  });
  return dataInvio;
}

// Invio semplice, con la conferma (clienti spagnoli: niente copia di
// cortesia). Restituisce la data d'invio, null se non parte.
export async function inviaFatturaMail(id: number): Promise<string | null> {
  const [[f, cfg], posta] = await Promise.all([caricaFatturaECfg(id), statoPosta()]);
  const msg = messaggioFattura(f, cfg);
  if (!msg) return null;
  const domanda = posta?.configurata
    ? `Inviare la fattura ${f.numero ?? ""} a ${msg.a}?\n\nParte da ${posta.mittente} con il PDF allegato.`
    : `Inviare la fattura ${f.numero ?? ""} a ${msg.a}?\n\nSi scarica il PDF da allegare e si apre Gmail con il messaggio pronto.`;
  if (!confirm(domanda)) return null;
  return spedisciFattura(f, cfg, null, !!posta?.configurata);
}

// Copia di cortesia proposta per l'email: nessuna ai clienti spagnoli,
// italiano per l'Italia (e se il paese manca), inglese per gli altri
export const copiaProposta = (paese: string | null | undefined): LinguaCortesia | null => {
  const p = (paese ?? "").trim().toLowerCase();
  if (p === "spagna") return null;
  return !p || p === "italia" ? "it" : "en";
};
