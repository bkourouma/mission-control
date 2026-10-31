/**
 * Contrôle du site en ligne après un déploiement : instantané des pages avant/après et comparaison. Rempli par le contrôle après mise en ligne.
 */
import { NonImplemente } from "./erreurs";
import { neutralOutcome } from "./neutre";
import type { PageSnapshot, PostDeployFinding, SiteBaselineSnapshot, StepContext, StepOutcome } from "./types";

export async function capturePageSnapshot(url: string, fetchImpl?: typeof fetch): Promise<PageSnapshot> {
  void url;
  void fetchImpl;
  throw new NonImplemente("capturePageSnapshot");
}

export function compareWithBaseline(baseline: SiteBaselineSnapshot, current: SiteBaselineSnapshot): PostDeployFinding[] {
  void baseline;
  void current;
  throw new NonImplemente("compareWithBaseline");
}

export async function runPostDeployChecks(ctx: StepContext): Promise<StepOutcome> {
  void ctx;
  return neutralOutcome();
}
