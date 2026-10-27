import { buildManualGuide, renderGuide } from "./guides";
import type { ExecContext, ExecOutcome, Executor } from "./types";

export interface ManualDeps {
  buildGuide: typeof buildManualGuide;
}

/**
 * Exécuteur EXTERNAL_MANUAL : prépare la marche à suivre dans le journal. Rien n'est fait à la place de l'utilisateur ;
 * la recommandation reste IN_PROGRESS jusqu'à ce qu'il la marque faite (l'orchestrateur gère les statuts).
 */
export function createManualExecutor(deps: Partial<ManualDeps> = {}): Executor {
  const buildGuide = deps.buildGuide ?? buildManualGuide;
  return {
    kind: "EXTERNAL_MANUAL",
    async check() {
      // Rien à vérifier : la marche à suivre ne dépend d'aucune liaison.
    },
    async run(ctx: ExecContext): Promise<ExecOutcome> {
      const guide = buildGuide(ctx.rec, ctx.site);
      for (const ligne of renderGuide(guide)) await ctx.log(ligne);
      return {
        type: "waiting",
        summary: `Marche à suivre prête (${guide.title}) : faites ces étapes puis cliquez sur Marquer comme fait.`,
      };
    },
  };
}
