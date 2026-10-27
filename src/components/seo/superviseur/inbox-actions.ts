/**
 * Actions de la boîte de réception qui appellent le serveur et produisent le message à afficher (aucun React) :
 * « Appliquer / Relancer » et « Marquer comme fait ». Les appels sont injectables pour les tests (inbox-actions.test.ts).
 */
import { redactSecrets } from "@/lib/claude-run-events";
import { applyRecommendationApi, markDoneApi } from "./api";
import { actionErrorText } from "./logic";
import type { ApplyResultDto, MarkDoneResultDto, RecommendationDto } from "./types";

/** Résultat d'une action : message à afficher, et `thrown` = l'appel a échoué (le dialogue reste ouvert avec le message). */
export interface ActionOutcome {
  tone: "ok" | "error";
  text: string;
  thrown: boolean;
}

/** Message d'après la réponse de `appliquer` : échec (avec la cause), terminée, ou en cours. */
export function applyResultOutcome(rec: Pick<RecommendationDto, "title" | "kind">, res: ApplyResultDto): ActionOutcome {
  const name = `« ${rec.title} »`;
  if (!res.ok || res.status === "FAILED") {
    const cause = res.recommendation?.lastError?.trim();
    return {
      tone: "error",
      text: `${name} : l'application a échoué.${cause ? ` ${redactSecrets(cause)}` : ""} Vous pouvez cliquer sur « Réessayer ».`,
      thrown: false,
    };
  }
  if (res.status === "DONE") return { tone: "ok", text: `${name} : l'application est terminée.`, thrown: false };
  if (rec.kind === "EXTERNAL_MANUAL") {
    return { tone: "ok", text: `${name} : la marche à suivre est prête, ouvrez le détail. Quand vous l'avez faite, cliquez sur « Marquer comme fait ».`, thrown: false };
  }
  return { tone: "ok", text: `${name} : l'application est en cours, suivez son avancement dans la liste.`, thrown: false };
}

/** Lance l'application (ou la relance) et traduit la réponse ou l'erreur en message. Ne lève jamais. */
export async function runApply(
  rec: Pick<RecommendationDto, "id" | "title" | "kind">,
  apply: (id: string) => Promise<ApplyResultDto> = applyRecommendationApi,
): Promise<ActionOutcome> {
  try {
    return applyResultOutcome(rec, await apply(rec.id));
  } catch (err) {
    return { tone: "error", text: actionErrorText(err, "appliquer"), thrown: true };
  }
}

/** Marque une recommandation comme faite. Ne lève jamais. */
export async function runMarkDone(
  rec: Pick<RecommendationDto, "id" | "title">,
  markDone: (id: string) => Promise<MarkDoneResultDto> = markDoneApi,
): Promise<ActionOutcome> {
  try {
    await markDone(rec.id);
    return { tone: "ok", text: `« ${rec.title} » : marquée comme faite.`, thrown: false };
  } catch (err) {
    return { tone: "error", text: actionErrorText(err, "fait"), thrown: true };
  }
}
