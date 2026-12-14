/**
 * Lecture EN DIRECT d'une page d'un site suivi et comparaison de deux pages (lot A pages). Service en LECTURE SEULE : il ne
 * modifie ni le site suivi ni la base.
 *
 * Sécurité réseau : toute requête passe par `createGuardedFetcher` (audit/fetch-guard.ts), qui porte le garde SSRF complet
 * (domaine du site seulement, www équivalent, DNS validé sur des adresses publiques IPv4 et IPv6, redirections suivies à la main
 * et limitées au domaine, ports 80 et 443, délai et taille bornés). Ce fichier ne réécrit AUCUN garde ; il normalise l'adresse
 * saisie, traduit les erreurs du garde en messages français sans détail réseau, et n'envoie jamais d'identifiants HTTP.
 *
 * Tout texte venu de la page (title, meta, titres, intro, ancres, texte d'instantané) est TIERS : l'appelant (outil du chat) le
 * range dans `donnees`, jamais dans un message.
 *
 * Tout est injectable (`DepsLecture`) : les tests n'ouvrent aucune connexion ni base.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { createGuardedFetcher, FetchGuardError } from "@/lib/seo/audit/fetch-guard";
import { decodeHtml } from "@/lib/seo/audit/crawl-html";
import type { GuardedFetcher } from "@/lib/seo/audit/crawl-types";
import { normalizeHost } from "@/lib/search";
import { extrairePage } from "./extract";
import { AVERTISSEMENT_CANNIBALISATION, communsNormalises, comparerTextes, indicationCannibalisation, normaliserTitre, type ComparaisonTextes, type IndicationCannibalisation } from "./similarite";
import { INTRO_MAX, type Instantane, type InstantaneResume, type LienSortant, type PageExtraite } from "./types";

// ── Constantes ────────────────────────────────────────────────

export const USER_AGENT_LECTURE = "MissionControl-Superviseur/1.0";
export const DELAI_SAUT_MS = 10_000;
export const DELAI_TOTAL_MS = 15_000;
export const OCTETS_MAX = 2_000_000;
export const SAUTS_MAX = 5;
/** H2 et H3 renvoyés au plus. */
export const TITRES_SORTIE_MAX = 15;
/** Liens internes renvoyés au plus. */
export const LIENS_SORTIE_MAX = 50;
/** Instantanés listés au plus. */
export const INSTANTANES_LISTE_MAX = 20;
/** Texte d'un instantané renvoyé au plus (caractères). */
export const TEXTE_INSTANTANE_MAX = 6_000;
const TITLE_MAX = 300;
const META_MAX = 400;

// ── Types ─────────────────────────────────────────────────────

/** Codes d'échec métier (sous-ensemble des codes d'erreur d'outil du chat). */
export type CodeEchecLecture = "ENTREES_INVALIDES" | "INDISPONIBLE";

export interface EchecLecture {
  ok: false;
  code: CodeEchecLecture;
  /** Message français écrit par le serveur : jamais de texte de la page, jamais de détail réseau interne. */
  message: string;
}

export interface SiteLecture {
  id: string;
  domain: string;
}

/** Ligne de surveillance de contenu (SeoPageWatch), lecture seule, sans jeton ni résultat brut. */
export interface LigneSurveillance {
  lastCheckedAt: Date | null;
  lastChangedAt: Date | null;
  lastStatus: number | null;
}

/** Dépendances du service (toutes injectables). */
export interface DepsLecture {
  fetcher: GuardedFetcher;
  extraire: (html: string, pageUrl: string, headers: Record<string, string>) => PageExtraite;
  /** Adresse canonique de surveillance d'une page (`watchedSiteUrl(...).href`), ou null si la page n'est pas surveillable. */
  urlSurveillance: (domaine: string, url: string) => string | null;
  lireSurveillance: (siteId: string, urlSurveillance: string) => Promise<LigneSurveillance | null>;
  listerInstantanes: (siteId: string, url: string, limite: number) => Promise<InstantaneResume[]>;
  lireInstantane: (siteId: string, url: string, options: { le: Date | null }) => Promise<Instantane | null>;
  /** Date du dernier changement de texte enregistré (forme tolérée : Date, texte ISO ou objet portant `date`). */
  dernierChangementInstantane: (siteId: string, url: string) => Promise<Date | string | { date: Date | string } | null>;
}

export interface Redirection {
  url: string;
  status: number;
}

export interface SurveillancePage {
  surveillee: boolean;
  derniereVerification: string | null;
  /** `lastChangedAt` de la surveillance : signal de mise en ligne d'une modification (empreinte différente), pas un diff de texte. */
  dernierSignalChangement: string | null;
  /** Date du dernier changement de TEXTE enregistré par les instantanés. */
  dernierChangementDeContenu: string | null;
  statutDerniereVerification: number | null;
  explication: string;
}

export interface LectureDirecte {
  mode: "EN_DIRECT";
  urlDemandee: string;
  urlFinale: string;
  redirections: Redirection[];
  /** Hôte vers lequel le site redirige hors de son domaine (redirection NON suivie), sinon null. */
  redirectionHorsDomaine: string | null;
  redirectionsTropNombreuses: boolean;
  codeHttp: number;
  contentType: string | null;
  /** Faux : contenu non HTML, seuls le code, l'adresse finale et le type sont renvoyés. */
  html: boolean;
  tronque: boolean;
  title: string | null;
  metaDescription: string | null;
  canonical: string | null;
  metaRobots: string | null;
  xRobotsTag: string | null;
  noindex: boolean;
  h1: string[];
  h2: string[];
  h2Total: number;
  h3: string[];
  h3Total: number;
  nombreMots: number;
  intro: string;
  liensInternes: LienSortant[];
  liensInternesTotal: number;
  surveillance: SurveillancePage;
  instantanes: { disponibles: InstantaneResume[]; note: string | null };
}

export interface LectureInstantane {
  mode: "INSTANTANE";
  urlDemandee: string;
  demandeLe: string;
  instantane: {
    date: string;
    raison: "BASE" | "CHANGEMENT";
    title: string | null;
    h1: string | null;
    nombreMots: number | null;
    intro: string;
    texte: string;
    tronque: boolean;
  } | null;
  aucunInstantane: boolean;
  disponibles: InstantaneResume[];
  note: string | null;
}

export type ResultatLecture = { ok: true; donnees: LectureDirecte | LectureInstantane } | EchecLecture;

export interface ResumePageComparee {
  urlDemandee: string;
  urlFinale: string;
  codeHttp: number;
  title: string | null;
  h1: string[];
  nombreMots: number;
}

export interface Comparaison extends ComparaisonTextes {
  titresIdentiques: boolean;
  h1Communs: string[];
  h2Communs: string[];
  indication: IndicationCannibalisation;
  avertissement: string;
}

export interface ResultatComparaison {
  pageA: ResumePageComparee;
  pageB: ResumePageComparee;
  comparee: boolean;
  /** Pourquoi la comparaison n'a pas eu lieu (page en erreur, contenu non HTML), sinon null. */
  raisonNonComparee: string | null;
  comparaison: Comparaison | null;
}

export type ResultatComparer = { ok: true; donnees: ResultatComparaison } | EchecLecture;

// ── Adresse ───────────────────────────────────────────────────

const nomDomaine = (domaine: string): string => domaine.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[/?#].*$/, "");

export type ResultatUrl = { ok: true; url: string } | { ok: false; message: string };

/**
 * Normalise l'adresse saisie : URL absolue ou chemin (« /tarifs »), résolue contre `https://<domaine>/`. Seuls http et https, ni
 * identifiants ni port non standard, et l'hôte doit être celui du site (« www. » équivalent). Le fragment est retiré.
 */
export function normaliserUrlPage(domaine: string, saisie: string): ResultatUrl {
  const brut = (saisie ?? "").trim();
  if (brut === "") return { ok: false, message: "Adresse de page vide." };
  if (brut.length > 2048) return { ok: false, message: "Adresse de page trop longue." };
  const hoteSite = nomDomaine(domaine);
  let u: URL;
  try {
    u = new URL(brut, `https://${hoteSite}/`);
  } catch {
    return { ok: false, message: "Adresse de page illisible : donnez une URL complète du site ou un chemin comme /tarifs." };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, message: "Seules les adresses http et https sont lues." };
  if (u.username || u.password) return { ok: false, message: "Adresse refusée : elle contient des identifiants." };
  if (u.port) return { ok: false, message: "Adresse refusée : port non standard (seuls les ports 80 et 443 sont lus)." };
  if (normalizeHost(u.hostname) !== normalizeHost(hoteSite)) {
    return { ok: false, message: "Adresse hors du site : seule une page du domaine du site suivi peut être lue (www équivalent)." };
  }
  u.hash = "";
  return { ok: true, url: u.href };
}

// ── Erreurs du garde ──────────────────────────────────────────

const MESSAGES_GARDE: Record<string, { code: CodeEchecLecture; message: string }> = {
  OUT_OF_SCOPE: { code: "ENTREES_INVALIDES", message: "Adresse hors du domaine du site : lecture refusée." },
  BAD_URL: { code: "ENTREES_INVALIDES", message: "Adresse refusée (protocole, identifiants ou format non admis)." },
  BAD_PORT: { code: "ENTREES_INVALIDES", message: "Adresse refusée : seuls les ports 80 et 443 sont lus." },
  PRIVATE_ADDRESS: { code: "INDISPONIBLE", message: "Le nom de domaine pointe vers une adresse non publique : lecture refusée par le garde de sécurité." },
  DNS: { code: "INDISPONIBLE", message: "Le nom de domaine du site n'a pas pu être résolu." },
  CONNECT: { code: "INDISPONIBLE", message: "Connexion au site impossible." },
  TLS: { code: "INDISPONIBLE", message: "Le certificat HTTPS du site est invalide ou n'a pas pu être vérifié." },
  TIMEOUT: { code: "INDISPONIBLE", message: "Le site n'a pas répondu dans le délai imparti (10 secondes par requête)." },
  TOO_MANY_REDIRECTS: { code: "INDISPONIBLE", message: "Trop de redirections successives." },
  ABORTED: { code: "INDISPONIBLE", message: "La lecture a été interrompue." },
};

/** Traduit n'importe quelle erreur en échec métier : jamais le message brut, jamais de détail réseau. */
export function echecDepuisErreur(e: unknown): EchecLecture {
  if (e instanceof FetchGuardError) {
    const m = MESSAGES_GARDE[e.code];
    if (m) return { ok: false, code: m.code, message: m.message };
  }
  return { ok: false, code: "INDISPONIBLE", message: "La page n'a pas pu être lue (erreur réseau)." };
}

// ── Dépendances par défaut ────────────────────────────────────

/** Récupérateur gardé de la lecture de pages : page publique seulement (aucun identifiant HTTP). */
export function creerFetcherPage(domaine: string): GuardedFetcher {
  return createGuardedFetcher({
    domain: nomDomaine(domaine),
    userAgent: USER_AGENT_LECTURE,
    defaultTimeoutMs: DELAI_SAUT_MS,
    totalTimeoutMs: DELAI_TOTAL_MS,
    defaultMaxBytes: OCTETS_MAX,
  });
}

/**
 * Dépendances de production : vrai récupérateur gardé, extraction du lot, surveillance de contenu et instantanés lus avec `prisma`.
 * Les modules qui touchent la base sont importés à la demande (pas de client Prisma créé à l'import de ce fichier).
 */
export async function depsParDefaut(prisma: PrismaClient, domaine: string): Promise<DepsLecture> {
  const [pageWatch, snapshots] = await Promise.all([import("@/lib/seo/operations/page-watch"), import("./snapshots")]);
  return {
    fetcher: creerFetcherPage(domaine),
    extraire: extrairePage,
    urlSurveillance: (d, url) => {
      try {
        return pageWatch.watchedSiteUrl(d, url).href;
      } catch {
        return null;
      }
    },
    lireSurveillance: (siteId, url) =>
      prisma.seoPageWatch.findUnique({
        where: { siteId_url: { siteId, url } },
        select: { lastCheckedAt: true, lastChangedAt: true, lastStatus: true },
      }),
    listerInstantanes: (siteId, url, limite) => snapshots.listerInstantanes(siteId, url, limite, prisma),
    lireInstantane: (siteId, url, options) => snapshots.lireInstantane(siteId, url, options, prisma),
    dernierChangementInstantane: (siteId, url) => snapshots.dernierChangementInstantane(siteId, url, prisma),
  };
}

// ── Lecture en direct ─────────────────────────────────────────

const couper = (s: string | null, max: number): string | null => (s === null ? null : s.length <= max ? s : `${s.slice(0, max - 1)}…`);
/** Longueur maximale d'une adresse ou d'une directive renvoyée au modèle (texte tiers : un site peut en servir de démesurées). */
const URL_SORTIE_MAX = 500;
const DIRECTIVE_SORTIE_MAX = 300;
const coupeUrl = (u: string): string => couper(u, URL_SORTIE_MAX) ?? "";
const enIso = (d: Date | null): string | null => (d && !Number.isNaN(d.getTime()) ? d.toISOString() : null);
const estHtml = (type: string | null): boolean => type !== null && /(?:text\/html|application\/xhtml\+xml)/i.test(type);

interface LectureBrute {
  lecture: Omit<LectureDirecte, "surveillance" | "instantanes">;
  page: PageExtraite | null;
}

/** Récupère la page et en extrait le contenu. Ne touche ni la surveillance ni les instantanés. */
async function lireBrute(urlDemandee: string, deps: DepsLecture): Promise<{ ok: true; brute: LectureBrute } | EchecLecture> {
  let suivi;
  try {
    suivi = await deps.fetcher.fetchFollow({ url: urlDemandee, maxBytes: OCTETS_MAX, timeoutMs: DELAI_SAUT_MS }, { maxHops: SAUTS_MAX });
  } catch (e) {
    return echecDepuisErreur(e);
  }
  const reponse = suivi.response;
  const contentType = reponse.headers["content-type"] ?? null;
  const redirections: Redirection[] = suivi.chain.slice(0, SAUTS_MAX).map((h) => ({ url: coupeUrl(h.url), status: h.status }));
  let hoteHors: string | null = null;
  if (suivi.leftDomain) {
    try {
      hoteHors = new URL(suivi.leftDomain).hostname;
    } catch {
      hoteHors = "hôte illisible";
    }
  }
  const base = {
    mode: "EN_DIRECT" as const,
    urlDemandee: coupeUrl(urlDemandee),
    urlFinale: coupeUrl(suivi.finalUrl),
    redirections,
    redirectionHorsDomaine: hoteHors,
    redirectionsTropNombreuses: suivi.tooManyRedirects || suivi.loop,
    codeHttp: reponse.status,
    contentType: couper(contentType, 100),
    tronque: reponse.truncated,
  };
  const corps = reponse.body;
  const ressembleAHtml = contentType === null && corps.length > 0 && /^\s*<(?:!doctype|html)/i.test(corps.subarray(0, 64).toString("latin1"));
  if (corps.length === 0 || (!estHtml(contentType) && !ressembleAHtml)) {
    return {
      ok: true,
      brute: {
        lecture: {
          ...base, html: false, title: null, metaDescription: null, canonical: null, metaRobots: null, xRobotsTag: null, noindex: false,
          h1: [], h2: [], h2Total: 0, h3: [], h3Total: 0, nombreMots: 0, intro: "", liensInternes: [], liensInternesTotal: 0,
        },
        page: null,
      },
    };
  }
  let page: PageExtraite;
  try {
    page = deps.extraire(decodeHtml(corps, contentType ?? undefined), suivi.finalUrl, reponse.headers);
  } catch {
    return { ok: false, code: "INDISPONIBLE", message: "Le contenu de la page n'a pas pu être analysé." };
  }
  return {
    ok: true,
    brute: {
      lecture: {
        ...base,
        html: true,
        title: couper(page.title, TITLE_MAX),
        metaDescription: couper(page.metaDescription, META_MAX),
        canonical: couper(page.canonical, URL_SORTIE_MAX),
        metaRobots: couper(page.metaRobots, DIRECTIVE_SORTIE_MAX),
        xRobotsTag: couper(page.xRobotsTag, DIRECTIVE_SORTIE_MAX),
        noindex: page.noindex,
        h1: page.h1,
        h2: page.h2.slice(0, TITRES_SORTIE_MAX),
        h2Total: page.h2.length,
        h3: page.h3.slice(0, TITRES_SORTIE_MAX),
        h3Total: page.h3.length,
        nombreMots: page.nombreMots,
        intro: page.texte.slice(0, INTRO_MAX),
        liensInternes: page.liensInternes.slice(0, LIENS_SORTIE_MAX),
        liensInternesTotal: page.liensInternesTotal,
      },
      page,
    },
  };
}

/** Adresse sous laquelle surveillance et instantanés sont rangés : l'adresse canonique de surveillance, sinon l'adresse normalisée. */
function cleSuivi(domaine: string, url: string, deps: DepsLecture): { urlSurveillance: string | null; cle: string } {
  const urlSurveillance = deps.urlSurveillance(domaine, url);
  return { urlSurveillance, cle: urlSurveillance ?? url };
}

function dateDe(valeur: Date | string | { date: Date | string } | null): Date | null {
  if (valeur === null || valeur === undefined) return null;
  const brut = typeof valeur === "object" && !(valeur instanceof Date) ? valeur.date : valeur;
  const d = brut instanceof Date ? brut : new Date(brut);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function lireSurveillancePage(site: SiteLecture, urlDemandee: string, urlFinale: string, deps: DepsLecture): Promise<SurveillancePage> {
  const { urlSurveillance, cle } = cleSuivi(site.domain, urlDemandee, deps);
  let dernierContenu: Date | null = null;
  try {
    dernierContenu = dateDe(await deps.dernierChangementInstantane(site.id, cle));
  } catch {
    dernierContenu = null;
  }
  if (urlSurveillance === null) {
    return { surveillee: false, derniereVerification: null, dernierSignalChangement: null, dernierChangementDeContenu: enIso(dernierContenu), statutDerniereVerification: null, explication: "Page non surveillable (paramètres ou protocole) : seules les pages https sans paramètres du site sont surveillées." };
  }
  let ligne: LigneSurveillance | null = null;
  try {
    ligne = await deps.lireSurveillance(site.id, urlSurveillance);
    if (!ligne && urlFinale !== urlDemandee) {
      const finale = deps.urlSurveillance(site.domain, urlFinale);
      if (finale && finale !== urlSurveillance) ligne = await deps.lireSurveillance(site.id, finale);
    }
  } catch {
    ligne = null;
  }
  if (!ligne) {
    return { surveillee: false, derniereVerification: null, dernierSignalChangement: null, dernierChangementDeContenu: enIso(dernierContenu), statutDerniereVerification: null, explication: "Cette page n'est pas surveillée : aucun signal de mise en ligne n'est disponible pour elle." };
  }
  return {
    surveillee: true,
    derniereVerification: enIso(ligne.lastCheckedAt),
    dernierSignalChangement: enIso(ligne.lastChangedAt),
    dernierChangementDeContenu: enIso(dernierContenu),
    statutDerniereVerification: ligne.lastStatus,
    explication: "dernierSignalChangement indique qu'une modification a été détectée (signal de mise en ligne) ; dernierChangementDeContenu date le dernier changement de texte enregistré.",
  };
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** Date ISO valide d'un texte (jour seul ou date-heure), sinon null. */
export function lireDateIso(texte: string): Date | null {
  const t = texte.trim();
  if (!ISO_RE.test(t)) return null;
  const d = new Date(t.length === 10 ? `${t}T23:59:59.999Z` : t);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function disponibles(site: SiteLecture, cle: string, deps: DepsLecture): Promise<{ liste: InstantaneResume[]; note: string | null }> {
  try {
    return { liste: (await deps.listerInstantanes(site.id, cle, INSTANTANES_LISTE_MAX)).slice(0, INSTANTANES_LISTE_MAX), note: null };
  } catch {
    return { liste: [], note: "Historique des instantanés indisponible pour le moment." };
  }
}

/**
 * Lit une page du site. `instantaneDu` null : lecture EN DIRECT (réseau) ; une date ISO : AUCUNE requête réseau, texte de
 * l'instantané le plus récent à cette date ou avant.
 */
export async function lirePageEnLigne(p: { site: SiteLecture; url: string; instantaneDu: string | null; deps: DepsLecture }): Promise<ResultatLecture> {
  const { site, deps } = p;
  const norm = normaliserUrlPage(site.domain, p.url);
  if (!norm.ok) return { ok: false, code: "ENTREES_INVALIDES", message: norm.message };

  if (p.instantaneDu !== null) {
    const date = lireDateIso(p.instantaneDu);
    if (!date) return { ok: false, code: "ENTREES_INVALIDES", message: "Date d'instantané invalide : utilisez une date ISO (2026-12-01 ou 2026-12-01T10:00:00Z)." };
    const { cle } = cleSuivi(site.domain, norm.url, deps);
    let instantane: Instantane | null = null;
    let noteErreur: string | null = null;
    try {
      instantane = await deps.lireInstantane(site.id, cle, { le: date });
    } catch {
      noteErreur = "Lecture des instantanés indisponible pour le moment.";
    }
    const liste = await disponibles(site, cle, deps);
    const texte = instantane?.texte ?? "";
    return {
      ok: true,
      donnees: {
        mode: "INSTANTANE",
        urlDemandee: coupeUrl(norm.url),
        demandeLe: date.toISOString(),
        instantane: instantane
          ? {
              date: instantane.date,
              raison: instantane.raison,
              title: couper(instantane.title, TITLE_MAX),
              h1: couper(instantane.h1, 200),
              nombreMots: instantane.nombreMots,
              intro: texte.slice(0, INTRO_MAX),
              texte: texte.slice(0, TEXTE_INSTANTANE_MAX),
              tronque: texte.length > TEXTE_INSTANTANE_MAX,
            }
          : null,
        aucunInstantane: instantane === null,
        disponibles: liste.liste,
        note: noteErreur ?? liste.note ?? (instantane === null ? "Aucun instantané à cette date : voir les dates disponibles ci-dessous." : null),
      },
    };
  }

  const lue = await lireBrute(norm.url, deps);
  if (!lue.ok) return lue;
  const { lecture } = lue.brute;
  const [surveillance, historique] = await Promise.all([
    lireSurveillancePage(site, norm.url, lecture.urlFinale, deps),
    disponibles(site, cleSuivi(site.domain, norm.url, deps).cle, deps),
  ]);
  return { ok: true, donnees: { ...lecture, surveillance, instantanes: { disponibles: historique.liste, note: historique.note } } };
}

// ── Comparaison de deux pages ─────────────────────────────────

const resumeDe = (l: LectureBrute["lecture"]): ResumePageComparee => ({
  urlDemandee: l.urlDemandee,
  urlFinale: l.urlFinale,
  codeHttp: l.codeHttp,
  title: l.title,
  h1: l.h1,
  nombreMots: l.nombreMots,
});

/** Lit deux pages en direct (l'une après l'autre) et les compare. Ne compare pas si l'une est en erreur (>= 400) ou n'est pas du HTML. */
export async function comparerPages(p: { site: SiteLecture; urlA: string; urlB: string; deps: DepsLecture }): Promise<ResultatComparer> {
  const { site, deps } = p;
  const a = normaliserUrlPage(site.domain, p.urlA);
  if (!a.ok) return { ok: false, code: "ENTREES_INVALIDES", message: `Page A : ${a.message}` };
  const b = normaliserUrlPage(site.domain, p.urlB);
  if (!b.ok) return { ok: false, code: "ENTREES_INVALIDES", message: `Page B : ${b.message}` };
  if (a.url === b.url) return { ok: false, code: "ENTREES_INVALIDES", message: "Les deux adresses désignent la même page : indiquez deux pages différentes." };

  const lueA = await lireBrute(a.url, deps);
  if (!lueA.ok) return { ok: false, code: lueA.code, message: `Page A : ${lueA.message}` };
  const lueB = await lireBrute(b.url, deps);
  if (!lueB.ok) return { ok: false, code: lueB.code, message: `Page B : ${lueB.message}` };
  const { lecture: la, page: pa } = lueA.brute;
  const { lecture: lb, page: pb } = lueB.brute;
  const pageA = resumeDe(la);
  const pageB = resumeDe(lb);

  const motif = (nom: string, l: LectureBrute["lecture"], page: PageExtraite | null): string | null =>
    l.codeHttp >= 400 ? `La page ${nom} répond avec le code HTTP ${l.codeHttp} : comparaison impossible.` : l.redirectionHorsDomaine ? `La page ${nom} redirige hors du site : comparaison impossible.` : !page ? `La page ${nom} n'est pas une page HTML lisible : comparaison impossible.` : null;
  const raison = motif("A", la, pa) ?? motif("B", lb, pb);
  if (raison || !pa || !pb) return { ok: true, donnees: { pageA, pageB, comparee: false, raisonNonComparee: raison ?? "Comparaison impossible.", comparaison: null } };
  if (la.urlFinale === lb.urlFinale) {
    return { ok: false, code: "ENTREES_INVALIDES", message: "Les deux adresses mènent à la même page finale (redirection) : indiquez deux pages différentes." };
  }

  const textes = comparerTextes(pa.texte, pb.texte);
  const titresIdentiques = pa.title !== null && pb.title !== null && normaliserTitre(pa.title) !== "" && normaliserTitre(pa.title) === normaliserTitre(pb.title);
  const h1Communs = communsNormalises(pa.h1, pb.h1);
  const h2Communs = communsNormalises(pa.h2, pb.h2).slice(0, TITRES_SORTIE_MAX);
  const indication = indicationCannibalisation({
    titresCommuns: titresIdentiques,
    h1Communs: h1Communs.length,
    jaccardShingles: textes.jaccardShingles,
    jaccardMots: textes.jaccardMots,
    motsA: textes.motsA,
    motsB: textes.motsB,
  });
  return {
    ok: true,
    donnees: { pageA, pageB, comparee: true, raisonNonComparee: null, comparaison: { ...textes, titresIdentiques, h1Communs, h2Communs, indication, avertissement: AVERTISSEMENT_CANNIBALISATION } },
  };
}
