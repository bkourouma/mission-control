"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { keywordsErrorMessage } from "./keywords-api";

/**
 * Exécute une action de gestion des mots-clés : suivi de l'état « en cours » (par clé), toast de succès ou d'erreur
 * (404/405 = fonction pas encore disponible), puis `router.refresh()` pour relire la page serveur.
 */
export function useKeywordRunner() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  /** Renvoie true si l'action a réussi. */
  async function run(key: string, action: () => Promise<unknown>, successMessage: string): Promise<boolean> {
    setBusy(key);
    try {
      await action();
      toast.success(successMessage);
      router.refresh();
      return true;
    } catch (err) {
      toast.error(keywordsErrorMessage(err));
      return false;
    } finally {
      setBusy(null);
    }
  }

  return { busy, run };
}
