"use client";

import { useCallback, useLayoutEffect, useSyncExternalStore } from "react";
import { choiceAttribute } from "./sidebar-css";
import { parseChoice, STORAGE_KEYS, type SidebarChoice, type SidebarContext } from "./sidebar-mode";

const listeners = new Set<() => void>();
/** Repli si le stockage du navigateur est refusé : le choix vaut au moins pour la visite. */
const memory = new Map<string, string>();

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** Choix de l'utilisateur pour la barre latérale (null au rendu serveur et tant qu'il n'a rien choisi). */
export function useSidebarChoice(context: SidebarContext) {
  const key = STORAGE_KEYS[context];
  const choice = useSyncExternalStore(subscribe, () => parseChoice(read(key)), () => null);
  const setChoice = useCallback(
    (next: SidebarChoice) => {
      memory.set(key, next);
      try {
        window.localStorage.setItem(key, next);
      } catch {
        /* stockage refusé : on garde la valeur en mémoire */
      }
      listeners.forEach((listener) => listener());
    },
    [key],
  );
  // Tient l'attribut de <html> à jour après un clic ou un changement de contexte. On relit le stockage : à
  // l'hydratation, `choice` vaut encore null et effacerait le choix posé par le script de démarrage.
  useLayoutEffect(() => {
    const stored = parseChoice(read(key));
    if (stored) document.documentElement.setAttribute(choiceAttribute(context), stored);
    else document.documentElement.removeAttribute(choiceAttribute(context));
  }, [context, key, choice]);
  return [choice, setChoice] as const;
}

export function useMediaQuery(query: string): boolean {
  const watch = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(watch, () => window.matchMedia(query).matches, () => false);
}
