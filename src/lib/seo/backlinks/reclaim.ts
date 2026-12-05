/**
 * Liens à récupérer (module PUR : aucun accès réseau ni base, importable côté navigateur et côté serveur).
 *
 * Idée : des sites font un lien vers une page de votre site qui n'existe plus. Ce lien ne vous profite plus ; une redirection
 * permanente (301) vers la page vivante la plus proche le récupère. Ce module :
 *  - rapproche les adresses cibles des liens avec les pages du dernier audit (code 4xx, 5xx, redirection vers une erreur)
 *    et avec l'indication « cassé » du fournisseur (`isBroken`, `urlToStatusCode`) ;
 *  - propose la page vivante la plus proche (mots du chemin + titre) ou, à défaut, la page d'accueil ;
 *  - écrit la règle de redirection prête à copier (nginx et Apache) ;
 *  - regroupe par adresse cible et trie par meilleure autorité du domaine source.
 *
 * Prudence : une cible absente de l'audit ET non signalée par le fournisseur n'est JAMAIS listée (on ne devine pas).
 * Un chiffre inconnu vaut `null`, jamais 0.
 */
import { authorityFromRank } from "./authority";

// ─────────────────────────────────────────────────────────────
// Constantes (réglables, documentées)
// ─────────────────────────────────────────────────────────────

/**
 * Score de proximité minimal (0-1) pour proposer une page proche. En dessous, on propose la page d'accueil avec la mention
 * « aucune page proche trouvée, vérifiez à la main » : mieux vaut une redirection prudente qu'une redirection hors sujet.
 */
export const MIN_PROXIMITY = 0.3;
/** Poids du chemin et du titre dans le score de proximité (somme = 1). */
export const PATH_WEIGHT = 0.6;
export const TITLE_WEIGHT = 0.4;
/** Domaines sources détaillés par ligne (les plus autoritaires). */
export const MAX_SOURCES_PER_ITEM = 5;
/** Lignes renvoyées au plus (les mieux classées) ; le total réel est dans `totalTargets`. */
export const MAX_RECLAIM_ITEMS = 500;

export const NO_CLOSE_PAGE_NOTE = "Aucune page proche trouvée : la page d'accueil est proposée par défaut, vérifiez à la main.";

// ─────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────

/** Un lien entrant du dernier relevé (sous-ensemble de `BacklinkRow`). */
export interface ReclaimLink {
  urlFrom: string;
  urlTo: string;
  domainFrom: string;
  /** Rang du domaine source, 0-1000. */
  domainRank: number | null;
}

/** Indication « cassé » du fournisseur pour un lien (relevés anciens : absente). */
export interface ProviderFlag {
  isBroken: boolean | null;
  urlToStatusCode: number | null;
}

/** Une page du dernier audit terminé (colonnes minimales). */
export interface ReclaimAuditPage {
  url: string;
  finalUrl: string | null;
  /** Code de la première réponse ; null = pas de réponse. */
  statusCode: number | null;
  /** La page redirige (chaîne de redirections non vide). */
  redirects: boolean;
  title: string | null;
  indexable: boolean;
  contentType: string | null;
}

export type ReclaimReasonKind = "not_found" | "client_error" | "redirect_to_error" | "server_error" | "provider_broken";

export interface ReclaimSource {
  domain: string;
  /** Autorité 0-100 (rang / 10), null si inconnue. */
  authority: number | null;
}

export interface ReclaimProposal {
  /** Adresse complète de la page proposée. */
  url: string;
  /** Chemin (avec paramètres éventuels) de la page proposée. */
  path: string;
  /** Proximité 0-1 (2 décimales) de la meilleure page trouvée ; 0 s'il n'y a aucun candidat. */
  score: number;
  /** true = aucune page assez proche : la page d'accueil est proposée par défaut. */
  fallback: boolean;
  /** Mention à afficher quand `fallback` est vrai, sinon null. */
  note: string | null;
}

export interface RedirectRules {
  /** `location = /ancien { return 301 /nouveau; }` ; null si le chemin ne peut pas être écrit sans risque. */
  nginx: string | null;
  /** `Redirect 301 /ancien /nouveau` ; null si le chemin ne peut pas être écrit sans risque. */
  apache: string | null;
  /** Pourquoi la règle manque, ou précaution à connaître ; null sinon. */
  note: string | null;
}

export interface ReclaimItem {
  /** Adresse cible telle qu'elle apparaît dans les liens (celle du lien le plus autoritaire). */
  targetUrl: string;
  /** Chemin (avec paramètres éventuels) de la page perdue. */
  path: string;
  reason: ReclaimReasonKind;
  /** Motif lisible. */
  reasonText: string;
  /** Code HTTP en cause, null si inconnu. */
  statusCode: number | null;
  /** true = erreur serveur (5xx) : peut être passagère, à vérifier avant de rediriger. */
  transient: boolean;
  linkCount: number;
  domainCount: number;
  /** Meilleure autorité (0-100) parmi les domaines sources, null si inconnue. */
  bestAuthority: number | null;
  /** Les domaines sources les plus autoritaires (5 au plus). */
  sources: ReclaimSource[];
  proposal: ReclaimProposal;
  rules: RedirectRules;
}

export interface ReclaimInput {
  /** Domaine du site (minuscules, sans « www. »). */
  siteDomain: string;
  links: readonly ReclaimLink[];
  /** Clé : voir `flagKey`. */
  providerFlags?: ReadonlyMap<string, ProviderFlag>;
  /** Pages du dernier audit terminé. */
  pages: readonly ReclaimAuditPage[];
}

export type ReclaimStatus = "ok" | "no_snapshot" | "no_audit";

/** Rapport renvoyé par la route et par `listReclaimableBacklinks`. */
export interface ReclaimReport {
  status: ReclaimStatus;
  /** Date de l'audit utilisé (ISO), null s'il n'y en a pas. */
  auditDate: string | null;
  /** Date du relevé de backlinks utilisé (ISO ou AAAA-MM-JJ), null s'il n'y en a pas. */
  snapshotDate: string | null;
  items: ReclaimItem[];
  /** Nombre total de pages perdues trouvées (peut dépasser `items.length`). */
  totalTargets: number;
}

export const emptyReclaimReport = (status: ReclaimStatus, auditDate: string | null = null, snapshotDate: string | null = null): ReclaimReport => ({
  status,
  auditDate,
  snapshotDate,
  items: [],
  totalTargets: 0,
});

// ─────────────────────────────────────────────────────────────
// Normalisation des adresses
// ─────────────────────────────────────────────────────────────

function parseHttp(raw: string): URL | null {
  const text = raw.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** Hôte comparable : minuscules, sans « www. », sans point final. */
export function normalizeHostName(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
}

/**
 * Clé de rapprochement d'une adresse : hôte en minuscules sans « www. », sans fragment, barre finale indifférente,
 * http/https indifférent, paramètres conservés, hexadécimal des « %xx » en majuscules. Null si l'adresse est illisible.
 */
export function normalizeTargetUrl(raw: string): string | null {
  const url = parseHttp(raw);
  if (!url) return null;
  const path = url.pathname === "/" ? "/" : url.pathname.replace(/\/+$/, "") || "/";
  return `${normalizeHostName(url.hostname)}${path}${url.search}`.replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase());
}

/** Chemin et paramètres d'une adresse (« /blog/article?x=1 ») ; null si illisible. */
export function targetPath(raw: string): string | null {
  const url = parseHttp(raw);
  return url ? `${url.pathname}${url.search}` : null;
}

function hostOf(raw: string): string | null {
  const url = parseHttp(raw);
  return url ? normalizeHostName(url.hostname) : null;
}

/** Clé d'un lien pour `ProviderFlag` : page source et page cible séparées par un caractère nul (comme `linkKey`). */
export const flagKey = (urlFrom: string, urlTo: string): string => `${urlFrom}\u0000${urlTo}`;

// ─────────────────────────────────────────────────────────────
// Mots et similarité
// ─────────────────────────────────────────────────────────────

const STOP_WORDS = new Set(["le", "la", "les", "de", "du", "des", "un", "une", "et", "en", "au", "aux", "the", "of", "and", "for", "to", "html", "htm", "php"]);

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Mots d'un texte : sans accent, minuscules, découpés sur tout ce qui n'est pas lettre ou chiffre, sans mots vides. */
export function words(text: string): string[] {
  const clean = text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
  const out: string[] = [];
  for (const raw of clean.split(/[^a-z0-9]+/)) {
    if (!raw || STOP_WORDS.has(raw)) continue;
    if (raw.length < 2 && !/^\d$/.test(raw)) continue;
    // Pluriel simple : « tarifs » et « tarif » se rejoignent.
    out.push(raw.length > 3 && raw.endsWith("s") ? raw.slice(0, -1) : raw);
  }
  return out;
}

/** Mots du chemin d'une adresse : tirets, soulignés, extension et accents retirés, paramètres ignorés. */
export function pathWords(pathOrUrl: string): string[] {
  const url = parseHttp(pathOrUrl.startsWith("/") ? `https://x.invalid${pathOrUrl}` : pathOrUrl);
  const path = url ? url.pathname : pathOrUrl.split(/[?#]/)[0];
  return words(safeDecode(path).replace(/\.[a-z0-9]{2,5}$/i, ""));
}

const dice = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => {
  if (a.size === 0 || b.size === 0) return 0;
  let common = 0;
  for (const w of a) if (b.has(w)) common++;
  return (2 * common) / (a.size + b.size);
};

/** Part des mots de `needle` qui se retrouvent dans `haystack` (adapté à un titre long face à un chemin court). */
const containment = (needle: ReadonlySet<string>, haystack: ReadonlySet<string>): number => {
  if (needle.size === 0) return 0;
  let common = 0;
  for (const w of needle) if (haystack.has(w)) common++;
  return common / needle.size;
};

const round2 = (v: number): number => Math.round(v * 100) / 100;

/**
 * Proximité 0-1 entre la page perdue (ses mots de chemin) et une page vivante : similarité des mots du chemin (Dice) pondérée
 * à 60 %, part des mots perdus retrouvés dans le titre de la page vivante pondérée à 40 %.
 */
export function proximityScore(lostWords: readonly string[], candidatePath: string, candidateTitle: string | null): number {
  const lost = new Set(lostWords);
  if (lost.size === 0) return 0;
  const pathSim = dice(lost, new Set(pathWords(candidatePath)));
  const titleSim = candidateTitle ? containment(lost, new Set(words(candidateTitle))) : 0;
  return round2(PATH_WEIGHT * pathSim + TITLE_WEIGHT * titleSim);
}

// ─────────────────────────────────────────────────────────────
// Pages de l'audit
// ─────────────────────────────────────────────────────────────

const isClientError = (code: number | null): code is number => code !== null && code >= 400 && code < 500;
const isServerError = (code: number | null): code is number => code !== null && code >= 500 && code < 600;

/** Page vivante candidate : 200, HTML, indexable, sans redirection, sur le domaine du site. */
function isLivePage(p: ReclaimAuditPage, siteDomain: string): boolean {
  if (p.statusCode !== 200 || p.redirects || !p.indexable) return false;
  if (!p.contentType || !/html/i.test(p.contentType)) return false;
  return hostOf(p.url) === siteDomain;
}

interface AuditVerdict {
  kind: ReclaimReasonKind;
  statusCode: number;
  text: string;
}

function auditVerdict(page: ReclaimAuditPage, byKey: ReadonlyMap<string, ReclaimAuditPage>): AuditVerdict | null {
  if (page.redirects) {
    const finalKey = page.finalUrl ? normalizeTargetUrl(page.finalUrl) : null;
    const dest = finalKey ? byKey.get(finalKey) : undefined;
    if (!dest || dest === page) return null;
    const where = targetPath(dest.url) ?? dest.url;
    if (isClientError(dest.statusCode)) {
      return { kind: "redirect_to_error", statusCode: dest.statusCode, text: `La page redirige vers ${where}, qui est en erreur (${dest.statusCode}).` };
    }
    if (isServerError(dest.statusCode)) {
      return { kind: "server_error", statusCode: dest.statusCode, text: `La page redirige vers ${where}, qui répond par une erreur serveur (${dest.statusCode}), peut-être passagère.` };
    }
    return null;
  }
  const code = page.statusCode;
  if (isClientError(code)) {
    if (code === 404) return { kind: "not_found", statusCode: code, text: "La page n'existe plus (erreur 404)." };
    if (code === 410) return { kind: "not_found", statusCode: code, text: "La page a été supprimée (erreur 410)." };
    return { kind: "client_error", statusCode: code, text: `La page répond par une erreur ${code}.` };
  }
  if (isServerError(code)) {
    return { kind: "server_error", statusCode: code, text: `Erreur serveur (${code}), peut-être passagère : vérifiez avant de rediriger.` };
  }
  return null;
}

function providerVerdict(flag: ProviderFlag): AuditVerdict | null {
  const code = flag.urlToStatusCode;
  const brokenByCode = code !== null && code >= 400;
  if (flag.isBroken !== true && !brokenByCode) return null;
  if (isServerError(code)) {
    return { kind: "server_error", statusCode: code, text: `Le fournisseur de données signale une erreur serveur (${code}), peut-être passagère.` };
  }
  return {
    kind: "provider_broken",
    statusCode: brokenByCode ? code : 0,
    text: `Signalée comme cassée par le fournisseur de données${brokenByCode ? ` (erreur ${code})` : ""}.`,
  };
}

// ─────────────────────────────────────────────────────────────
// Règles de redirection
// ─────────────────────────────────────────────────────────────

/** Ancien chemin : lettres, chiffres et quelques signes courants ; espace et parenthèses obligent à mettre des guillemets. */
const OLD_PATH_SAFE = /^[\p{L}\p{N}/_.\-~]+$/u;
const OLD_PATH_QUOTABLE = /^[\p{L}\p{N}/_.\-~ ()+,:@!=&*]+$/u;
/** Nouveau chemin : tel qu'il sera envoyé au navigateur (déjà encodé), donc sans aucun caractère spécial. */
const NEW_PATH_SAFE = /^\/[A-Za-z0-9/_.\-~%]*$/;

/**
 * Règles de redirection 301 d'un chemin vers un autre (chemins seulement, jamais d'adresse complète).
 * Les caractères qui auraient une signification pour nginx ou Apache (`;`, `$`, `{`, `}`, guillemets, `\`, `#`, `%`, `?`) font
 * renoncer à la règle plutôt que de risquer une configuration cassée : la note l'explique.
 */
export function redirectRules(oldPathRaw: string, newPathRaw: string): RedirectRules {
  if (oldPathRaw.includes("?")) {
    return { nginx: null, apache: null, note: "L'adresse contient des paramètres : écrivez la règle à la main, une règle sur le chemin seul redirigerait trop de pages." };
  }
  const oldPath = safeDecode(oldPathRaw);
  if (oldPath === "/" || oldPath === "") {
    return { nginx: null, apache: null, note: "C'est la page d'accueil : corrigez-la directement sur le site, une redirection n'a pas de sens ici." };
  }
  if (oldPath.replace(/\/+$/, "") === newPathRaw.replace(/\/+$/, "")) {
    return { nginx: null, apache: null, note: "La page proposée est la page perdue elle-même : choisissez une autre destination." };
  }
  const old = OLD_PATH_SAFE.test(oldPath) ? oldPath : OLD_PATH_QUOTABLE.test(oldPath) ? `"${oldPath}"` : null;
  if (old === null || !oldPath.startsWith("/")) {
    return { nginx: null, apache: null, note: "Le chemin contient des caractères spéciaux : écrivez la règle à la main." };
  }
  if (!NEW_PATH_SAFE.test(newPathRaw)) {
    return { nginx: null, apache: null, note: "La page proposée contient des caractères spéciaux : écrivez la règle à la main." };
  }
  return {
    nginx: `location = ${old} { return 301 ${newPathRaw}; }`,
    apache: `Redirect 301 ${old} ${newPathRaw}`,
    note: null,
  };
}

/**
 * `Redirect` d'Apache s'applique aussi à tout ce qui commence par le chemin : si une page vivante de l'audit se trouve
 * dessous, on le signale (la règle nginx, elle, est exacte).
 */
function withPrefixWarning(rules: RedirectRules, path: string, pages: readonly ReclaimAuditPage[], siteDomain: string): RedirectRules {
  if (!rules.apache) return rules;
  const prefix = `${safeDecode(path).replace(/\/+$/, "")}/`;
  const child = pages.find((p) => isLivePage(p, siteDomain) && safeDecode(targetPath(p.url) ?? "").startsWith(prefix));
  if (!child) return rules;
  return {
    ...rules,
    note: `Avec Apache, cette règle redirige aussi les adresses qui commencent par ce chemin, par exemple ${targetPath(child.url)} : préférez la règle nginx ou une règle limitée à l'adresse exacte.`,
  };
}

// ─────────────────────────────────────────────────────────────
// Rapprochement et proposition
// ─────────────────────────────────────────────────────────────

interface Group {
  key: string;
  links: ReclaimLink[];
  verdict: AuditVerdict | null;
  conflict: boolean;
}

/** Meilleure page vivante pour une page perdue (hors elle-même). */
export function closestPage(
  lostPath: string,
  lostKey: string,
  pages: readonly ReclaimAuditPage[],
  siteDomain: string,
): ReclaimProposal {
  const lostWords = pathWords(lostPath);
  let best: { page: ReclaimAuditPage; score: number; len: number } | null = null;
  let home: ReclaimAuditPage | null = null;
  for (const page of pages) {
    if (!isLivePage(page, siteDomain)) continue;
    const key = normalizeTargetUrl(page.url);
    if (!key || key === lostKey) continue;
    const path = targetPath(page.url) ?? "/";
    if (path === "/" && !home) home = page;
    const score = proximityScore(lostWords, path, page.title);
    const len = path.length;
    const better =
      !best ||
      score > best.score ||
      (score === best.score && (len < best.len || (len === best.len && page.url < best.page.url)));
    if (better) best = { page, score, len };
  }
  if (best && best.score >= MIN_PROXIMITY) {
    return { url: best.page.url, path: targetPath(best.page.url) ?? "/", score: best.score, fallback: false, note: null };
  }
  return {
    url: home ? home.url : `https://${siteDomain}/`,
    path: "/",
    score: best ? best.score : 0,
    fallback: true,
    note: NO_CLOSE_PAGE_NOTE,
  };
}

const rankOf = (l: ReclaimLink): number => (typeof l.domainRank === "number" && Number.isFinite(l.domainRank) ? l.domainRank : -1);

/**
 * Pages perdues avec leurs liens, une ligne par adresse cible, triées par meilleure autorité du domaine source décroissante,
 * puis nombre de domaines sources, puis nombre de liens, puis adresse.
 */
export function buildReclaimItems(input: ReclaimInput): { items: ReclaimItem[]; totalTargets: number } {
  const siteDomain = normalizeHostName(input.siteDomain);
  const byKey = new Map<string, ReclaimAuditPage>();
  for (const p of input.pages) {
    const key = normalizeTargetUrl(p.url);
    if (key && !byKey.has(key)) byKey.set(key, p);
  }

  const groups = new Map<string, Group>();
  for (const link of input.links) {
    if (hostOf(link.urlTo) !== siteDomain) continue; // cible hors du site (ou illisible) : rien à rediriger ici
    const key = normalizeTargetUrl(link.urlTo);
    if (!key) continue;
    let group = groups.get(key);
    if (!group) {
      const page = byKey.get(key);
      const fromAudit = page ? auditVerdict(page, byKey) : null;
      group = { key, links: [], verdict: fromAudit, conflict: false };
      groups.set(key, group);
    }
    group.links.push(link);
    if (!group.verdict) {
      const flag = input.providerFlags?.get(flagKey(link.urlFrom, link.urlTo));
      const fromProvider = flag ? providerVerdict(flag) : null;
      if (fromProvider) {
        group.verdict = fromProvider;
        group.conflict = byKey.has(key); // l'audit connaît cette page et la trouve vivante
      }
    }
  }

  const items: ReclaimItem[] = [];
  for (const group of groups.values()) {
    const { verdict } = group;
    if (!verdict) continue;
    const sorted = [...group.links].sort((a, b) => rankOf(b) - rankOf(a) || a.urlFrom.localeCompare(b.urlFrom));
    const top = sorted[0];
    const path = targetPath(top.urlTo) ?? "/";

    const bySource = new Map<string, number | null>();
    for (const l of sorted) {
      const domain = normalizeHostName(l.domainFrom || hostOf(l.urlFrom) || "");
      if (!domain) continue;
      const authority = authorityFromRank(l.domainRank);
      const known = bySource.get(domain);
      if (!bySource.has(domain) || (known === null && authority !== null)) bySource.set(domain, authority);
    }
    const sources: ReclaimSource[] = [...bySource.entries()]
      .map(([domain, authority]) => ({ domain, authority }))
      .sort((a, b) => (b.authority ?? -1) - (a.authority ?? -1) || a.domain.localeCompare(b.domain));

    const proposal = closestPage(path, group.key, input.pages, siteDomain);
    const rules = withPrefixWarning(redirectRules(path, proposal.path), path, input.pages, siteDomain);
    const reasonText = group.conflict ? `${verdict.text} L'audit trouve pourtant une page à cette adresse : vérifiez à la main.` : verdict.text;

    items.push({
      targetUrl: top.urlTo,
      path,
      reason: verdict.kind,
      reasonText,
      statusCode: verdict.statusCode > 0 ? verdict.statusCode : null,
      transient: verdict.kind === "server_error",
      linkCount: sorted.length,
      domainCount: bySource.size,
      bestAuthority: sources.reduce<number | null>((best, s) => (s.authority !== null && (best === null || s.authority > best) ? s.authority : best), null),
      sources: sources.slice(0, MAX_SOURCES_PER_ITEM),
      proposal,
      rules,
    });
  }

  items.sort(
    (a, b) =>
      (b.bestAuthority ?? -1) - (a.bestAuthority ?? -1) ||
      b.domainCount - a.domainCount ||
      b.linkCount - a.linkCount ||
      a.targetUrl.localeCompare(b.targetUrl),
  );
  return { items: items.slice(0, MAX_RECLAIM_ITEMS), totalTargets: items.length };
}
