/**
 * Version des invites envoyées aux modèles. La version 2 ajoute le « Contexte géographique » du site : les relevés d'avant et
 * d'après ne sont pas directement comparables. Module pur (serveur et écrans).
 */
export const PROMPT_VERSION = 2;

/** Mise en ligne du code de la version 2 : sert seulement aux relevés qui n'ont pas enregistré leur version. */
export const PROMPT_METHOD_BREAK_AT = "2026-12-31T18:20:00.000Z";

export const PROMPT_METHOD_NOTICE = "Méthode modifiée le 31/12/2026 : les relevés d'avant ne sont pas directement comparables.";

export interface MethodRun {
  startedAt: Date | string;
  /** JSON des invites figées au lancement ; chaque élément porte `v` depuis l'enregistrement de la version. */
  promptsSnapshot?: string | null;
}

export function promptVersionOf(run: MethodRun): number {
  try {
    const first: unknown = JSON.parse(run.promptsSnapshot ?? "null")?.[0];
    const v = (first as { v?: unknown } | null | undefined)?.v;
    if (typeof v === "number") return v;
  } catch {
    // instantané illisible : on se fie à la date
  }
  return new Date(run.startedAt).getTime() >= Date.parse(PROMPT_METHOD_BREAK_AT) ? PROMPT_VERSION : 1;
}

export const sameMethod = (a: MethodRun, b: MethodRun): boolean => promptVersionOf(a) === promptVersionOf(b);
