"use client";

import { useEffect, useState } from "react";
import { FileDown, X } from "lucide-react";
import type { FatturaDettaglio } from "@/lib/fatture";
import type { ImpostazioniFatture } from "@/lib/impostazioni";
import {
  type LinguaCortesia,
  caricaFatturaECfg,
  nomeFileCortesia,
  scaricaCopiaCortesia,
} from "@/lib/fattura-pdf";
import { NOME_LINGUA } from "@/lib/traduci";
import { EditorTestiCortesia, StatoTraduzione, useTestiCortesia } from "./TestiCortesia";

// Copia di cortesia di una fattura emessa, in italiano o in inglese. I testi
// scritti da noi si traducono dall'originale spagnolo e si rivedono qui prima
// di scaricare il PDF. Non si salva niente: la fattura resta quella.
export default function CopiaCortesiaModal({
  fatturaId,
  lingua,
  onClose,
}: {
  fatturaId: number;
  lingua: LinguaCortesia;
  onClose: () => void;
}) {
  const [dati, setDati] = useState<[FatturaDettaglio, ImpostazioniFatture] | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { testi, stato, set } = useTestiCortesia(dati, lingua);
  const traduce = stato === "carica" || stato === "traduce";

  useEffect(() => {
    let vivo = true;
    caricaFatturaECfg(fatturaId)
      .then((d) => vivo && setDati(d))
      .catch((e) => vivo && setErrore(e instanceof Error ? e.message : "Fattura non trovata"));
    return () => {
      vivo = false;
    };
  }, [fatturaId]);

  const scarica = async () => {
    if (!dati || !testi) return;
    setBusy(true);
    try {
      await scaricaCopiaCortesia(dati[0], dati[1], lingua, testi);
      onClose();
    } catch {
      setErrore("Non sono riuscito a creare il PDF.");
    } finally {
      setBusy(false);
    }
  };

  const f = dati?.[0];
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="glass-modal rounded-2xl w-full max-w-2xl p-6 space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-900">Copia di cortesia in {NOME_LINGUA[lingua]}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700" title="Chiudi">
            <X className="w-5 h-5" />
          </button>
        </div>

        {f && (
          <div className="text-sm text-gray-600 bg-gray-50 rounded-lg px-3 py-2">
            <div className="font-semibold text-gray-900">
              Fattura {f.numero ?? "—"} · {f.cliente?.nome ?? "—"}
            </div>
            <div className="text-xs mt-0.5">
              Stessi numeri, date, importi e QR dell&apos;originale. Sul PDF compare la dicitura che fa
              fede la fattura in spagnolo. Nome del file: {nomeFileCortesia(f, lingua)}
            </div>
          </div>
        )}

        <StatoTraduzione stato={stato} lingua={lingua} />
        {testi && <EditorTestiCortesia testi={testi} set={set} disabled={traduce} errore={stato === "errore"} />}

        {errore && (
          <div className="text-sm text-bad bg-bad/10 border border-bad/30 rounded-lg px-3 py-2">{errore}</div>
        )}

        <div className="flex gap-3 pt-2">
          <button onClick={onClose} className="btn btn-secondary flex-1">
            Annulla
          </button>
          <button
            onClick={scarica}
            disabled={!testi || traduce || busy}
            className="btn btn-primary flex-1 disabled:opacity-60"
          >
            <FileDown /> {busy ? "Creo il PDF…" : "Scarica la copia"}
          </button>
        </div>
      </div>
    </div>
  );
}
