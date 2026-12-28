"use client";

import { useCallback, useLayoutEffect, useRef, useState, type RefCallback } from "react";
import { estEnBas } from "./defilement-logic";

export interface SuiviDefilement {
  /** À poser sur le conteneur défilant. */
  ref: RefCallback<HTMLElement>;
  /** À poser sur l'enveloppe interne du contenu : sa hauteur est observée (ResizeObserver). */
  contenuRef: RefCallback<HTMLElement>;
  enBas: boolean;
  /** Du contenu est arrivé pendant que l'utilisateur n'était pas en bas. */
  aDuContenuNouveau: boolean;
  allerEnBas: () => void;
  /** À appeler quand le contenu change (clé stable tant que rien ne change) : suit si l'on était en bas. */
  signalerContenu: (cle: string | number) => void;
}

function mouvementReduit(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Suit le flux tant que l'utilisateur est en bas du conteneur. « En bas » est mémorisé à chaque événement de défilement
 * (pas recalculé après l'arrivée du contenu, sinon la croissance du contenu ferait croire que l'on a quitté le bas).
 * `actif` faux (aucun message) : l'accueil se lit depuis le haut, on ne descend jamais.
 */
export function useSuiviDefilement(actif = true): SuiviDefilement {
  const elRef = useRef<HTMLElement | null>(null);
  const enBasRef = useRef(true);
  const actifRef = useRef(actif);
  useLayoutEffect(() => {
    if (actif === actifRef.current) return;
    actifRef.current = actif;
    enBasRef.current = true; // premier message ou retour à l'accueil : on repart de « en bas »
    if (!actif) elRef.current?.scrollTo({ top: 0 });
  }, [actif]);
  const derniereCle = useRef<string | number | null>(null);
  const [enBas, setEnBas] = useState(true);
  const [aDuContenuNouveau, setAContenuNouveau] = useState(false);
  const [actifVu, setActifVu] = useState(actif);
  if (actif !== actifVu) {
    setActifVu(actif);
    setEnBas(true);
    setAContenuNouveau(false);
  }

  const majEnBas = useCallback((valeur: boolean) => {
    enBasRef.current = valeur;
    setEnBas(valeur);
    if (valeur) setAContenuNouveau(false);
  }, []);

  const descendre = useCallback((fluide: boolean) => {
    const el = elRef.current;
    if (!el || !actifRef.current) return;
    el.scrollTo({ top: el.scrollHeight, behavior: fluide && !mouvementReduit() ? "smooth" : "auto" });
  }, []);

  const ref = useCallback<RefCallback<HTMLElement>>(
    (el) => {
      elRef.current = el;
      if (!el) return;
      const surDefilement = () => {
        if (!actifRef.current) return;
        const bas = estEnBas(el.scrollTop, el.clientHeight, el.scrollHeight);
        if (bas !== enBasRef.current) majEnBas(bas);
      };
      el.addEventListener("scroll", surDefilement, { passive: true });
      return () => {
        el.removeEventListener("scroll", surDefilement);
        if (elRef.current === el) elRef.current = null;
      };
    },
    [majEnBas],
  );

  const observateur = useRef<ResizeObserver | null>(null);
  const contenuRef = useCallback<RefCallback<HTMLElement>>(
    (el) => {
      if (!el || typeof ResizeObserver === "undefined") return;
      const obs = new ResizeObserver(() => {
        if (enBasRef.current) descendre(false);
      });
      obs.observe(el);
      observateur.current = obs;
      return () => {
        obs.disconnect();
        if (observateur.current === obs) observateur.current = null;
      };
    },
    [descendre],
  );

  const signalerContenu = useCallback(
    (cle: string | number) => {
      if (derniereCle.current === cle) return;
      const premier = derniereCle.current === null;
      derniereCle.current = cle;
      if (enBasRef.current) descendre(false);
      else if (!premier) setAContenuNouveau(true);
    },
    [descendre],
  );

  const allerEnBas = useCallback(() => {
    descendre(true);
    majEnBas(true);
  }, [descendre, majEnBas]);

  return { ref, contenuRef, enBas, aDuContenuNouveau, allerEnBas, signalerContenu };
}
