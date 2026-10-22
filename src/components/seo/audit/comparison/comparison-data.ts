/**
 * Chargeur serveur de l'écran « Comparaison » : lit directement `src/lib/seo/audit/compare.ts` (aucun HTTP) et renvoie
 * des données sérialisables. Aucune erreur technique ne remonte : un refus du moteur (audit purgé, introuvable, deux
 * fois le même) donne son message tel quel, un site inconnu « introuvable », le reste un échec générique.
 */
import { HttpError } from "@/lib/http";
import { compareAudits, listAuditHistory, scoreEvolution, type AuditComparison } from "@/lib/seo/audit/compare";
import { listCustomChecks } from "@/lib/seo/audit/custom-checks";
import { auditRefToChoice, historyEntryToChoice, scorePointToView } from "../mappers";
import type { AuditChoiceView, ScorePointView } from "../types";
import {
  NOT_ENOUGH_DETAILS_MESSAGE,
  parseCompareSearch,
  resolveSelection,
  toCheckRows,
  type ComparisonBody,
  type ComparisonLoad,
  type ComparisonSelection,
} from "./comparison-logic";

type SearchParams = Record<string, string | string[] | undefined>;

/** Noms des contrôles personnalisés (« custom:<id> » → nom) ; vide si la lecture échoue. */
async function readCustomNames(siteId: string): Promise<Record<string, string>> {
  try {
    const list = await listCustomChecks(siteId);
    return Object.fromEntries(list.map((c) => [`custom:${c.id}`, c.name]));
  } catch {
    return {};
  }
}

async function readScores(siteId: string): Promise<ScorePointView[]> {
  try {
    return (await scoreEvolution(siteId, { days: 365, limit: 60 })).map(scorePointToView);
  } catch {
    return [];
  }
}

/** Compare deux audits ; si un identifiant hors historique donne un ordre inversé (départ plus récent), relit dans l'autre sens. */
async function compareOrdered(siteId: string, sel: ComparisonSelection): Promise<AuditComparison> {
  const cmp = await compareAudits(siteId, { toAuditId: sel.toId, fromAuditId: sel.fromId });
  const fromAt = (cmp.from.startedAt ?? cmp.from.finishedAt)?.getTime() ?? 0;
  const toAt = (cmp.to.startedAt ?? cmp.to.finishedAt)?.getTime() ?? 0;
  if (fromAt > toAt) return compareAudits(siteId, { toAuditId: sel.fromId, fromAuditId: sel.toId });
  return cmp;
}

export async function loadComparison(siteId: string, search: SearchParams): Promise<ComparisonLoad> {
  try {
    const entries = await listAuditHistory(siteId, 10);
    if (entries.length === 0) return { kind: "no-audit" };
    const history: AuditChoiceView[] = entries.map(historyEntryToChoice);
    const scores = await readScores(siteId);

    const { vers, depuis } = parseCompareSearch(search);
    const { selection, notice } = resolveSelection(history, vers, depuis);

    if (!selection) {
      const body: ComparisonBody = history.length < 2 ? { kind: "single" } : { kind: "unavailable", message: NOT_ENOUGH_DETAILS_MESSAGE };
      return { kind: "loaded", siteId, history, scores, selection: null, notice, body };
    }

    let cmp: AuditComparison;
    try {
      cmp = await compareOrdered(siteId, selection);
    } catch (e) {
      // 400, 404 ou 409 du moteur : message français affiché tel quel, la sélection reste modifiable.
      if (e instanceof HttpError) {
        return { kind: "loaded", siteId, history, scores, selection, notice, body: { kind: "unavailable", message: e.message } };
      }
      throw e;
    }

    const customNames = await readCustomNames(siteId);
    const choice = (ref: AuditComparison["from"]): AuditChoiceView => history.find((h) => h.id === ref.id) ?? auditRefToChoice(ref);
    return {
      kind: "loaded",
      siteId,
      history,
      scores,
      selection: { fromId: cmp.from.id, toId: cmp.to.id },
      notice,
      body: {
        kind: "ready",
        data: {
          from: choice(cmp.from),
          to: choice(cmp.to),
          checks: toCheckRows(cmp.checks, customNames),
          pagesAdded: cmp.pages.added,
          pagesRemoved: cmp.pages.removed,
        },
      },
    };
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return { kind: "not-found" };
    return { kind: "failed" };
  }
}
