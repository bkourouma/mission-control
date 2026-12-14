/**
 * Contrôle « après fusion » d'une page en ligne : LECTURE SEULE, jamais déclenché automatiquement.
 *
 * Ce service ne fournit que trois choses :
 *  1. des contrôles OBJECTIFS de la page en ligne, qui ne dépendent d'aucune valeur attendue (code HTTP, indexabilité, title, H1,
 *     meta description, canonique, redirection hors domaine) ;
 *  2. une comparaison AVANT/APRÈS quand un instantané de référence (PageSnapshot de la recommandation) existe pour la même page ;
 *  3. les « points reprochés » du vérificateur, repassés tels quels (masqués, bornés) comme donnée tierce, avec
 *     `pointsReprochesVerifies: false` : ce sont des textes libres, pas des valeurs attendues, la machine ne les vérifie pas.
 *
 * Toute requête passe par `lirePageEnLigne` (récupérateur gardé, domaine du site seulement). Les valeurs lues sur la page
 * (title, H1, canonique) sont du texte TIERS, bornées ; les constats, eux, sont écrits par le serveur sans texte de la page.
 */
import { normalizeHost } from "@/lib/search";
import type { PageSnapshot, SiteBaselineSnapshot } from "@/lib/seo/autopilote/types";
import { maskAndClip } from "../superviseur/masque";
import { lirePageEnLigne, normaliserUrlPage, type DepsLecture, type LectureDirecte, type SiteLecture } from "./lecture";

export type NomControle = "CODE_HTTP" | "INDEXABLE" | "TITLE" | "H1" | "META_DESCRIPTION" | "CANONIQUE" | "REDIRECTION_HORS_DOMAINE";

export interface PointDeControle {
  controle: NomControle;
  ok: boolean;
  /** Phrase écrite par le serveur, sans texte de la page. */
  constat: string;
  /** Valeur lue maintenant sur la page (texte TIERS : bornée à 200 caractères), ou null. */
  valeurActuelle: string | null;
  /** Valeur de l'instantané d'AVANT la fusion (texte tiers, bornée), ou null si pas de référence ou non applicable. */
  valeurAvant: string | null;
  /** Vrai si la valeur actuelle diffère de la valeur d'avant (null : pas de référence). */
  change: boolean | null;
}

export interface PointReproche {
  code: string;
  fichier: string | null;
  ligne: number | null;
  /** Masqué (secrets) et borné à 300 caractères. */
  message: string;
}

export interface ControleApresFusion {
  urlDemandee: string;
  urlFinale: string;
  /** ISO. */
  lectureLe: string;
  codeHttp: number;
  points: PointDeControle[];
  tousOk: boolean;
  referenceAvantDisponible: boolean;
  /** 10 au plus. */
  pointsReproches: PointReproche[];
  pointsReprochesVerifies: false;
  explication: string;
}

export interface ReprocheEntree {
  code: string;
  message: string;
  file?: string;
  line?: number;
}

export const VALEUR_MAX = 200;
export const REPROCHE_MESSAGE_MAX = 300;
export const REPROCHES_MAX = 10;
const FICHIER_MAX = 200;

export const EXPLICATION_CONTROLE =
  "Les points reprochés par le vérificateur sont un texte libre, pas des valeurs attendues : ils ne sont pas vérifiés automatiquement. Les contrôles ci-dessus sont des vérifications de base de la page en ligne.";

const borner = (s: string | null, max = VALEUR_MAX): string | null => (s === null ? null : s.length <= max ? s : `${s.slice(0, max - 1)}…`);
const net = (s: string | null | undefined): string | null => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t === "" ? null : t;
};

/** Hôte d'une adresse (www retiré), ou null si illisible. */
function hoteNormalise(url: string, base: string): string | null {
  try {
    return normalizeHost(new URL(url, base).hostname);
  } catch {
    return null;
  }
}

function nettoyerReproches(reproches: ReprocheEntree[]): PointReproche[] {
  return reproches.slice(0, REPROCHES_MAX).map((r) => ({
    code: maskAndClip(String(r.code ?? ""), 60),
    fichier: r.file ? maskAndClip(r.file, FICHIER_MAX) : null,
    ligne: typeof r.line === "number" && Number.isFinite(r.line) ? r.line : null,
    message: maskAndClip(String(r.message ?? ""), REPROCHE_MESSAGE_MAX),
  }));
}

/** Pure : évalue une lecture directe déjà faite. `avant` : instantané d'avant fusion de CETTE page, ou null. */
export function evaluerPageApresFusion(
  lecture: LectureDirecte,
  options: { domaine: string; avant: PageSnapshot | null; lectureLe: Date; reproches: ReprocheEntree[] },
): ControleApresFusion {
  const { avant } = options;
  // Une référence en erreur (page illisible avant la fusion) ne porte aucune valeur comparable.
  const comparable = avant !== null && avant.error === null;
  const points: PointDeControle[] = [];

  // CODE_HTTP
  const redirigee = lecture.urlFinale !== lecture.urlDemandee || lecture.redirections.length > 0;
  const httpOk = lecture.codeHttp === 200;
  let constatHttp: string;
  if (httpOk) constatHttp = redirigee ? "La page répond 200 après redirection." : "La page répond 200.";
  else if (lecture.redirectionHorsDomaine !== null) constatHttp = `La page redirige hors du domaine du site (code ${lecture.codeHttp}).`;
  else if (lecture.codeHttp >= 400) constatHttp = `La page répond avec une erreur (code ${lecture.codeHttp}).`;
  else constatHttp = `La page ne répond pas 200 (code ${lecture.codeHttp}).`;
  const avantStatus = comparable && avant.status !== null ? avant.status : null;
  points.push({
    controle: "CODE_HTTP",
    ok: httpOk,
    constat: constatHttp,
    valeurActuelle: String(lecture.codeHttp),
    valeurAvant: avantStatus === null ? null : String(avantStatus),
    change: avantStatus === null ? null : avantStatus !== lecture.codeHttp,
  });

  const nonLisible = !lecture.html || lecture.codeHttp >= 400;
  if (nonLisible) {
    if (!lecture.html && lecture.codeHttp < 400) {
      points[0] = { ...points[0], ok: false, constat: `${constatHttp} Le contenu n'est pas une page HTML : les balises ne sont pas évaluées.` };
    } else {
      points[0] = { ...points[0], constat: `${constatHttp} Les balises ne sont pas évaluées.` };
    }
  } else {
    // INDEXABLE
    points.push({
      controle: "INDEXABLE",
      ok: !lecture.noindex,
      constat: lecture.noindex ? "La page est exclue de l'index (noindex)." : "La page est indexable.",
      valeurActuelle: lecture.noindex ? "noindex" : "indexable",
      valeurAvant: comparable ? (avant.noindex ? "noindex" : "indexable") : null,
      change: comparable ? avant.noindex !== lecture.noindex : null,
    });

    // TITLE
    const title = net(lecture.title);
    const titleAvant = comparable ? net(avant.title) : null;
    points.push({
      controle: "TITLE",
      ok: title !== null,
      constat: title !== null ? "Le title est renseigné." : "Le title est absent ou vide.",
      valeurActuelle: borner(title),
      valeurAvant: borner(titleAvant),
      change: comparable ? title !== titleAvant : null,
    });

    // H1
    const h1 = lecture.h1.map((h) => net(h)).filter((h): h is string => h !== null);
    const h1Brut = lecture.h1.length;
    const unSeul = h1Brut === 1 && h1.length === 1;
    const h1Avant = comparable ? net(avant.h1) : null;
    points.push({
      controle: "H1",
      ok: unSeul,
      constat: unSeul ? "La page a un seul H1, renseigné." : h1Brut === 0 ? "La page n'a aucun H1." : h1Brut === 1 ? "Le H1 est vide." : `La page a ${h1Brut} H1 : un seul est attendu.`,
      valeurActuelle: borner(h1[0] ?? null),
      valeurAvant: borner(h1Avant),
      change: comparable ? (h1[0] ?? null) !== h1Avant : null,
    });

    // META_DESCRIPTION
    const meta = net(lecture.metaDescription);
    points.push({
      controle: "META_DESCRIPTION",
      ok: meta !== null,
      constat: meta !== null ? "La meta description est renseignée." : "La meta description est absente ou vide.",
      valeurActuelle: borner(meta),
      valeurAvant: null,
      change: null,
    });

    // CANONIQUE
    const canonique = net(lecture.canonical);
    const hoteSite = normalizeHost(options.domaine);
    let canoniqueOk = true;
    let constatCanon = "La canonique est absente.";
    if (canonique !== null) {
      const hote = hoteNormalise(canonique, lecture.urlFinale);
      canoniqueOk = hote !== null && hote === hoteSite;
      constatCanon = canoniqueOk ? "La canonique pointe vers le domaine du site." : "La canonique pointe hors du domaine du site (ou est illisible).";
    }
    const canonAvant = comparable ? net(avant.canonical) : null;
    points.push({
      controle: "CANONIQUE",
      ok: canoniqueOk,
      constat: constatCanon,
      valeurActuelle: borner(canonique),
      valeurAvant: borner(canonAvant),
      change: comparable ? canonique !== canonAvant : null,
    });

    // REDIRECTION_HORS_DOMAINE
    const hors = lecture.redirectionHorsDomaine !== null;
    points.push({
      controle: "REDIRECTION_HORS_DOMAINE",
      ok: !hors,
      constat: hors ? "La page redirige hors du domaine du site." : "Aucune redirection hors du domaine du site.",
      valeurActuelle: null,
      valeurAvant: null,
      change: null,
    });
  }

  return {
    urlDemandee: lecture.urlDemandee,
    urlFinale: lecture.urlFinale,
    lectureLe: options.lectureLe.toISOString(),
    codeHttp: lecture.codeHttp,
    points,
    tousOk: points.every((p) => p.ok),
    referenceAvantDisponible: avant !== null,
    pointsReproches: nettoyerReproches(options.reproches),
    pointsReprochesVerifies: false,
    explication: EXPLICATION_CONTROLE,
  };
}

/**
 * Lit la page EN DIRECT (une requête, par `lirePageEnLigne`) puis l'évalue. `baseline` : baselineSnapshot de la recommandation (ou
 * null) ; la page de référence est celle dont l'adresse normalisée est la même que `url`.
 */
export async function controlerPageApresFusion(p: {
  site: SiteLecture;
  url: string;
  baseline: SiteBaselineSnapshot | null;
  reproches: ReprocheEntree[];
  deps: DepsLecture;
  maintenant: Date;
}): Promise<{ ok: true; controle: ControleApresFusion } | { ok: false; code: "ENTREES_INVALIDES" | "INDISPONIBLE"; message: string }> {
  const norm = normaliserUrlPage(p.site.domain, p.url);
  if (!norm.ok) return { ok: false, code: "ENTREES_INVALIDES", message: norm.message };
  const lu = await lirePageEnLigne({ site: p.site, url: norm.url, instantaneDu: null, deps: p.deps });
  if (!lu.ok) return lu;
  if (lu.donnees.mode !== "EN_DIRECT") return { ok: false, code: "INDISPONIBLE", message: "La page n'a pas pu être lue en direct." };

  let avant: PageSnapshot | null = null;
  for (const page of p.baseline?.pages ?? []) {
    const n = normaliserUrlPage(p.site.domain, page.url);
    if (n.ok && n.url === norm.url) {
      avant = page;
      break;
    }
  }
  return { ok: true, controle: evaluerPageApresFusion(lu.donnees, { domaine: p.site.domain, avant, lectureLe: p.maintenant, reproches: p.reproches }) };
}
