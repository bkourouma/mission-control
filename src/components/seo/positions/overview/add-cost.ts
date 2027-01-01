/**
 * Coût annoncé AVANT d'ajouter ou d'importer des mots-clés suivis : phrases PURES (aucun accès réseau ni DOM), testées dans
 * `add-cost.test.ts`. Les montants viennent de `estimateAddCost` (`src/lib/seo/rank-cost-core.ts`) : premier relevé
 * (ordinateur et mobile) lancé par la collecte au passage suivant, puis coût mensuel, et budget restant sur le plafond du mois.
 */
import { estimateAddCost, type AddCostBudget, type AddCostEstimate } from "@/lib/seo/rank-cost-core";
import { formatUsd, formatUsdCompact } from "./releve-logic";

export interface CostLine {
  text: string;
  /** Ligne à mettre en avant (plafond atteint ou dépassé). */
  warning: boolean;
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

export const NOT_CONFIGURED_COST_LINE = "Le service de relevé de positions n'est pas encore relié : l'ajout ne lance aucun relevé payant pour l'instant.";
export const NOTHING_NEW_COST_LINE = "Aucun nouveau mot-clé à suivre : l'ajout ne lance aucun relevé.";

/**
 * Phrases du devis d'un ajout. `upTo` : le nombre est un maximum (import Search Console : les requêtes retenues ne sont
 * connues qu'après l'import) ; les montants sont alors des plafonds.
 */
export function addCostLines(e: AddCostEstimate, opts: { upTo?: boolean } = {}): CostLine[] {
  if (!e.configured) return [{ text: NOT_CONFIGURED_COST_LINE, warning: false }];
  if (e.keywords === 0) return [{ text: NOTHING_NEW_COST_LINE, warning: false }];
  const upTo = opts.upTo === true;
  const what = `${plural(e.keywords, "mot-clé", "mots-clés")}${upTo ? " au plus" : ""}`;
  const devices = e.devices === 2 ? " (ordinateur et mobile)" : "";
  const about = upTo ? "au plus environ" : "environ";
  const lines: CostLine[] = [
    {
      text:
        `L'ajout de ${what} lance un premier relevé${devices} : ${about} ${formatUsd(e.firstUsd)} maintenant, ` +
        `puis ${about} ${formatUsd(e.monthlyUsd)} par mois. Il reste ${formatUsd(e.remainingUsd)} sur le plafond du mois.`,
      warning: false,
    },
  ];
  if (e.paused) {
    lines.push({ text: `Le plafond du mois (${formatUsdCompact(e.capUsd)}) est atteint : aucun relevé ne sera fait avant le mois prochain.`, warning: true });
  } else if (e.firstExceedsRemaining) {
    lines.push({
      text:
        e.tasksWithinBudget >= e.tasks
          ? "Le plafond du mois est presque atteint : il reste à peine de quoi faire ce premier relevé, la suite attendra le mois prochain."
          : e.tasksWithinBudget === 0
            ? "Le plafond du mois serait dépassé : le budget restant ne couvre aucun relevé. Ils attendront le mois prochain : le plafond n'est jamais dépassé."
            : `Le plafond du mois serait dépassé : le budget restant couvre environ ${e.tasksWithinBudget} relevés sur ${e.tasks}. Les autres attendront le mois prochain : le plafond n'est jamais dépassé.`,
      warning: true,
    });
  }
  if (!e.paused && e.monthlyAfterExceedsCap) {
    lines.push({
      text: `Avec cet ajout, le suivi de tous les sites coûterait environ ${formatUsd(e.monthlyAfterUsd)} par mois, plus que le plafond de ${formatUsdCompact(e.capUsd)} : une partie des relevés sera reportée au mois suivant.`,
      warning: true,
    });
  }
  return lines;
}

/** Devis du formulaire « Ajouter un mot-clé » : un nouveau mot-clé suivi. */
export function singleAddCostLines(budget: AddCostBudget): CostLine[] {
  return addCostLines(estimateAddCost(1, budget));
}

/**
 * Devis de l'import Search Console, avant l'import : au plus `limit` requêtes, et jamais plus que la place restante sous le
 * plafond de mots-clés du site. `limit` invalide ou vide : la valeur par défaut du serveur.
 */
export function gscAddCostLines(budget: AddCostBudget, opts: { limit: string; defaultLimit: number; tracked: number; maxKeywords: number }): CostLine[] {
  const raw = opts.limit.trim();
  const asked = /^[0-9]+$/.test(raw) && Number(raw) > 0 ? Number(raw) : opts.defaultLimit;
  const room = Math.max(0, opts.maxKeywords - opts.tracked);
  return addCostLines(estimateAddCost(Math.min(asked, room), budget), { upTo: true });
}
