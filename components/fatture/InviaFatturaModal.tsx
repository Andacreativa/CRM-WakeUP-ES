"use client";

import { useEffect, useState } from "react";
import { Mail, X } from "lucide-react";
import { dataIt, type FatturaDettaglio } from "@/lib/fatture";
import type { ImpostazioniFatture } from "@/lib/impostazioni";
import {
  type LinguaCortesia,
  caricaFatturaECfg,
  copiaProposta,
  messaggioFattura,
  nomeFileCortesia,
  nomeFilePDF,
  spedisciFattura,
  statoPosta,
} from "@/lib/fattura-pdf";
import { NOME_LINGUA } from "@/lib/traduci";
import { EditorTestiCortesia, StatoTraduzione, useTestiCortesia } from "./TestiCortesia";

// Invio della fattura ai clienti fuori dalla Spagna: con l'originale in
// spagnolo parte anche la copia di cortesia (italiano per l'Italia, inglese
// per gli altri paesi), i cui testi tradotti si rivedono qui. L'email esce
// nella lingua della copia; senza copia, in italiano come prima.
export default function InviaFatturaModal({
  fatturaId,
  onClose,
  onSent,
}: {
  fatturaId: number;
  onClose: () => void;
  onSent: (dataInvio: string) => void;
}) {
  const [dati, setDati] = useState<[FatturaDettaglio, ImpostazioniFatture] | null>(null);
  const [posta, setPosta] = useState<{ configurata: boolean; mittente: string | null } | null>(null);
  const [allega, setAllega] = useState(true);
  const [lingua, setLingua] = useState<LinguaCortesia>("it");
  const [errore, setErrore] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { testi, stato, set } = useTestiCortesia(dati, lingua, allega);
  const traduce = allega && (stato === "carica" || stato === "traduce");

  useEffect(() => {
    let vivo = true;
    Promise.all([caricaFatturaECfg(fatturaId), statoPosta()])
      .then(([d, p]) => {
        if (!vivo) return;
        const proposta = copiaProposta(d[0].cliente?.paese);
        setAllega(proposta !== null);
        setLingua(proposta ?? "it");
        setDati(d);
        setPosta(p);
      })
      .catch((e) => vivo && setErrore(e instanceof Error ? e.message : "Fattura non trovata"));
    return () => {
      vivo = false;
    };
  }, [fatturaId]);

  const f = dati?.[0];
  const cfg = dati?.[1];
  const msg = f && cfg ? messaggioFattura(f, cfg, allega ? { lingua, copia: lingua } : {}) : null;
  const conPosta = !!posta?.configurata;

  const invia = async () => {
    if (!f || !cfg || (allega && !testi)) return;
    setBusy(true);
    setErrore(null);
    try {
      const dataInvio = await spedisciFattura(f, cfg, allega && testi ? { lingua, testi } : null, conPosta);
      onSent(dataInvio);
    } catch (e) {
      setErrore(e instanceof Error ? e.message : "Non sono riuscito a inviare la fattura.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="glass-modal rounded-2xl w-full max-w-2xl p-6 space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-900">Invia la fattura {f?.numero ?? ""}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700" title="Chiudi">
            <X className="w-5 h-5" />
          </button>
        </div>

        {f && cfg && !msg && (
          <div className="text-sm text-bad bg-bad/10 border border-bad/30 rounded-lg px-3 py-2">
            Il cliente non ha un indirizzo email: completare l&apos;anagrafica.
          </div>
        )}

        {f && cfg && msg && (
          <div className="text-sm text-gray-600 bg-gray-50 rounded-lg px-3 py-2 space-y-0.5">
            <div>
              <span className="text-gray-400">A:</span> <strong className="text-gray-900">{msg.a}</strong>
            </div>
            <div>
              <span className="text-gray-400">Oggetto:</span> {msg.oggetto}
            </div>
            <div>
              <span className="text-gray-400">Allegati:</span> {nomeFilePDF(f, cfg)}
              {allega && <> · {nomeFileCortesia(f, lingua)}</>}
            </div>
            <div className="text-xs text-gray-500 pt-0.5">
              {conPosta
                ? `Parte da ${posta?.mittente ?? "la casella aziendale"}, con il testo in ${NOME_LINGUA[allega ? lingua : "it"]} delle Impostazioni.`
                : "Casella aziendale non collegata: si scaricano i PDF da allegare e si apre Gmail con il messaggio pronto."}
              {f.inviata && f.dataInvio ? ` Già inviata il ${dataIt(f.dataInvio)}.` : ""}
            </div>
          </div>
        )}

        {f && cfg && msg && (
          <div className="flex items-center gap-2 text-sm text-gray-700 flex-wrap">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={allega}
                onChange={(e) => setAllega(e.target.checked)}
                className="w-4 h-4"
                style={{ accentColor: "#e8308a" }}
              />
              Allega anche la copia di cortesia in
            </label>
            <select
              value={lingua}
              onChange={(e) => setLingua(e.target.value as LinguaCortesia)}
              disabled={!allega}
              className="border border-gray-200 rounded-lg px-2 py-1 text-sm bg-white disabled:opacity-50"
            >
              <option value="it">italiano</option>
              <option value="en">inglese</option>
            </select>
          </div>
        )}

        {allega && f && msg && (
          <>
            <StatoTraduzione stato={stato} lingua={lingua} />
            {testi && (
              <EditorTestiCortesia testi={testi} set={set} disabled={traduce} errore={stato === "errore"} />
            )}
          </>
        )}

        {errore && (
          <div className="text-sm text-bad bg-bad/10 border border-bad/30 rounded-lg px-3 py-2">{errore}</div>
        )}

        <div className="flex gap-3 pt-2">
          <button onClick={onClose} className="btn btn-secondary flex-1">
            Annulla
          </button>
          <button
            onClick={invia}
            disabled={!msg || traduce || busy || (allega && !testi)}
            className="btn btn-primary flex-1 disabled:opacity-60"
          >
            <Mail /> {busy ? "Invio…" : conPosta ? "Invia" : "Scarica i PDF e apri Gmail"}
          </button>
        </div>
      </div>
    </div>
  );
}
