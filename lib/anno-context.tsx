"use client";

import { createContext, useContext, ReactNode } from "react";
import { ANNI, ANNI_TOPBAR } from "./constants";
import { useSessionStorageValue, writeSessionStorage } from "./use-local-storage";

interface AnnoCtx {
  anno: number; // 0 = "Tutti gli anni"
  setAnno: (a: number) => void;
}

const AnnoContext = createContext<AnnoCtx>({
  anno: ANNI[0],
  setAnno: () => {},
});

const LS_KEY = "lf_anno";

export function AnnoProvider({ children }: { children: ReactNode }) {
  // Anno scelto nella topbar: vale solo per la scheda aperta (sessionStorage),
  // così ogni nuova apertura del gestionale parte dall'anno corrente (ANNI[0]).
  // Al primo render (server) vale l'anno corrente; dopo l'idratazione quello
  // scelto in questa scheda, se c'è.
  const saved = useSessionStorageValue(LS_KEY);
  const n = saved === null ? NaN : parseInt(saved);
  const anno = n === 0 || ANNI_TOPBAR.includes(n) ? n : ANNI[0];

  const setAnno = (a: number) => writeSessionStorage(LS_KEY, String(a));

  return (
    <AnnoContext.Provider value={{ anno, setAnno }}>
      {children}
    </AnnoContext.Provider>
  );
}

export const useAnno = () => useContext(AnnoContext);
