"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { keywordsErrorMessage } from "./keywords-api";

export type RunResult<T> = { ok: true; value: T } | { ok: false };

/**
 * Exécute une action de gestion des mots-clés : suivi de l'état « en cours » (par clé), toast de succès ou d'erreur
 * (message français du serveur ; 405 = fonction indisponible), puis `router.refresh()` pour relire la page serveur.
 */
export function useKeywordRunner() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  /** Action lancée par une confirmation : l'échec remonte au dialogue, seul à l'afficher (pas de toast ici). */
  async function confirmed<T>(key: string, action: () => Promise<T>, success: string): Promise<void> {
    setBusy(key);
    try {
      await action();
      toast.success(success);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  /** Comme `run`, mais renvoie aussi le résultat de l'action (rapport du serveur) ; le message peut en dépendre. */
  async function exec<T>(key: string, action: () => Promise<T>, success: string | ((result: T) => string)): Promise<RunResult<T>> {
    setBusy(key);
    try {
      const value = await action();
      toast.success(typeof success === "function" ? success(value) : success);
      router.refresh();
      return { ok: true, value };
    } catch (err) {
      toast.error(keywordsErrorMessage(err));
      return { ok: false };
    } finally {
      setBusy(null);
    }
  }

  /** Renvoie true si l'action a réussi. */
  async function run<T>(key: string, action: () => Promise<T>, success: string | ((result: T) => string)): Promise<boolean> {
    return (await exec(key, action, success)).ok;
  }

  return { busy, run, exec, confirmed };
}
