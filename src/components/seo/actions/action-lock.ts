"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * Verrou synchrone des actions qui écrivent. Un bouton désactivé par un état n'arrête pas deux déclenchements dans la
 * même image, avant le nouveau rendu : le verrou, lui, est pris immédiatement. `key` distingue les lignes d'une liste.
 */
export function createActionLock() {
  const held = new Set<string>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of [...listeners]) listener();
  };
  return {
    /** Prend le verrou ; faux si la même action est déjà en cours (ne rien envoyer dans ce cas). */
    acquire(key = ""): boolean {
      if (held.has(key)) return false;
      held.add(key);
      changed();
      return true;
    },
    release(key = ""): void {
      if (held.delete(key)) changed();
    },
    isHeld: (key = ""): boolean => held.has(key),
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type ActionLock = Pick<ReturnType<typeof createActionLock>, "acquire" | "release">;

/** Dit à l'utilisateur pourquoi rien n'est parti une seconde fois. */
export const ALREADY_SENT = "Cette demande est déjà partie : attendez sa réponse avant de la renvoyer.";

/**
 * Exécute `action` sous verrou et le libère toujours (réussite, échec, exception immédiate). Si la même demande est déjà
 * partie, rien n'est envoyé et la promesse est rejetée avec `ALREADY_SENT`, à afficher.
 */
export async function runLocked<T>(lock: ActionLock, key: string, action: () => T | Promise<T>): Promise<T> {
  if (!lock.acquire(key)) throw new Error(ALREADY_SENT);
  try {
    return await action();
  } finally {
    lock.release(key);
  }
}

/**
 * Vrai tant que la fenêtre qui a lancé la demande est encore affichée. Une fenêtre peut être fermée pendant l'envoi : son
 * échec doit alors être signalé ailleurs, et sa réussite ne doit pas fermer une autre fenêtre ouverte entre-temps.
 */
export function useShownRef(shown = true) {
  const ref = useRef(false);
  useLayoutEffect(() => {
    ref.current = shown;
    return () => {
      ref.current = false;
    };
  }, [shown]);
  return ref;
}

/**
 * Vrai tant que `key` est prise. À utiliser avec un verrou gardé hors du composant : une fenêtre rouverte montre alors l'attente
 * de la demande déjà partie, au lieu d'un bouton d'apparence active qui n'envoie rien.
 */
export function useLockHeld(lock: ReturnType<typeof createActionLock>, key: string): boolean {
  const held = () => lock.isHeld(key);
  return useSyncExternalStore(lock.subscribe, held, held);
}

/** Un verrou stable pour la durée de vie du composant. */
export function useActionLock() {
  const [lock] = useState(createActionLock);
  return lock;
}
