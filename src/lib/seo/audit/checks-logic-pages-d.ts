/**
 * Contrôles de page, famille D : poids des images (format, dimensions), chaînes de canoniques et
 * quasi-doublons de contenu (les en-têtes de sécurité sont des contrôles de SITE : checks-logic-site.ts). Fonctions PURES : (page, env, params) -> null (aucun problème) ou détail court.
 * Une mesure absente (null : page explorée avant ces mesures, ou mesure impossible) ne déclenche JAMAIS de problème.
 */
import { isHtmlPage, isIndexableHtmlPage } from "./checks-logic-helpers";
import { canonicalTarget, isCanonicalElsewhere } from "./checks-logic-pages-c";
import type { CheckParams, PageCheckFn, PageCheckRegistry } from "./checks-logic-types";
import { isSimhash } from "./simhash";

const MAX_TEXT = 200;
const cut = (s: string): string => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s);
const num = (params: CheckParams, key: string, fallback: number): number => {
  const v = params[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
};

const imagesLegacyFormat: PageCheckFn = (p) =>
  isHtmlPage(p) && p.imagesLegacyFormat != null && p.imagesLegacyFormat > 0 ? { count: p.imagesLegacyFormat } : null;

const imagesWithoutSize: PageCheckFn = (p) =>
  isHtmlPage(p) && p.imagesWithoutSize != null && p.imagesWithoutSize > 0 ? { count: p.imagesWithoutSize } : null;

/**
 * Chaîne de canoniques : A désigne B (autre page), B est connue de l'audit (env.targets) et désigne elle-même une autre page C.
 * Cible inconnue de l'audit, sans canonique ou auto-canonique (variantes www / barre finale tolérées) : silence.
 */
const canonicalChain: PageCheckFn = (p, env) => {
  if (!isHtmlPage(p) || !p.canonical || !isCanonicalElsewhere(p)) return null;
  const t = canonicalTarget(p.canonical, env);
  if (!t || !t.canonical || !isCanonicalElsewhere(t)) return null;
  return { canonical: cut(p.canonical), targetCanonical: cut(t.canonical) };
};

/**
 * Quasi-doublon : le chargeur (near-duplicates.ts) a trouvé une jumelle ; on revérifie ici que la page est bien candidate
 * (même filtre que les doublons exacts, empreinte valide, assez de mots) pour qu'une réévaluation à seuils changés reste cohérente.
 */
const contentNearDuplicate: PageCheckFn = (p, env, params) => {
  const twin = env.nearDuplicate;
  if (!twin) return null;
  if (!isIndexableHtmlPage(p) || isCanonicalElsewhere(p) || !isSimhash(p.simhash)) return null;
  if (p.wordCount == null || p.wordCount < num(params, "minWords", 50)) return null;
  if (twin.distance > num(params, "maxDistance", 3)) return null;
  return { twinUrl: cut(twin.twinUrl), distance: twin.distance, similarPages: twin.similarPages };
};

export const PAGE_CHECKS_D: PageCheckRegistry = {
  "images-legacy-format": imagesLegacyFormat,
  "images-without-size": imagesWithoutSize,
  "canonical-chain": canonicalChain,
  "content-near-duplicate": contentNearDuplicate,
};
