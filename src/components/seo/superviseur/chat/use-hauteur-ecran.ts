"use client";

import { useEffect, useRef } from "react";

/** En dessous de cette part de la fenêtre encore visible, le clavier tactile est considéré ouvert. */
const PART_CLAVIER = 0.75;

/**
 * Donne à l'écran la hauteur encore disponible sous ce qui le précède (titres, onglets) et au-dessus des marges et de la barre
 * du bas, via la variable CSS `--chat-hauteur`. Clavier ouvert : toute la zone visible. Affichage seulement ; sans JavaScript,
 * les hauteurs de repli en `dvh` des classes s'appliquent.
 */
export function useHauteurEcran() {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const vue = window.visualViewport;
    const ajuster = () => {
      // Zoom par pincement : on garde la dernière hauteur.
      if (vue && vue.scale > 1.01) return;
      const visible = vue?.height ?? window.innerHeight;
      let bas = 0;
      for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        bas += parseFloat(getComputedStyle(parent).paddingBottom) || 0;
      }
      const haut = el.getBoundingClientRect().top + window.scrollY;
      const hauteur = visible < window.innerHeight * PART_CLAVIER ? visible - 8 : visible - haut - bas;
      el.style.setProperty("--chat-hauteur", `${Math.round(hauteur)}px`);
    };
    ajuster();
    window.addEventListener("resize", ajuster);
    vue?.addEventListener("resize", ajuster);
    // Le contenu au-dessus peut changer de hauteur (polices, bandeaux) sans redimensionner la fenêtre.
    const observateur = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(ajuster);
    observateur?.observe(document.body);
    return () => {
      window.removeEventListener("resize", ajuster);
      vue?.removeEventListener("resize", ajuster);
      observateur?.disconnect();
    };
  }, []);
  return ref;
}
