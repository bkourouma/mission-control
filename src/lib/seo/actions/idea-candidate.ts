/**
 * Idée candidate : sortie commune des générateurs d'idées du plan d'actions. Une candidate n'est pas encore en base ;
 * l'orchestrateur (`refresh.ts`) la rapproche des idées existantes grâce à sa clé de dédoublonnage (`candidateKey`).
 * TypeScript pur : aucun accès à la base ni à Node.
 *
 * Règles communes à tous les générateurs :
 *  - aucun appel payant, aucune donnée venue d'un service externe : seulement ce qui est déjà en base ;
 *  - une règle = un identifiant stable (`rule`, en minuscules et tirets) : il fait partie de la clé de dédoublonnage ;
 *  - `subject` identifie l'objet de l'idée (une page, un mot-clé, un contrôle d'audit) : même objet = même idée ;
 *  - `rationale` contient les chiffres qui justifient l'idée (valeurs simples, voir `IdeaRationale`) ;
 *  - au plus `MAX_CANDIDATES_PER_RULE` candidates par règle (les plus importantes d'abord, voir `capCandidates`).
 */
import {
  ideaDedupKey,
  type IdeaPriority,
  type IdeaRationale,
  type IdeaRationaleValue,
  type IdeaSource,
  type IdeaType,
} from "@/lib/seo/actions/types";

export interface IdeaCandidate {
  type: IdeaType;
  source: IdeaSource;
  /** Identifiant stable de la règle de calcul (« striking-distance », « low-ctr »…). */
  rule: string;
  /** Objet de l'idée : URL de la page, mot-clé ou identifiant de contrôle. */
  subject: string;
  page: string | null;
  keyword: string | null;
  /** Phrase d'action en français, au vouvoiement implicite (infinitif ou nom), 200 caractères au plus. */
  title: string;
  rationale: IdeaRationale;
  priority: IdeaPriority;
}

/**
 * Générateur d'un volet : lit la base pour UN site et renvoie ses candidates. Peut lever une exception ; l'orchestrateur
 * l'attrape et conserve alors les idées existantes du volet.
 */
export type IdeaGenerator = (siteId: string, now: Date) => Promise<IdeaCandidate[]>;

/** Nombre maximal de candidates qu'une même règle peut proposer pour un site. */
export const MAX_CANDIDATES_PER_RULE = 25;

/** Rang d'une priorité pour trier : la plus haute d'abord. */
export const PRIORITY_ORDER: Record<IdeaPriority, number> = { high: 0, medium: 1, low: 2 };

export function comparePriority(a: IdeaPriority, b: IdeaPriority): number {
  return PRIORITY_ORDER[a] - PRIORITY_ORDER[b];
}

/** Clé de dédoublonnage de la candidate pour ce site (voir `ideaDedupKey`). */
export function candidateKey(siteId: string, c: Pick<IdeaCandidate, "rule" | "subject">): string {
  return ideaDedupKey({ siteId, rule: c.rule, subject: c.subject });
}

const RATIONALE_TEXT_MAX = 500;
const RATIONALE_KEY_MAX = 60;

/**
 * Rend la justification acceptée par le contrat (`parseIdeaRationale`) : clés de 60 caractères au plus, textes de 500 au
 * plus, nombres finis arrondis à 2 décimales ; les valeurs `undefined` et les nombres non finis deviennent `null`.
 */
export function cleanRationale(raw: Record<string, IdeaRationaleValue | undefined>): IdeaRationale {
  const out: IdeaRationale = {};
  for (const [key, value] of Object.entries(raw)) {
    const k = key.slice(0, RATIONALE_KEY_MAX);
    if (value === undefined || value === null) out[k] = null;
    else if (typeof value === "number") out[k] = Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
    else if (typeof value === "string") out[k] = value.slice(0, RATIONALE_TEXT_MAX);
    else out[k] = value;
  }
  return out;
}

/** Titre borné à 200 caractères (limite d'une tâche), sans espaces superflus. */
export function cleanTitle(title: string): string {
  const t = title.replace(/\s+/g, " ").trim();
  return t.length > 200 ? `${t.slice(0, 199)}…` : t;
}

/**
 * Garde au plus `max` candidates : priorité décroissante, puis ordre d'arrivée (le générateur fournit déjà ses candidates
 * de la plus à la moins importante au sein d'une priorité). Ne modifie pas la liste reçue.
 */
export function capCandidates<T extends Pick<IdeaCandidate, "priority">>(list: readonly T[], max: number = MAX_CANDIDATES_PER_RULE): T[] {
  return list
    .map((c, i) => ({ c, i }))
    .sort((a, b) => comparePriority(a.c.priority, b.c.priority) || a.i - b.i)
    .slice(0, Math.max(0, max))
    .map((e) => e.c);
}
