/**
 * Règle PURE de l'alerte « Cannibalisation possible » : aucun accès à la base. Pour un mot-clé suivi qui a une PAGE CIBLE, une
 * alerte apparaît quand la page classée par Google n'est plus cette page ET que la position se dégrade de PLUS de N places
 * (strictement) sur deux relevés hebdomadaires consécutifs après le changement de page.
 *
 * C'est une HYPOTHÈSE : une autre page du site semble prendre la place de la page cible, ce n'est jamais présenté comme une
 * preuve de cause. Cohérent avec « baisse confirmée par un second relevé » (rank-rules.ts) : le premier relevé après le
 * changement ne suffit pas.
 *
 * Règle exacte, par série (mot-clé, appareil, lieu) :
 *  1. page cible vide ou absente : aucune alerte, jamais de devinette ;
 *  2. `c` = le changement de page LE PLUS RÉCENT où la page d'avant est la cible et celle d'après ne l'est pas ;
 *  3. B = position d'avant ce changement (non nulle : une page absente du top 100 n'a rien à perdre) ;
 *  4. P0 = relevé de la semaine du changement, P1 = relevé suivant de la série ; il faut les deux ;
 *  5. toutes les URL des relevés depuis le changement doivent être connues ET différentes de la cible (retour à la cible, URL
 *     absente : pas d'alerte) ;
 *  6. at100(position) - B > N pour P0, pour P1 ET pour le relevé le plus récent (sinon la situation est rétablie).
 */
import { normaliserUrlPourComparaison } from "@/lib/seo/ranked-page-change";
import { at100 } from "./rank-rules";
import type { AlertCandidate } from "./eval-types";
import { cannibalisationKey, type AlertDetail, type AlertRuleDevice } from "./types";

export interface ReleveCannibalisation {
  /** Lundi (AAAA-MM-JJ) de la semaine du relevé. */
  weekStart: string;
  position: number | null;
  url: string | null;
}

export interface ChangementCannibalisation {
  /** Lundi de la 1re semaine où la nouvelle page est classée. */
  date: string;
  pageAvant: string;
  pageApres: string;
  positionAvant: number | null;
  positionApres: number | null;
}

/** Une série de relevés : un mot-clé suivi, un appareil, un lieu. */
export interface SerieCannibalisation {
  keywordId: string;
  query: string;
  device: AlertRuleDevice;
  /** `SeoKeyword.page` : vide ou null = pas de page cible. */
  targetPage: string | null;
  releves: readonly ReleveCannibalisation[];
  changements: readonly ChangementCannibalisation[];
}

export interface ContexteCannibalisation {
  siteId: string;
  /** Places perdues au-delà desquelles (strictement) la position est jugée dégradée. */
  places: number;
}

const TITRE_MAX = 140;
const NOTE_MAX = 500;
const HYPOTHESE = "Hypothèse à vérifier : une autre page du site semble prendre la place de la page cible ; ce n'est pas une preuve de cause.";

const deviceText = (d: AlertRuleDevice): string => (d === "mobile" ? "mobile" : "ordinateur");
const placeText = (p: number | null): string => (p === null ? "hors du top 100" : `${p}`);

/** Chemin d'une adresse (sans paramètres, sans fragment, sans slash final) ; « / » pour l'accueil. Texte brut si illisible. */
export function cheminDe(adresse: string): string {
  const texte = adresse.trim();
  let chemin = texte;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(texte)) {
    try {
      chemin = new URL(texte).pathname;
    } catch {
      chemin = texte;
    }
  }
  chemin = chemin.split("#")[0]!.split("?")[0]!;
  chemin = chemin.replace(/\/+$/, "");
  return chemin === "" ? "/" : chemin;
}

/** Vrai si la page classée `url` est la page cible. Une URL absente n'est jamais la cible (et n'est pas « connue » non plus). */
export function estLaCible(url: string | null, cible: string): boolean {
  if (!url || !url.trim()) return false;
  const c = cible.trim();
  if (c.startsWith("/")) return cheminDe(url) === cheminDe(c);
  const avecProtocole = (t: string) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
  return normaliserUrlPourComparaison(avecProtocole(url.trim())) === normaliserUrlPourComparaison(avecProtocole(c));
}

/** Raccourcit un texte à `max` caractères (points de suspension compris). */
function couper(texte: string, max: number): string {
  return texte.length <= max ? texte : `${texte.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

const parSemaine = (a: { weekStart: string }, b: { weekStart: string }): number => (a.weekStart < b.weekStart ? -1 : a.weekStart > b.weekStart ? 1 : 0);

/** Candidat d'alerte pour UNE série, ou null. */
export function evaluerSerieCannibalisation(serie: SerieCannibalisation, ctx: ContexteCannibalisation): AlertCandidate | null {
  const cible = serie.targetPage?.trim() ?? "";
  if (!cible) return null;

  // 2. Le changement le plus récent où la page sort de la cible.
  const sorties = serie.changements
    .filter((c) => estLaCible(c.pageAvant, cible) && !estLaCible(c.pageApres, cible))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const c = sorties[0];
  if (!c) return null;

  // 3. Position de référence : celle d'avant le changement.
  const base = c.positionAvant;
  if (base === null) return null;

  // 4. Relevés depuis le changement, une ligne par semaine. P0 = fait enregistré du changement (semaine c.date).
  const vus = new Set<string>();
  const apres = [...serie.releves]
    .sort(parSemaine)
    .filter((r) => r.weekStart > c.date && !vus.has(r.weekStart) && (vus.add(r.weekStart), true));
  const p0: ReleveCannibalisation = { weekStart: c.date, position: c.positionApres, url: c.pageApres };
  const suivants = [p0, ...apres];
  if (suivants.length < 2) return null;

  // 5. Aucune URL inconnue, aucun retour à la cible.
  for (const r of suivants) {
    if (!r.url || !r.url.trim() || estLaCible(r.url, cible)) return null;
  }

  // 6. Dégradation stricte sur P0, P1 et le relevé courant.
  const degrade = (r: ReleveCannibalisation): boolean => at100(r.position) - base > ctx.places;
  const courant = suivants[suivants.length - 1]!;
  if (!degrade(suivants[0]!) || !degrade(suivants[1]!) || !degrade(courant)) return null;

  const perte = at100(courant.position) - base;
  const critique = courant.position === null || perte >= 3 * ctx.places;
  const cheminCible = cheminDe(cible);
  const cheminClasse = cheminDe(courant.url!);
  const appareil = deviceText(serie.device);

  const titreAvec = (q: string): string =>
    `Cannibalisation possible sur « ${q} » (${appareil}) : la page classée n'est plus ${couper(cheminCible, 60)}, position ${placeText(base)} vers ${placeText(courant.position)}`;
  let titre = titreAvec(serie.query);
  if (titre.length > TITRE_MAX) {
    const exces = titre.length - TITRE_MAX;
    titre = couper(titreAvec(couper(serie.query, Math.max(10, serie.query.length - exces))), TITRE_MAX);
  }

  const positions = suivants
    .slice(-6)
    .map((r) => `${placeText(r.position)} (semaine du ${r.weekStart})`)
    .join(", ");
  const debut = `Page cible : ${couper(cheminCible, 80)}. Page classée : ${couper(cheminClasse, 80)}, depuis la semaine du ${c.date}. Position avant le changement : ${placeText(base)} ; relevés suivants : ${positions}. `;
  const note = `${couper(debut, NOTE_MAX - HYPOTHESE.length)}${HYPOTHESE}`;

  const detail: AlertDetail = {
    before: base,
    after: courant.position,
    unit: "place",
    device: serie.device,
    keyword: serie.query.slice(0, 300),
    page: courant.url!.slice(0, 2000),
    note,
  };
  return {
    dedupKey: cannibalisationKey({ siteId: ctx.siteId, keywordId: serie.keywordId, device: serie.device, changeDate: c.date }),
    kind: "cannibalisation",
    subject: serie.query,
    title: titre,
    detail,
    severity: critique ? "critical" : "warning",
  };
}

/** Candidats de toutes les séries (tri stable par mot-clé puis appareil). */
export function evaluateCannibalisation(series: readonly SerieCannibalisation[], ctx: ContexteCannibalisation): AlertCandidate[] {
  const out: AlertCandidate[] = [];
  for (const s of [...series].sort((a, b) => (a.query < b.query ? -1 : a.query > b.query ? 1 : a.device < b.device ? -1 : a.device > b.device ? 1 : 0))) {
    const c = evaluerSerieCannibalisation(s, ctx);
    if (c) out.push(c);
  }
  return out;
}
