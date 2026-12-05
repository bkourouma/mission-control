/**
 * Textes français de l'indexation : libellés des états renvoyés par l'inspection Search Console, dates lisibles,
 * comparaison des adresses de référence (canonique) et contenu du bandeau « page d'accueil exclue ».
 * TypeScript pur : utilisable côté serveur et navigateur, aucun code interne n'est affiché tel quel.
 */
import { formatDayFr, todayIso } from "@/lib/seo/period";
import { classifyVerdict, FETCH_ERROR_STATES, NOINDEX_STATES, sameCanonical, type InspectionSnapshot, type PageIndexationStatus, type SiteIndexationStatus } from "./status";

/** Lien vers le détail de l'indexation d'un site (section « Indexation et passages des robots » de l'écran Opérations). */
export function indexationDetailHref(siteId: string): string {
  return `/seo/operations?site=${encodeURIComponent(siteId)}#indexation`;
}

/** Ancre du bandeau d'indexation sur la vue d'ensemble d'un site. */
export const INDEXATION_ANCHOR = "indexation";

const VERDICTS: Record<string, string> = {
  PASS: "Indexée",
  PARTIAL: "Indexée, avec des réserves",
  NEUTRAL: "Exclue de l’index",
  FAIL: "Erreur d’indexation",
  VERDICT_UNSPECIFIED: "Verdict non précisé",
};
const ROBOTS_TXT: Record<string, string> = {
  ALLOWED: "Exploration autorisée par robots.txt",
  DISALLOWED: "Exploration bloquée par robots.txt",
  ROBOTS_TXT_STATE_UNSPECIFIED: "Non précisé par Google",
};
const INDEXING: Record<string, string> = {
  INDEXING_ALLOWED: "Indexation autorisée par la page",
  BLOCKED_BY_META_TAG: "Indexation bloquée par une balise « noindex »",
  BLOCKED_BY_HTTP_HEADER: "Indexation bloquée par un en-tête HTTP « noindex »",
  BLOCKED_BY_ROBOTS_TXT: "Indexation bloquée par robots.txt",
  INDEXING_STATE_UNSPECIFIED: "Non précisé par Google",
};
const PAGE_FETCH: Record<string, string> = {
  SUCCESSFUL: "Page récupérée sans erreur",
  SOFT_404: "Page jugée vide ou introuvable (soft 404)",
  BLOCKED_ROBOTS_TXT: "Lecture bloquée par robots.txt",
  NOT_FOUND: "Page introuvable (erreur 404)",
  ACCESS_DENIED: "Accès refusé (erreur 401)",
  SERVER_ERROR: "Erreur du serveur (5xx)",
  REDIRECT_ERROR: "Erreur de redirection",
  ACCESS_FORBIDDEN: "Accès interdit (erreur 403)",
  BLOCKED_4XX: "Lecture bloquée par une erreur 4xx",
  INTERNAL_CRAWL_ERROR: "Erreur interne de Google",
  INVALID_URL: "Adresse invalide",
  PAGE_FETCH_STATE_UNSPECIFIED: "Non précisé par Google",
};

/** Code inconnu : « SOME_CODE » devient « Some code » (jamais de code brut à l'écran) ; un texte libre reste tel quel. */
function fallback(value: string): string {
  if (!/^[A-Z][A-Z0-9_]*$/.test(value)) return value;
  const words = value.toLowerCase().replace(/_+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : value;
}

function lookup(table: Record<string, string>, value: string | null | undefined): string {
  if (!value) return "Non communiqué";
  return table[value.trim().toUpperCase()] ?? fallback(value.trim());
}

export const verdictLabel = (verdict: string | null | undefined): string => {
  if (!verdict) return "Non communiqué";
  const known = VERDICTS[verdict.trim().toUpperCase()];
  if (known) return known;
  // Un libellé français déjà traduit (copié de l'écran) reste lisible tel quel.
  return classifyVerdict(verdict) === "unknown" ? fallback(verdict.trim()) : verdict.trim();
};
export const robotsTxtLabel = (value: string | null | undefined): string => lookup(ROBOTS_TXT, value);
export const indexingStateLabel = (value: string | null | undefined): string => lookup(INDEXING, value);
export const pageFetchLabel = (value: string | null | undefined): string => lookup(PAGE_FETCH, value);

/** « 16 oct. 2026 » : jour (heure de Paris) d'un instant ISO ; « date inconnue » si illisible. */
export function formatInstantDayFr(value: string | null | undefined): string {
  if (!value) return "date inconnue";
  const at = new Date(value);
  return Number.isFinite(at.getTime()) ? formatDayFr(todayIso(at, "Europe/Paris")) : "date inconnue";
}

/** Phrase de comparaison des adresses de référence (canonique) : celle choisie par Google et la vôtre. */
export function canonicalComparison(o: { googleCanonical: string | null; userCanonical: string | null; canonicalMismatch: boolean | null }): string {
  const { googleCanonical: google, userCanonical: user } = o;
  if (!google && !user) return "Adresse de référence (canonique) non communiquée par Google.";
  if (!google) return `Google n’a pas encore retenu d’adresse de référence (canonique) ; la vôtre est ${user}.`;
  if (!user) return `Google a retenu ${google} comme adresse de référence (canonique) ; la page n’en déclare aucune.`;
  if (o.canonicalMismatch) return `Google a retenu ${google} comme adresse de référence (canonique), et non la vôtre : ${user}.`;
  return `Google a retenu la même adresse de référence (canonique) que la vôtre : ${google}.`;
}

export interface InspectionLine {
  label: string;
  value: string;
}

/** Lignes lisibles d'un résultat d'inspection (écran Opérations). */
export function describeInspection(s: InspectionSnapshot): InspectionLine[] {
  const canonicalMismatch = s.googleCanonical && s.userCanonical ? !sameCanonical(s.googleCanonical, s.userCanonical) : null;
  return [
    { label: "Page", value: s.url },
    { label: "État dans Google", value: verdictLabel(s.verdict) },
    { label: "Raison donnée par Google", value: s.coverageState ?? "Non communiquée" },
    { label: "Dernier passage du robot de Google", value: s.lastCrawlTime ? formatInstantDayFr(s.lastCrawlTime) : "Aucun passage connu" },
    { label: "Inspection du", value: formatInstantDayFr(s.inspectedAt) },
    { label: "Lecture de la page par Google", value: pageFetchLabel(s.pageFetchState) },
    { label: "Fichier robots.txt", value: robotsTxtLabel(s.robotsTxtState) },
    { label: "Autorisation d’indexer", value: indexingStateLabel(s.indexingState) },
    { label: "Adresse de référence (canonique)", value: canonicalComparison({ googleCanonical: s.googleCanonical, userCanonical: s.userCanonical, canonicalMismatch }) },
  ];
}

// ─────────────────────────────────────────────────────────────
// Bandeau « page d'accueil exclue de Google »
// ─────────────────────────────────────────────────────────────

/**
 * Premières vérifications par défaut (page explorée ou détectée mais non indexée, sans autre cause connue), dans l'ordre.
 * Pour une page précise, utiliser `exclusionChecksFor(page)` : les vérifications dépendent de la cause connue.
 */
export const EXCLUSION_CHECKS: readonly string[] = [
  "Demander l’indexation de la page dans Search Console : outil « Inspection de l’URL », puis « Demander une indexation ».",
  "Vérifier que le contenu n’est pas trop proche de celui d’un autre site (textes repris ou copiés) : Google écarte les pages qu’il juge en double.",
  "Ajouter des liens vers la page : depuis les autres pages du site (liens internes) et depuis d’autres sites (partenaires, annuaires, réseaux sociaux).",
];

/**
 * Cause d'une exclusion, déduite de l'inspection, par ordre de priorité :
 *  - « noindex »     : la page demande elle-même à ne pas être indexée (balise ou en-tête HTTP) ;
 *  - « robots »      : robots.txt interdit à Google de lire la page ;
 *  - « fetch_error » : Google n'a pas pu lire la page (404, 5xx, redirection, accès refusé…) ;
 *  - « canonical »   : Google a retenu une autre adresse de référence (la page est vue comme un double) ;
 *  - « not_indexed » : aucune de ces causes (« Explorée / Détectée, actuellement non indexée »).
 */
export type ExclusionCause = "noindex" | "robots" | "fetch_error" | "canonical" | "not_indexed";

type CausePage = Pick<
  PageIndexationStatus,
  "isHome" | "indexingState" | "robotsTxtState" | "pageFetchState" | "canonicalMismatch" | "googleCanonical" | "userCanonical" | "lastCrawlAt"
> &
  /** Adresse inspectée : une adresse de référence retenue par Google qui en diffère vaut aussi « canonique différente ». */
  Partial<Pick<PageIndexationStatus, "url">>;

const code = (value: string | null | undefined) => (value ?? "").trim().toUpperCase();

export function exclusionCauseOf(page: CausePage): ExclusionCause {
  if (NOINDEX_STATES.has(code(page.indexingState))) return "noindex";
  if (code(page.robotsTxtState) === "DISALLOWED" || code(page.indexingState) === "BLOCKED_BY_ROBOTS_TXT" || code(page.pageFetchState) === "BLOCKED_ROBOTS_TXT") return "robots";
  if (FETCH_ERROR_STATES.has(code(page.pageFetchState))) return "fetch_error";
  if (page.canonicalMismatch === true) return "canonical";
  // Google a retenu une autre page (ou un autre site) que celle inspectée : les alias du même site sont écartés en amont.
  if (page.googleCanonical && page.url && !sameCanonical(page.googleCanonical, page.url)) return "canonical";
  return "not_indexed";
}

/** Cause en quelques mots (détail des alertes, phrase du superviseur). */
export function exclusionCauseLabel(page: CausePage): string {
  switch (exclusionCauseOf(page)) {
    case "noindex":
      return "la page demande à ne pas être indexée (consigne « noindex »)";
    case "robots":
      return "le fichier robots.txt interdit à Google de lire la page";
    case "fetch_error":
      return `Google n’a pas pu lire la page (${pageFetchLabel(page.pageFetchState)})`;
    case "canonical":
      return `Google a retenu une autre adresse de référence (${page.googleCanonical ?? "adresse non communiquée"})`;
    default:
      return page.lastCrawlAt ? "Google a exploré la page sans l’ajouter à son index" : "Google connaît la page sans l’avoir ajoutée à son index";
  }
}

const subjectOf = (page: Pick<CausePage, "isHome">) => (page.isHome ? "la page d’accueil" : "cette page");
const REQUEST_INDEXING = "Une fois la correction en ligne, demander l’indexation dans Search Console : outil « Inspection de l’URL », puis « Demander une indexation ».";

/** Vérifications à proposer pour une page exclue, selon la cause connue (la première est la plus utile). */
export function exclusionChecksFor(page: CausePage): readonly string[] {
  switch (exclusionCauseOf(page)) {
    case "noindex":
      return [
        `Retirer la consigne « noindex » de ${subjectOf(page)} : balise « robots » dans le code de la page, ou en-tête « X-Robots-Tag » envoyé par le serveur.`,
        "Chercher le réglage qui l’a ajoutée : extension SEO, case « Demander aux moteurs de recherche de ne pas indexer ce site » de WordPress, ou configuration du serveur.",
        REQUEST_INDEXING,
      ];
    case "robots":
      return [
        `Autoriser ${subjectOf(page)} dans le fichier robots.txt du site : retirer la règle « Disallow » qui la bloque.`,
        "Vérifier le fichier corrigé avec l’outil de test de robots.txt de Search Console.",
        REQUEST_INDEXING,
      ];
    case "fetch_error":
      return [
        `Corriger l’erreur « ${pageFetchLabel(page.pageFetchState)} » : ${subjectOf(page)} doit s’ouvrir normalement (réponse 200) pour Google.`,
        "Vérifier l’hébergement, les redirections et les règles d’accès (mot de passe, pare-feu) qui pourraient bloquer Google.",
        REQUEST_INDEXING,
      ];
    case "canonical":
      return [
        "Corriger l’adresse de référence (balise canonique) ou la redirection : une seule adresse doit servir la page, les autres doivent y renvoyer.",
        "Vérifier que le contenu n’est pas trop proche de celui de l’autre adresse : Google garde une seule version des pages qu’il juge en double.",
        REQUEST_INDEXING,
      ];
    default:
      return EXCLUSION_CHECKS;
  }
}

/** Ce que l'exclusion veut dire, selon la cause connue (sans la conséquence). */
export function exclusionExplanation(page: CausePage): string {
  const subject = subjectOf(page);
  const Subject = subject.charAt(0).toUpperCase() + subject.slice(1);
  switch (exclusionCauseOf(page)) {
    case "noindex":
      return `${Subject} demande elle-même à ne pas être indexée : elle porte une consigne « noindex » (${
        code(page.indexingState) === "BLOCKED_BY_HTTP_HEADER" ? "en-tête HTTP envoyé par le serveur" : "balise dans le code de la page"
      }), et Google la respecte.`;
    case "robots":
      return `Le fichier robots.txt du site interdit à Google de lire ${subject} : Google ne peut pas en connaître le contenu.`;
    case "fetch_error":
      return `Google n’a pas pu lire ${subject} : ${pageFetchLabel(page.pageFetchState)}.`;
    case "canonical":
      return `Google considère ${subject} comme un double de ${page.googleCanonical ?? "une autre adresse"} et a retenu cette autre adresse à sa place.`;
    default:
      return page.lastCrawlAt
        ? `Google a exploré ${subject} mais ne l’a pas ajoutée à son index.`
        : `Google connaît ${subject} mais ne l’a pas ajoutée à son index ; aucun passage de son robot n’est connu.`;
  }
}

/** Phrase courte des vérifications pour la carte de la page Projets. */
function shortChecks(page: CausePage): string {
  switch (exclusionCauseOf(page)) {
    case "noindex":
      return "À vérifier : retirer la consigne « noindex » de la page, puis demander l’indexation.";
    case "robots":
      return "À vérifier : autoriser la page dans robots.txt, puis demander l’indexation.";
    case "fetch_error":
      return `À vérifier : corriger l’erreur « ${pageFetchLabel(page.pageFetchState)} », puis demander l’indexation.`;
    case "canonical":
      return "À vérifier : corriger la balise canonique ou la redirection, puis demander l’indexation.";
    default:
      return "À vérifier : demande d’indexation dans Search Console, contenu trop proche d’un autre site, liens vers la page.";
  }
}

/** Conséquence d'une exclusion de l'accueil : seule cette page disparaît de Google, pas forcément tout le site. */
export const HOME_EXCLUSION_CONSEQUENCE =
  "Tant que c’est le cas, la page d’accueil ne peut pas apparaître dans les résultats de Google. C’est elle qui répond en général aux recherches sur le nom du site ; les autres pages du site peuvent, elles, rester visibles.";

export interface ExclusionBannerModel {
  /** « critical » : constat récent ; « warning » : constat périmé, à revérifier. */
  tone: "critical" | "warning";
  /** Cause connue de l'exclusion (détermine l'explication et les vérifications). */
  cause: ExclusionCause;
  title: string;
  /** Ce que cela veut dire, en clair : explication selon la cause, puis conséquence. */
  meaning: string;
  /** « Raison donnée par Google : … ». */
  reason: string;
  /** « Dernier passage du robot de Google : … · inspection du … ». */
  dates: string;
  /** Phrase sur l'adresse de référence, seulement si Google en a retenu une autre. */
  canonicalNote: string | null;
  /** Phrase d'avertissement quand le constat est périmé. */
  staleNote: string | null;
  checks: readonly string[];
  href: string;
  linkLabel: string;
}

function datesLine(page: PageIndexationStatus): string {
  const crawl = page.lastCrawlAt ? `Dernier passage du robot de Google : ${formatInstantDayFr(page.lastCrawlAt)}` : "Aucun passage du robot de Google connu";
  return `${crawl} · inspection du ${formatInstantDayFr(page.inspectedAt)}.`;
}

/** Contenu du bandeau quand la page d'accueil est exclue (constat récent ou périmé) ; null sinon. */
export function homeExclusionBanner(status: Pick<SiteIndexationStatus, "siteId" | "home" | "staleAfterDays">): ExclusionBannerModel | null {
  const home = status.home;
  if (home.lastKnown !== "excluded" || (home.state !== "excluded" && home.state !== "stale")) return null;
  const stale = home.state === "stale";
  return {
    tone: stale ? "warning" : "critical",
    cause: exclusionCauseOf(home),
    title: stale ? "La page d’accueil était exclue de Google à la dernière vérification" : "La page d’accueil est exclue de Google",
    meaning: `${exclusionExplanation(home)} ${HOME_EXCLUSION_CONSEQUENCE}`,
    reason: `Raison donnée par Google : ${home.reason ?? verdictLabel(home.verdict)}.`,
    dates: datesLine(home),
    canonicalNote: home.canonicalMismatch ? canonicalComparison(home) : null,
    staleNote: stale
      ? `Ce constat date de plus de ${status.staleAfterDays} jours : relancez l’inspection pour savoir si la situation a changé.`
      : null,
    checks: exclusionChecksFor(home),
    href: indexationDetailHref(status.siteId),
    linkLabel: "Voir le détail de l’indexation",
  };
}

/** Invitation discrète quand la page d'accueil n'a jamais été inspectée ; null sinon. */
export function inspectionInvite(status: Pick<SiteIndexationStatus, "siteId" | "home">): { text: string; href: string; linkLabel: string } | null {
  if (status.home.inspectedAt !== null) return null;
  return {
    text: "La présence de la page d’accueil dans l’index de Google n’a pas encore été vérifiée.",
    href: indexationDetailHref(status.siteId),
    linkLabel: "Lancer l’inspection",
  };
}

/** Résumé court pour la carte d'un site (page Projets) ; null si l'accueil n'est pas connu comme exclu. */
export function homeExclusionCardText(status: Pick<SiteIndexationStatus, "siteId" | "home" | "staleAfterDays">): {
  tone: "critical" | "warning";
  title: string;
  detail: string;
  checks: string;
} | null {
  const banner = homeExclusionBanner(status);
  if (!banner) return null;
  const crawl = status.home.lastCrawlAt ? ` Dernier passage du robot le ${formatInstantDayFr(status.home.lastCrawlAt)}.` : "";
  return {
    tone: banner.tone,
    title: banner.tone === "critical" ? "Accueil exclu de Google" : "Accueil exclu de Google (à revérifier)",
    detail: `La page d’accueil ne peut pas apparaître dans Google tant que c’est le cas ; c’est elle qui répond en général aux recherches sur le nom du site. ${banner.reason}${crawl}`,
    checks: shortChecks(status.home),
  };
}
