/**
 * Règle PURE de l'alerte « Cannibalisation possible » : aucun accès à la base.
 *
 * Limité aux mots-clés suivis ayant une PAGE CIBLE renseignée (`targetPage` non vide ; jamais de devinette) et aux relevés
 * valides (`status === "OK"`, hors `ERREUR` / `SUSPECT`). Détecte 3 situations réelles sans faux bruit (toutes confirmées
 * sur au moins 2 relevés consécutifs) :
 *  1. Co-classement intra-SERP (`intra_serp_co_ranking`) : `ownUrls` contient >= 2 URLs propres distinctes du domaine dans
 *     la même SERP et la 1re URL n'est pas la page cible (ex. page générique devant la page cible), sur >= 2 relevés `OK` consécutifs ;
 *  2. Changement de page classée (`page_changed`) : `RankedPageChange` ou `previousUrl != url` vers une URL non cible, avec
 *     dégradation stricte `> places` sur les deux relevés qui suivent et au dernier relevé ;
 *  3. Mauvaise page cible persistante (`wrong_target_persistent`) : le mot-clé est classé avec une URL `!= targetPage` sur
 *     au moins 2 relevés `OK` consécutifs, même s'il n'a jamais été classé sur la cible auparavant.
 *
 * Dans les trois cas, le DERNIER relevé doit classer une page autre que la cible (un site qui n'est plus classé relève de l'alerte de
 * chute, pas de la cannibalisation) et la position de départ doit être 30 ou mieux (`DEPART_MAX`) : plus loin, Google hésite entre des
 * pages qui ne comptent pas encore.
 *
 * Une seule alerte par mot-clé, appareils réunis, toujours « à surveiller » : c'est une hypothèse à vérifier, jamais une urgence.
 *
 * Résolution (`cannibalisationHoldOf`) : 2 relevés `OK` consécutifs revenus proprement sur la page cible (sans co-classement
 * intra-SERP défavorable), ou site qui n'est plus classé, ou départ trop lointain.
 */
import { normaliserUrlPourComparaison } from "@/lib/seo/ranked-page-change";
import type { OwnUrlEntry, RankCheckStatus } from "@/lib/seo/rank-types";
import { at100, cannibalisationKeywordOf, HYSTERESIS_RECOVERY_READINGS, inTop, pendingKey, type Hold } from "./rank-rules";
import type { AlertCandidate, OpenAlertRef } from "./eval-types";
import { weekLabel } from "./week-label";
import { CANNIBALISATION_REASONS, cannibalisationKey, type AlertDetail, type AlertRuleDevice } from "./types";

export interface ReleveCannibalisation {
  /** Lundi (AAAA-MM-JJ) de la semaine du relevé. */
  weekStart: string;
  position: number | null;
  url: string | null;
  /** URLs propres du domaine classées dans la même SERP (`[[rang, url], …]`, issu de `SeoRankCheck.ownUrls`). */
  ownUrls?: readonly OwnUrlEntry[];
  /** Statut de collecte (« OK » | « SUSPECT »). Absent = « OK ». */
  status?: RankCheckStatus;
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
  /** Places perdues au-delà desquelles (strictement) un changement de page est jugé dégradé. */
  places: number;
}

/** Appareils nommés dans le texte : celui de la série, ou les deux quand ils montrent la même situation. */
type Appareils = AlertRuleDevice | "tous";

/** Position de départ la plus basse pour parler de cannibalisation. */
const DEPART_MAX = 30;
const TITRE_MAX = 140;
const NOTE_MAX = 500;
const HYPOTHESE = "Hypothèse à vérifier : une autre page du site semble prendre la place de la page cible ; ce n'est pas une preuve de cause.";

/** Appareil ajouté au titre ; rien quand les deux sont concernés (la place va au mot-clé). */
const titreAppareil = (d: Appareils): string => (d === "tous" ? "" : ` (${d === "mobile" ? "mobile" : "ordinateur"})`);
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
  if (url.trim().startsWith("/")) return cheminDe(url) === cheminDe(c);
  const avecProtocole = (t: string) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
  return normaliserUrlPourComparaison(avecProtocole(url.trim())) === normaliserUrlPourComparaison(avecProtocole(c));
}

function memePage(a: string | null, b: string | null): boolean {
  if (!a || !a.trim() || !b || !b.trim()) return false;
  if (a.trim().startsWith("/") || b.trim().startsWith("/")) return cheminDe(a) === cheminDe(b);
  return normaliserUrlPourComparaison(a) === normaliserUrlPourComparaison(b);
}

/** Raccourcit un texte à `max` caractères (points de suspension compris). */
function couper(texte: string, max: number): string {
  return texte.length <= max ? texte : `${texte.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

const parSemaine = (a: { weekStart: string }, b: { weekStart: string }): number => (a.weekStart < b.weekStart ? -1 : a.weekStart > b.weekStart ? 1 : 0);
const isOk = (r: Pick<ReleveCannibalisation, "status">): boolean => (r.status ?? "OK") === "OK";

/** URLs propres distinctes d'un relevé (dédoublonnées par chemin normalisé, meilleur rang gardé, triées par rang croissant). */
export function uniqueOwnUrlsOf(r: Pick<ReleveCannibalisation, "ownUrls">): OwnUrlEntry[] {
  const raw = r.ownUrls ?? [];
  if (raw.length === 0) return [];
  const byKey = new Map<string, OwnUrlEntry>();
  for (const [rank, url] of raw) {
    const trimmed = url?.trim();
    if (!trimmed || !Number.isFinite(rank)) continue;
    const key = cheminDe(trimmed).toLowerCase();
    const prev = byKey.get(key);
    if (!prev || rank < prev[0]) byKey.set(key, [rank, trimmed]);
  }
  return [...byKey.values()].sort((a, b) => a[0] - b[0]);
}

/** Vrai si le relevé `OK` présente un co-classement intra-SERP défavorable (>= 2 URLs propres, la 1re n'est pas la cible). */
function isIntraSerpCannibalized(r: ReleveCannibalisation, cible: string): boolean {
  if (!isOk(r)) return false;
  const own = uniqueOwnUrlsOf(r);
  if (own.length < 2) return false;
  return !estLaCible(own[0]![1], cible);
}

/** Vrai si un relevé est revenu proprement sur la page cible (statut OK, classé sur cible, sans co-classement défavorable). */
function isCleanOnTarget(r: ReleveCannibalisation, cible: string): boolean {
  return isOk(r) && r.position !== null && estLaCible(r.url, cible) && !isIntraSerpCannibalized(r, cible);
}

function dedupReadings(releves: readonly ReleveCannibalisation[]): ReleveCannibalisation[] {
  const byWeek = new Map<string, ReleveCannibalisation>();
  for (const r of [...releves].sort(parSemaine)) byWeek.set(r.weekStart, r);
  return [...byWeek.values()].sort(parSemaine);
}

/** Longueurs essayées pour les chemins d'un titre : ils sont raccourcis avant le mot-clé, qui dit de quoi on parle. */
const CHEMINS_TITRE = [45, 34, 26, 18];

function buildTitle(make: (query: string, chemin: (c: string) => string) => string, query: string): string {
  const avec = (max: number) => (q: string) => make(q, (c) => couper(c, max));
  for (const max of CHEMINS_TITRE) if (avec(max)(query).length <= TITRE_MAX) return avec(max)(query);
  const court = avec(CHEMINS_TITRE.at(-1)!);
  return couper(court(couper(query, Math.max(10, query.length - (court(query).length - TITRE_MAX)))), TITRE_MAX);
}

function buildNote(prefix: string): string {
  return `${couper(prefix, NOTE_MAX - HYPOTHESE.length)}${HYPOTHESE}`;
}

/** Fusionne `RankedPageChange` et les changements `previousUrl != url` observés dans les relevés `OK` classés. */
function mergedChanges(serie: SerieCannibalisation, okReadings: readonly ReleveCannibalisation[]): ChangementCannibalisation[] {
  const byDate = new Map<string, ChangementCannibalisation>();
  for (const c of serie.changements) byDate.set(c.date, c);
  const rankedOk = okReadings.filter((r) => r.url && r.url.trim());
  for (let i = 1; i < rankedOk.length; i++) {
    const prev = rankedOk[i - 1]!;
    const curr = rankedOk[i]!;
    if (byDate.has(curr.weekStart)) continue;
    if (memePage(prev.url, curr.url)) continue;
    byDate.set(curr.weekStart, {
      date: curr.weekStart,
      pageAvant: prev.url!.trim(),
      pageApres: curr.url!.trim(),
      positionAvant: prev.position,
      positionApres: curr.position,
    });
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Situation 3 : co-classement intra-SERP (`ownUrls` >= 2 URLs propres et 1re URL != cible) sur >= 2 relevés OK consécutifs. */
function detectIntraSerp(
  serie: SerieCannibalisation,
  cible: string,
  okReadings: readonly ReleveCannibalisation[],
  ctx: ContexteCannibalisation,
  appareils: Appareils,
): AlertCandidate | null {
  const run: ReleveCannibalisation[] = [];
  for (let i = okReadings.length - 1; i >= 0; i--) {
    const r = okReadings[i]!;
    if (!isIntraSerpCannibalized(r, cible)) break;
    run.unshift(r);
  }
  while (run.length && uniqueOwnUrlsOf(run[0]!)[0]![0] > DEPART_MAX) run.shift();
  if (run.length < 2) return null;

  const first = run[0]!;
  const latest = run[run.length - 1]!;
  const prev = run[run.length - 2]!;
  const own = uniqueOwnUrlsOf(latest);
  const [firstRank, firstUrl] = own[0]!;
  const targetEntry = own.find(([, u]) => estLaCible(u, cible));
  const [secondRank, secondUrl] = targetEntry ?? own[1]!;
  const prevUrl = prev.url?.trim() || uniqueOwnUrlsOf(prev)[0]?.[1] || null;
  const appareil = titreAppareil(appareils);
  const cheminCible = cheminDe(cible);
  const chemin1 = cheminDe(firstUrl);
  const chemin2 = cheminDe(secondUrl);

  const title = buildTitle(
    (q, chemin) => `Cannibalisation intra-SERP sur « ${q} »${appareil} : ${chemin(chemin1)} (#${firstRank}) devant ${chemin(chemin2)} (#${secondRank})`,
    serie.query,
  );
  const debut = `Co-classement intra-SERP sur ${run.length} relevés consécutifs (depuis la semaine du ${weekLabel(first.weekStart)}) : ${couper(chemin1, 70)} (rang ${firstRank}) devance ${couper(chemin2, 70)} (rang ${secondRank}). Page cible : ${couper(cheminCible, 70)}. `;
  const detail: AlertDetail = {
    beforeWeek: first.weekStart,
    weekStart: latest.weekStart,
    unit: "place",
    ...(appareils === "tous" ? {} : { device: appareils }),
    keyword: serie.query.slice(0, 300),
    page: firstUrl.slice(0, 2000),
    targetPage: cible.slice(0, 2000),
    url: firstUrl.slice(0, 2000),
    previousUrl: prevUrl ? prevUrl.slice(0, 2000) : null,
    reason: "intra_serp_co_ranking",
    items: own.slice(0, 5).map(([rank, u]) => ({ label: u.slice(0, 300), after: rank })),
    note: buildNote(debut),
  };
  return {
    dedupKey: cannibalisationKey({ siteId: ctx.siteId, keywordId: serie.keywordId, changeDate: first.weekStart }),
    kind: "cannibalisation",
    subject: serie.query,
    title,
    detail,
    severity: "warning",
  };
}

/** Situation 2 : changement de page classée (`RankedPageChange` ou `previousUrl != url`) vers une URL non cible, toujours classée. */
function detectPageChanged(
  serie: SerieCannibalisation,
  cible: string,
  allReadings: readonly ReleveCannibalisation[],
  okReadings: readonly ReleveCannibalisation[],
  ctx: ContexteCannibalisation,
  appareils: Appareils,
): AlertCandidate | null {
  const changes = mergedChanges(serie, okReadings);
  if (changes.length === 0) return null;

  // On privilégie le dernier départ depuis la page cible ; sinon le dernier changement vers une page non cible.
  const departuresFromTarget = changes.filter((c) => estLaCible(c.pageAvant, cible) && !estLaCible(c.pageApres, cible));
  const nonTargetChanges = changes.filter((c) => !estLaCible(c.pageApres, cible));
  const c = departuresFromTarget[departuresFromTarget.length - 1] ?? nonTargetChanges[nonTargetChanges.length - 1];
  if (!c) return null;

  const base = c.positionAvant;
  if (base === null || base > DEPART_MAX) return null;

  // Relevés OK à partir de c.date (P0 = relevé OK de c.date s'il existe, sinon fait du changement).
  const readingAtChange = allReadings.find((r) => r.weekStart === c.date);
  if (readingAtChange && !isOk(readingAtChange)) return null;
  const p0: ReleveCannibalisation = readingAtChange
    ? { ...readingAtChange, url: readingAtChange.url || c.pageApres, position: readingAtChange.position ?? c.positionApres }
    : { weekStart: c.date, position: c.positionApres, url: c.pageApres, status: "OK" };
  const after = okReadings.filter((r) => r.weekStart > c.date);
  const suivants = [p0, ...after];
  if (suivants.length < 2) return null;

  // Retour effectif sur la page cible : plus de changement actif (la résolution avec hystérésis gère les alertes déjà ouvertes).
  for (const r of suivants) {
    if (r.url && estLaCible(r.url, cible)) return null;
  }

  // Une URL vide alors que la position est classée ne dit rien de la page : on ne conclut pas.
  for (const r of suivants) {
    if (r.position !== null && (!r.url || !r.url.trim())) return null;
  }

  const degrade = (r: ReleveCannibalisation): boolean => at100(r.position) - base > ctx.places;
  const courant = suivants[suivants.length - 1]!;
  if (courant.position === null || !courant.url || !degrade(suivants[0]!) || !degrade(suivants[1]!) || !degrade(courant)) return null;
  const urlClassee = courant.url.trim();

  const priorReading = [...okReadings].reverse().find((r) => r.weekStart < c.date);
  const cheminCible = cheminDe(cible);
  const cheminClasse = cheminDe(urlClassee);
  const appareil = titreAppareil(appareils);

  const title = buildTitle(
    (q, chemin) => `Cannibalisation possible sur « ${q} »${appareil} : la page classée n'est plus ${chemin(cheminCible)}, position ${placeText(base)} vers ${placeText(courant.position)}`,
    serie.query,
  );
  const positions = suivants
    .slice(-6)
    .map((r) => placeText(r.position))
    .join(", ");
  const debut = `Page cible : ${couper(cheminCible, 80)}. Page classée : ${couper(cheminClasse, 80)}, depuis la semaine du ${weekLabel(c.date)}. Position avant le changement : ${placeText(base)} ; relevés suivants : ${positions}. `;

  const detail: AlertDetail = {
    before: base,
    after: courant.position,
    ...(priorReading ? { beforeWeek: priorReading.weekStart } : {}),
    weekStart: courant.weekStart,
    unit: "place",
    ...(appareils === "tous" ? {} : { device: appareils }),
    keyword: serie.query.slice(0, 300),
    page: urlClassee.slice(0, 2000),
    targetPage: cible.slice(0, 2000),
    url: urlClassee.slice(0, 2000),
    previousUrl: c.pageAvant.slice(0, 2000),
    reason: "page_changed",
    note: buildNote(debut),
  };
  return {
    dedupKey: cannibalisationKey({ siteId: ctx.siteId, keywordId: serie.keywordId, changeDate: c.date }),
    kind: "cannibalisation",
    subject: serie.query,
    title,
    detail,
    severity: "warning",
  };
}

/**
 * Situation 1 : mauvaise page cible persistante — mot-clé classé avec une URL `!= targetPage` sur >= 2 relevés `OK`
 * consécutifs, même s'il n'a jamais été classé sur `targetPage` auparavant. Elle commence au premier relevé à la 30e place ou mieux.
 */
function detectWrongTargetPersistent(
  serie: SerieCannibalisation,
  cible: string,
  okReadings: readonly ReleveCannibalisation[],
  ctx: ContexteCannibalisation,
  appareils: Appareils,
): AlertCandidate | null {
  const run: ReleveCannibalisation[] = [];
  for (let i = okReadings.length - 1; i >= 0; i--) {
    const r = okReadings[i]!;
    if (r.position === null || !r.url || !r.url.trim() || estLaCible(r.url, cible)) break;
    run.unshift(r);
  }
  while (run.length && !inTop(run[0]!.position, DEPART_MAX)) run.shift();
  if (run.length < 2) return null;

  const first = run[0]!;
  const latest = run[run.length - 1]!;
  const prev = run[run.length - 2]!;
  const cheminCible = cheminDe(cible);
  const cheminClasse = cheminDe(latest.url!);
  const appareil = titreAppareil(appareils);

  const title = buildTitle(
    (q, chemin) => `Mauvaise page classée sur « ${q} »${appareil} : ${chemin(cheminClasse)} au lieu de ${chemin(cheminCible)}`,
    serie.query,
  );
  const debut = `Page cible : ${couper(cheminCible, 80)}. Page classée : ${couper(cheminClasse, 80)} sur ${run.length} relevés consécutifs (depuis la semaine du ${weekLabel(first.weekStart)}, position ${placeText(latest.position)}). `;
  const detail: AlertDetail = {
    before: first.position,
    after: latest.position,
    beforeWeek: first.weekStart,
    weekStart: latest.weekStart,
    unit: "place",
    ...(appareils === "tous" ? {} : { device: appareils }),
    keyword: serie.query.slice(0, 300),
    page: latest.url!.slice(0, 2000),
    targetPage: cible.slice(0, 2000),
    url: latest.url!.slice(0, 2000),
    previousUrl: prev.url!.slice(0, 2000),
    reason: "wrong_target_persistent",
    note: buildNote(debut),
  };
  return {
    dedupKey: cannibalisationKey({ siteId: ctx.siteId, keywordId: serie.keywordId, changeDate: first.weekStart }),
    kind: "cannibalisation",
    subject: serie.query,
    title,
    detail,
    severity: "warning",
  };
}

/** Candidat d'alerte pour UNE série, ou null. `appareils` : ce que le texte nomme (la série reste celle d'un seul appareil). */
export function evaluerSerieCannibalisation(serie: SerieCannibalisation, ctx: ContexteCannibalisation, appareils: Appareils = serie.device): AlertCandidate | null {
  const cible = serie.targetPage?.trim() ?? "";
  if (!cible) return null;

  const allReadings = dedupReadings(serie.releves);
  const okReadings = allReadings.filter(isOk);

  // Ordre de priorité : 1) co-classement intra-SERP (ownUrls), 2) changement de page dégradant, 3) mauvaise cible persistante.
  return (
    detectIntraSerp(serie, cible, okReadings, ctx, appareils) ??
    detectPageChanged(serie, cible, allReadings, okReadings, ctx, appareils) ??
    detectWrongTargetPersistent(serie, cible, okReadings, ctx, appareils)
  );
}

/** Les `HYSTERESIS_RECOVERY_READINGS` derniers relevés depuis `since` sont-ils tous proprement classés sur la page cible ? */
function estRevenueSurLaCible(s: SerieCannibalisation, since: string | null): boolean {
  const cible = s.targetPage?.trim() ?? "";
  const readings = dedupReadings(s.releves).filter((r) => !since || r.weekStart >= since);
  return readings.length >= HYSTERESIS_RECOVERY_READINGS && readings.slice(-HYSTERESIS_RECOVERY_READINGS).every((r) => isCleanOnTarget(r, cible));
}

/**
 * Une alerte `cannibalisation` déjà ouverte (non recréée comme candidat ce passage) doit-elle rester ouverte ?
 * - mot-clé en attente de son relevé de la semaine : gardée ouverte ;
 * - mot-clé plus suivi ou page cible retirée : résolue ;
 * - retour sur la page cible : exige `HYSTERESIS_RECOVERY_READINGS` (2) relevés `OK` consécutifs proprement classés sur la
 *   cible (sans co-classement intra-SERP défavorable) depuis la date de l'alerte, avant d'auto-résoudre. Chaque appareil où une
 *   autre page est passée devant la cible depuis cette date doit y être revenu ; l'autre appareil ne bloque rien ;
 * - un appareil où le site n'est plus classé au dernier relevé, ou qui n'a jamais été à la 30e place ou mieux, ne la garde pas ouverte.
 *   Elle se rouvre sans message si une autre page que la cible est de nouveau classée.
 */
export function cannibalisationHoldOf(open: OpenAlertRef, series: readonly SerieCannibalisation[], pending?: ReadonlySet<string>): Hold {
  const keywordId = open.kind === "cannibalisation" ? cannibalisationKeywordOf(open.dedupKey) : null;
  if (!keywordId) return { holds: false };
  const appareil = open.dedupKey.split(":")[4];
  const visee = (d: AlertRuleDevice): boolean => appareil === "tous" || appareil === d;
  if ((["desktop", "mobile"] as const).some((d) => visee(d) && pending?.has(pendingKey(keywordId, d)))) return { holds: true };
  const siennes = series.filter((x) => x.keywordId === keywordId && visee(x.device) && x.targetPage?.trim());
  if (siennes.length === 0) return { holds: false, cause: "untracked" };
  const changeDate = open.dedupKey.split(":").at(-1);
  const since = changeDate && /^\d{4}-\d{2}-\d{2}$/.test(changeDate) ? changeDate : null;
  // Un appareil jamais classé ailleurs que sur la cible depuis l'alerte n'a rien à rétablir.
  const touchees = siennes.filter((s) => s.releves.some((r) => (!since || r.weekStart >= since) && estAilleurs(r, s.targetPage!.trim())));
  if (touchees.length === 0) return siennes.some((s) => estRevenueSurLaCible(s, since)) ? { holds: false, cause: "recovered" } : { holds: true };
  const restantes = touchees.filter((s) => !estRevenueSurLaCible(s, since));
  if (restantes.length === 0) return { holds: false, cause: "recovered" };
  const classees = restantes.filter((s) => dedupReadings(s.releves).filter(isOk).at(-1)?.position !== null);
  if (classees.length === 0) return { holds: false, cause: "not_ranked" };
  return classees.some((s) => estPartieDAssezHaut(s, since)) ? { holds: true } : { holds: false, cause: "too_low" };
}

/** Une autre page que la cible a-t-elle été classée à la 30e place ou mieux, ou l'a-t-elle remplacée depuis ce rang, depuis `since` ? */
function estPartieDAssezHaut(s: SerieCannibalisation, since: string | null): boolean {
  const cible = s.targetPage!.trim();
  const lus = dedupReadings(s.releves).filter(isOk);
  return lus.some((r, i) => (!since || r.weekStart >= since) && estAilleurs(r, cible) && (inTop(r.position, DEPART_MAX) || inTop(lus[i - 1]?.position ?? null, DEPART_MAX)));
}

/** Relevé classé sur une autre page que la cible, ou avec une autre page devant elle. */
const estAilleurs = (r: ReleveCannibalisation, cible: string): boolean =>
  (r.position !== null && !!r.url?.trim() && !estLaCible(r.url, cible)) || isIntraSerpCannibalized(r, cible);

/**
 * Le mot-clé est-il revenu proprement sur sa page cible depuis `since` (deux relevés de suite, sur un appareil au moins) ? Après une
 * alerte résolue à la main, seule une situation apparue APRÈS un tel retour donne une nouvelle alerte.
 */
export function revenuSurLaCibleDepuis(keywordId: string, series: readonly SerieCannibalisation[], since: string): boolean {
  return series.some((s) => {
    const cible = s.targetPage?.trim() ?? "";
    if (s.keywordId !== keywordId || !cible) return false;
    let suite = 0;
    for (const r of dedupReadings(s.releves)) {
      if (r.weekStart < since) continue;
      suite = isCleanOnTarget(r, cible) ? suite + 1 : 0;
      if (suite >= HYSTERESIS_RECOVERY_READINGS) return true;
    }
    return false;
  });
}

const rangDuMotif = (c: AlertCandidate): number => CANNIBALISATION_REASONS.length - CANNIBALISATION_REASONS.indexOf(c.detail.reason ?? "wrong_target_persistent");

/**
 * Candidats, UN par mot-clé (tri stable). Quand les deux appareils montrent la situation, le plus parlant donne le détail (co-classement,
 * puis changement de page, puis mauvaise page), le texte nomme les deux et la date est la plus ancienne des deux.
 */
export function evaluateCannibalisation(series: readonly SerieCannibalisation[], ctx: ContexteCannibalisation): AlertCandidate[] {
  const parMotCle = new Map<string, Array<{ serie: SerieCannibalisation; candidat: AlertCandidate }>>();
  for (const serie of [...series].sort((a, b) => (a.query < b.query ? -1 : a.query > b.query ? 1 : a.device < b.device ? -1 : a.device > b.device ? 1 : 0))) {
    const candidat = evaluerSerieCannibalisation(serie, ctx);
    if (candidat) parMotCle.set(serie.keywordId, [...(parMotCle.get(serie.keywordId) ?? []), { serie, candidat }]);
  }
  return [...parMotCle.values()].map((liste) => {
    const premier = [...liste].sort((a, b) => rangDuMotif(a.candidat) - rangDuMotif(b.candidat))[0]!;
    if (liste.length === 1) return premier.candidat;
    const changeDate = liste.map((x) => x.candidat.dedupKey.split(":").at(-1)!).sort()[0]!;
    return {
      ...evaluerSerieCannibalisation(premier.serie, ctx, "tous")!,
      dedupKey: cannibalisationKey({ siteId: ctx.siteId, keywordId: premier.serie.keywordId, changeDate }),
    };
  });
}
