"use client";

import { useEffect, useState } from "react";
import type { FatturaDettaglio } from "@/lib/fatture";
import type { ImpostazioniFatture } from "@/lib/impostazioni";
import { type LinguaCortesia, type TestiCortesia, testiCortesia } from "@/lib/fattura-pdf";
import { NOME_LINGUA, traduciTesti } from "@/lib/traduci";

// Testi della copia di cortesia: si traducono dall'originale spagnolo la
// prima volta che serve una lingua, poi restano (anche le correzioni a mano)
// finché la finestra è aperta. Usato dalla copia da scaricare e dall'invio.

export type StatoTesti = "carica" | "traduce" | "fatta" | "errore";

export function useTestiCortesia(
  dati: [FatturaDettaglio, ImpostazioniFatture] | null,
  lingua: LinguaCortesia,
  attivo = true,
) {
  const [cache, setCache] = useState<
    Partial<Record<LinguaCortesia, { testi: TestiCortesia; errore: boolean }>>
  >({});
  const giaPronta = !!cache[lingua];

  // Una richiesta per volta: cambiando lingua (o spegnendo) quella in corso
  // si lascia cadere, e si riparte se si torna su una lingua non pronta
  useEffect(() => {
    if (!dati || !attivo || giaPronta) return;
    let vivo = true;
    const orig = testiCortesia(dati[0], dati[1]);
    traduciTesti([...orig.righe, orig.descrizione, orig.esenzione, orig.note, orig.piePagina], lingua).then(
      (fuori) => {
        if (!vivo) return;
        const n = orig.righe.length;
        const voce = fuori
          ? {
              testi: {
                righe: fuori.slice(0, n),
                descrizione: fuori[n],
                esenzione: fuori[n + 1],
                note: fuori[n + 2],
                piePagina: fuori[n + 3],
              },
              errore: false,
            }
          : { testi: orig, errore: true };
        setCache((c) => ({ ...c, [lingua]: voce }));
      },
    );
    return () => {
      vivo = false;
    };
  }, [dati, lingua, attivo, giaPronta]);

  const voce = cache[lingua];
  const stato: StatoTesti = !dati ? "carica" : !voce ? "traduce" : voce.errore ? "errore" : "fatta";
  const set = (patch: Partial<TestiCortesia>) =>
    setCache((c) => {
      const v = c[lingua];
      return v ? { ...c, [lingua]: { ...v, testi: { ...v.testi, ...patch } } } : c;
    });
  return { testi: voce?.testi ?? null, stato, set };
}

const inputCls =
  "w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 disabled:bg-gray-50 disabled:text-gray-400";
const labelCls = "text-xs font-medium text-gray-600 block mb-1";

// Altezza del campo secondo la lunghezza del testo
const righeArea = (t: string) =>
  Math.min(6, Math.max(1, Math.ceil(t.length / 80) + (t.match(/\n/g)?.length ?? 0)));

export function StatoTraduzione({ stato, lingua }: { stato: StatoTesti; lingua: LinguaCortesia }) {
  return (
    <div className="text-[11px] min-h-4">
      {stato === "carica" && <span className="text-gray-400">Carico la fattura…</span>}
      {stato === "traduce" && <span className="text-gray-400">Traduzione in {NOME_LINGUA[lingua]} in corso…</span>}
      {stato === "fatta" && <span className="text-gray-400">Tradotti in automatico: controllali</span>}
      {stato === "errore" && (
        <span className="text-bad">
          Traduzione non riuscita: scrivi i testi in {NOME_LINGUA[lingua]} a mano
        </span>
      )}
    </div>
  );
}

export function EditorTestiCortesia({
  testi,
  set,
  disabled,
  errore,
}: {
  testi: TestiCortesia;
  set: (patch: Partial<TestiCortesia>) => void;
  disabled?: boolean;
  errore?: boolean;
}) {
  return (
    <div className="space-y-3">
      <div>
        <label className={labelCls}>Righe</label>
        <div className="space-y-2">
          {testi.righe.map((r, i) => (
            <textarea
              key={i}
              value={r}
              rows={righeArea(r)}
              disabled={disabled}
              onChange={(e) => set({ righe: testi.righe.map((x, k) => (k === i ? e.target.value : x)) })}
              className={`${inputCls} resize-y`}
            />
          ))}
        </div>
      </div>
      {(testi.descrizione || errore) && (
        <div>
          <label className={labelCls}>Descrizione dell&apos;operazione</label>
          <input
            value={testi.descrizione}
            disabled={disabled}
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
            disabled={disabled}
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
            disabled={disabled}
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
            disabled={disabled}
            onChange={(e) => set({ piePagina: e.target.value })}
            className={`${inputCls} resize-y`}
          />
        </div>
      )}
    </div>
  );
}
