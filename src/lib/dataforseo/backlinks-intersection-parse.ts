/**
 * Analyse DÉFENSIVE de la réponse « intersection de domaines » de l'API Backlinks de DataForSEO
 * (`POST /v3/backlinks/domain_intersection/live`), utilisée pour l'écart de liens avec les concurrents.
 *
 * Module PUR : aucune exception, un champ absent ou mal typé donne null (jamais 0), le domaine source est normalisé,
 * les éléments sans domaine source lisible sont ignorés. Renvoie null si la forme du résultat est méconnaissable.
 *
 * ATTENTION : forme supposée d'après la documentation DataForSEO, À CONFIRMER au premier appel réel :
 *   result[0] = { targets, total_count, items_count, items: [{ domain_intersection: { "1": { type, target, rank,
 *   backlinks, first_seen, lost_date, backlinks_spam_score, referring_pages, … } } }] } (un champ `summary` peut exister).
 * Le domaine source est lu dans `target` ; si `target` est absent ou vaut l'une des cibles demandées (le concurrent), on se
 * replie sur `domain`, `domain_from` puis `referring_domain`. Une forme « à plat » (champs directement dans l'élément) et
 * `domain_intersection` en tableau sont aussi acceptées. `items: null` avec un `total_count` numérique = liste vide.
 */
import type { BacklinksList } from "./backlinks-types";
import { parseBacklinksDate } from "./backlinks-parse";
import { normalizeDomain } from "./domain";
import { asArray, asRecord, num, str } from "./util";

/** Un domaine qui fait un lien vers la cible demandée (le concurrent) mais pas vers les domaines exclus (le site). */
export interface LinkGapSourceItem {
  /** Domaine source, minuscules, sans « www. ». */
  domain: string;
  /** Rang DataForSEO du domaine source, 0 à 1000 (null = inconnu). */
  rank: number | null;
  /** Liens du domaine source vers la cible. */
  backlinks: number | null;
  /** Pages du domaine source qui font un lien vers la cible. */
  referringPages: number | null;
  /** Première apparition du lien (ISO), null si inconnue. */
  firstSeen: string | null;
  /** Date de perte (ISO) si le lien a disparu, sinon null. */
  lostDate: string | null;
  /** Score de spam du fournisseur (0-100), null si absent. */
  spamScore: number | null;
}

const SOURCE_FIELDS = ["target", "domain", "domain_from", "referring_domain"] as const;

/** L'enregistrement qui décrit le domaine source dans un élément (clé « 1 » d'abord). */
function sourceRecord(item: Record<string, unknown>): Record<string, unknown> | null {
  const raw = item.domain_intersection;
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const rec = asRecord(entry);
      if (rec) return rec;
    }
    return null;
  }
  const inter = asRecord(raw);
  if (inter) {
    const first = asRecord(inter["1"]);
    if (first) return first;
    for (const value of Object.values(inter)) {
      const rec = asRecord(value);
      if (rec) return rec;
    }
    return null;
  }
  // Forme « à plat » : les champs sont directement dans l'élément.
  return SOURCE_FIELDS.some((f) => typeof item[f] === "string") ? item : null;
}

function sourceDomain(rec: Record<string, unknown>, requested: ReadonlySet<string>): string {
  for (const field of SOURCE_FIELDS) {
    const d = normalizeDomain(str(rec[field]));
    if (d && !requested.has(d)) return d;
  }
  return "";
}

/**
 * Analyse `tasks[0].result[0]`. `requestedTargets` : les cibles envoyées (le concurrent), jamais prises pour un domaine
 * source. Un domaine source présent plusieurs fois n'est gardé qu'une fois (la première occurrence, la mieux classée).
 */
export function parseBacklinksIntersection(result: unknown, requestedTargets: readonly string[] = []): BacklinksList<LinkGapSourceItem> | null {
  const root = asRecord(result);
  if (!root) return null;
  const declared = num(root.total_count);
  const rawItems = root.items;
  const recognizable = Array.isArray(rawItems) || ((rawItems === null || rawItems === undefined) && declared !== null);
  if (!recognizable) return null;

  const requested = new Set(requestedTargets.map((t) => normalizeDomain(t)).filter(Boolean));
  const seen = new Set<string>();
  const items: LinkGapSourceItem[] = [];
  for (const raw of asArray(rawItems)) {
    const item = asRecord(raw);
    if (!item) continue;
    const rec = sourceRecord(item);
    if (!rec) continue;
    const domain = sourceDomain(rec, requested);
    if (!domain || seen.has(domain)) continue;
    seen.add(domain);
    items.push({
      domain,
      rank: num(rec.rank),
      backlinks: num(rec.backlinks),
      referringPages: num(rec.referring_pages),
      firstSeen: parseBacklinksDate(rec.first_seen),
      lostDate: parseBacklinksDate(rec.lost_date),
      spamScore: num(rec.backlinks_spam_score),
    });
  }
  return { total: Math.max(items.length, declared !== null && declared >= 0 ? declared : 0), items };
}
