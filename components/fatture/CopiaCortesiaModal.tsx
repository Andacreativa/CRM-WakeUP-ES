"use client";

import { useEffect, useState } from "react";
import { FileDown, X } from "lucide-react";
import type { FatturaDettaglio } from "@/lib/fatture";
import type { ImpostazioniFatture } from "@/lib/impostazioni";
import {
  type LinguaCortesia,
  type TestiCortesia,
  caricaFatturaECfg,
  nomeFileCortesia,
  scaricaCopiaCortesia,
  testiCortesia,
} from "@/lib/fattura-pdf";
import { NOME_LINGUA, traduciTesti } from "@/lib/traduci";

// Copia di cortesia di una fattura emessa, in italiano o in inglese. I testi
// scritti da noi si traducono dall'originale spagnolo e si rivedono qui prima
// di scaricare il PDF. Non si salva niente: la fattura resta quella.

const inputCls =
  "w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 disabled:bg-gray-50 disabled:text-gray-400";
const labelCls = "text-xs font-medium text-gray-600 block mb-1";

// Altezza del campo secondo la lunghezza del testo
const righeArea = (t: string) => Math.min(6, Math.max(1, Math.ceil(t.length / 80) + (t.match(/\n/g)?.length ?? 0)));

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
  const [testi, setTesti] = useState<TestiCortesia | null>(null);
  const [stato, setStato] = useState<"carica" | "traduce" | "fatta" | "errore">("carica");
  const [errore, setErrore] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nomeLingua = NOME_LINGUA[lingua];

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const [f, cfg] = await caricaFatturaECfg(fatturaId);
        if (!vivo) return;
        const orig = testiCortesia(f, cfg);
        setDati([f, cfg]);
        setTesti(orig);
        setStato("traduce");
        const fuori = await traduciTesti(
          [...orig.righe, orig.descrizione, orig.esenzione, orig.note, orig.piePagina],
          lingua,
        );
        if (!vivo) return;
        if (!fuori) {
          setStato("errore");
          return;
        }
        const n = orig.righe.length;
        setTesti({
          righe: fuori.slice(0, n),
          descrizione: fuori[n],
          esenzione: fuori[n + 1],
          note: fuori[n + 2],
          piePagina: fuori[n + 3],
        });
        setStato("fatta");
      } catch (e) {
        if (vivo) setErrore(e instanceof Error ? e.message : "Fattura non trovata");
      }
    })();
    return () => {
      vivo = false;
    };
  }, [fatturaId, lingua]);

  const set = (patch: Partial<TestiCortesia>) => setTesti((t) => (t ? { ...t, ...patch } : t));
  const traduce = stato === "carica" || stato === "traduce";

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
          <h2 className="text-lg font-bold text-gray-900">Copia di cortesia in {nomeLingua}</h2>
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

        <div className="text-[11px] min-h-4">
          {stato === "carica" && <span className="text-gray-400">Carico la fattura…</span>}
          {stato === "traduce" && <span className="text-gray-400">Traduzione in corso…</span>}
          {stato === "fatta" && <span className="text-gray-400">Tradotti in automatico: controllali</span>}
          {stato === "errore" && (
            <span className="text-bad">Traduzione non riuscita: scrivi i testi in {nomeLingua} a mano</span>
          )}
        </div>

        {testi && (
          <div className="space-y-3">
            <div>
              <label className={labelCls}>Righe</label>
              <div className="space-y-2">
                {testi.righe.map((r, i) => (
                  <textarea
                    key={i}
                    value={r}
                    rows={righeArea(r)}
                    disabled={traduce}
                    onChange={(e) =>
                      set({ righe: testi.righe.map((x, k) => (k === i ? e.target.value : x)) })
                    }
                    className={`${inputCls} resize-y`}
                  />
                ))}
              </div>
            </div>
            {(testi.descrizione || stato === "errore") && (
              <div>
                <label className={labelCls}>Descrizione dell&apos;operazione</label>
                <input
                  value={testi.descrizione}
                  disabled={traduce}
                  onChange={(e) => set({ descrizione: e.target.value })}
                  className={inputCls}
                />
              </div>
            )}
            {testi.esenzione && (
              <div>
                <label className={labelCls}>Dicitura di esenzione</label>
                <input
                  value={testi.esenzione}
                  disabled={traduce}
                  onChange={(e) => set({ esenzione: e.target.value })}
                  className={inputCls}
                />
              </div>
            )}
            {testi.note && (
              <div>
                <label className={labelCls}>Note di pagamento</label>
                <textarea
                  value={testi.note}
                  rows={righeArea(testi.note)}
                  disabled={traduce}
                  onChange={(e) => set({ note: e.target.value })}
                  className={`${inputCls} resize-y`}
                />
              </div>
            )}
            {testi.piePagina && (
              <div>
                <label className={labelCls}>Piè di pagina</label>
                <textarea
                  value={testi.piePagina}
                  rows={righeArea(testi.piePagina)}
                  disabled={traduce}
                  onChange={(e) => set({ piePagina: e.target.value })}
                  className={`${inputCls} resize-y`}
                />
              </div>
            )}
          </div>
        )}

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
