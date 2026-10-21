/**
 * Petites fonctions pures partagées par les contrôles (lot 2). Convention de lecture d'une page :
 *  - CONVENTION DU ROBOT (lot 1) : une URL redirigée a SA PROPRE ligne ; `statusCode` = code de la PREMIÈRE réponse (301, 302…),
 *    `redirectChain` = les seuls sauts { url demandée, status 3xx } (le premier porte `url`), `finalUrl` = la destination, explorée comme
 *    une page distincte si elle est dans la portée : son code final se lit sur la ligne de la cible, retrouvée par URL (env.targets) ;
 *  - page bloquée par robots.txt : blockedByRobots vrai, statusCode et fetchError nuls, aucune requête (ce n'est pas une erreur) ;
 *  - échec de récupération (délai, connexion refusée, DNS, certificat) : statusCode nul et fetchError renseigné ;
 *  - une page « HTML lue » a répondu 2xx avec un contenu HTML (ou de type inconnu) et sans erreur de récupération.
 */
import type { AuditPageData } from "./types";

type PageLike = Pick<AuditPageData, "statusCode" | "contentType" | "fetchError">;
type RobotsLike = Pick<AuditPageData, "robotsMeta" | "xRobotsTag">;

/** Vrai si la valeur (meta robots ou X-Robots-Tag) contient la directive, en minuscules, comme jeton entier. */
export function hasRobotsDirective(value: string | null | undefined, directive: string): boolean {
  if (!value) return false;
  return value
    .toLowerCase()
    .split(/[\s,;]+/)
    .includes(directive.toLowerCase());
}

/** noindex déclaré par la meta robots ou l'en-tête X-Robots-Tag (« none » équivaut à noindex, nofollow). */
export function isNoindex(p: RobotsLike): boolean {
  return (
    hasRobotsDirective(p.robotsMeta, "noindex") ||
    hasRobotsDirective(p.xRobotsTag, "noindex") ||
    hasRobotsDirective(p.robotsMeta, "none") ||
    hasRobotsDirective(p.xRobotsTag, "none")
  );
}

/** nofollow déclaré par la meta robots ou X-Robots-Tag (« none » compris). */
export function isNofollow(p: RobotsLike): boolean {
  return (
    hasRobotsDirective(p.robotsMeta, "nofollow") ||
    hasRobotsDirective(p.xRobotsTag, "nofollow") ||
    hasRobotsDirective(p.robotsMeta, "none") ||
    hasRobotsDirective(p.xRobotsTag, "none")
  );
}

export const isRedirectStatus = (code: number | null | undefined): boolean => code != null && code >= 300 && code < 400;
export const isErrorStatus = (code: number | null | undefined): boolean => code != null && code >= 400;
/** Cible « en erreur » pour un contrôle : 4xx, 5xx ou aucune réponse (null). */
export const isErrorOrNoResponse = (code: number | null | undefined): boolean => code == null || code >= 400;

/** Page dont le HTML a été lu : 2xx, type HTML (ou inconnu), sans erreur de récupération. */
export function isHtmlPage(p: PageLike): boolean {
  if (p.fetchError) return false;
  if (p.statusCode == null || p.statusCode < 200 || p.statusCode >= 300) return false;
  return p.contentType == null || p.contentType === "" || p.contentType.toLowerCase().includes("html");
}

/** Page HTML lue et indexable (ni noindex, ni bloquée par robots.txt, `indexable` vrai). */
export function isIndexableHtmlPage(p: PageLike & Pick<AuditPageData, "indexable" | "blockedByRobots">): boolean {
  return isHtmlPage(p) && p.indexable && !p.blockedByRobots;
}

/** Vrai si l'adresse commence par http:// (insensible à la casse). */
export const isHttpUrl = (url: string | null | undefined): boolean => !!url && /^http:\/\//i.test(url);
export const isHttpsUrl = (url: string | null | undefined): boolean => !!url && /^https:\/\//i.test(url);

/** Chemin d'une adresse (sans domaine, requête ni ancre) ; chaîne vide si l'adresse est illisible. */
export function urlPath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
}

/** Nombre de paramètres de la requête d'une adresse ; 0 si l'adresse est illisible. */
export function urlParamCount(url: string): number {
  try {
    return Array.from(new URL(url).searchParams.keys()).length;
  } catch {
    return 0;
  }
}

/** Code de langue primaire en minuscules (« fr-CA » → « fr », « x-default » → « x-default »), ou null. */
export function primaryLang(code: string | null | undefined): string | null {
  if (!code) return null;
  const c = code.trim().toLowerCase();
  if (!c) return null;
  if (c === "x-default") return "x-default";
  return c.split(/[-_]/)[0] || null;
}

/** Récupération échouée : aucune réponse ET une erreur de récupération (une page bloquée par robots.txt n'est PAS un échec). */
export function isFailedFetch(p: Pick<AuditPageData, "statusCode" | "fetchError" | "blockedByRobots">): boolean {
  return p.statusCode == null && !!p.fetchError && !p.blockedByRobots;
}

/** Page en erreur : 4xx, 5xx ou échec de récupération (pas une redirection, pas une page bloquée par robots.txt). */
export function isErrorPage(p: Pick<AuditPageData, "statusCode" | "fetchError" | "blockedByRobots">): boolean {
  return (p.statusCode != null && p.statusCode >= 400) || isFailedFetch(p);
}
