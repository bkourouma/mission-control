"use client";

import { useEffect, useRef } from "react";
import { isolate } from "./isolate-logic";
import { SYNTHESE_ROOT_ATTR } from "./print-styles";

/**
 * À placer dans la racine de la synthèse. Tant qu'elle est montée, le reste de la page (barre latérale, onglets,
 * en-tête) est inerte et masqué aux lecteurs d'écran : le document plein écran le recouvre sans l'ôter du DOM.
 * Ne rend qu'un repère invisible ; l'état d'origine est restauré au démontage.
 */
export function IsolateShell() {
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const root = marker.current?.closest(`[${SYNTHESE_ROOT_ATTR}]`);
    if (!root) return;
    return isolate(root);
  }, []);
  return <span ref={marker} hidden aria-hidden="true" />;
}
