/**
 * Règle PURE de l'alerte « Cannibalisation possible » : aucun accès à la base.
 *
 * Limité aux mots-clés suivis ayant une PAGE CIBLE renseignée (`targetPage` non vide ; jamais de devinette) et aux relevés
 * valides (`status === "OK"`, hors `ERREUR` / `SUSPECT`). Détecte 3 situations réelles sans faux bruit (toutes confirmées
 * sur au moins 2 relevés consécutifs) :
 *  1. Co-classement intra-SERP (`intra_serp_co_ranking`) : `ownUrls` contient >= 2 URLs propres distinctes du domaine dans
 *     la même SERP et la 1re URL n'est pas la page cible (ex. page générique devant la page cible), sur >= 2 relevés `OK` consécutifs ;
 *  2. Changement de page classée (`page_changed`) : `RankedPageChange` ou `previousUrl != url` vers une URL non cible, avec
 *     dégradation stricte `> places` (ou passage à `null` après le changement — un `null` ultérieur n'annule plus l'alerte !) ;
 *  3. Mauvaise page cible persistante (`wrong_target_persistent`) : le mot-clé est classé avec une URL `!= targetPage` sur
 *     au moins 2 relevés `OK` consécutifs, même s'il n'a jamais été classé sur la cible auparavant.
 *
 * Résolution avec hystérésis (`cannibalisationStillHolds`) : une alerte ouverte ne se résout automatiquement qu'après
 * 2 relevés `OK` consécutifs revenus proprement sur la page cible (sans co-classement intra-SERP défavorable).
 */
import { normaliserUrlPourComparaison } from "@/lib/seo/ranked-page-change";
import type { OwnUrlEntry, RankCheckStatus } from "@/lib/seo/rank-types";
import { at100, HYSTERESIS_RECOVERY_READINGS, parseOpenKey, pendingKey } from "./rank-rules";
import type { AlertCandidate, OpenAlertRef } from "./eval-types";
import { cannibalisationKey, type AlertDetail, type AlertRuleDevice } from "./types";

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

function buildTitle(make: (query: string) => string, query: string): string {
  const full = make(query);
  if (full.length <= TITRE_MAX) return full;
  const excess = full.length - TITRE_MAX;
  return couper(make(couper(query, Math.max(10, query.length - excess))), TITRE_MAX);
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
): AlertCandidate | null {
  const run: ReleveCannibalisation[] = [];
  for (let i = okReadings.length - 1; i >= 0; i--) {
    const r = okReadings[i]!;
    if (!isIntraSerpCannibalized(r, cible)) break;
    run.unshift(r);
  }
  if (run.length < 2) return null;

  const first = run[0]!;
  const latest = run[run.length - 1]!;
  const prev = run[run.length - 2]!;
  const own = uniqueOwnUrlsOf(latest);
  const [firstRank, firstUrl] = own[0]!;
  const targetEntry = own.find(([, u]) => estLaCible(u, cible));
  const [secondRank, secondUrl] = targetEntry ?? own[1]!;
  const prevUrl = prev.url?.trim() || uniqueOwnUrlsOf(prev)[0]?.[1] || null;
  const appareil = deviceText(serie.device);
  const cheminCible = cheminDe(cible);
  const chemin1 = cheminDe(firstUrl);
  const chemin2 = cheminDe(secondUrl);

  const title = buildTitle(
    (q) => `Cannibalisation intra-SERP sur « ${q} » (${appareil}) : ${couper(chemin1, 45)} (#${firstRank}) devant ${couper(chemin2, 45)} (#${secondRank})`,
    serie.query,
  );
  const debut = `Co-classement intra-SERP sur ${run.length} relevés consécutifs (depuis la semaine du ${first.weekStart}) : ${couper(chemin1, 70)} (rang ${firstRank}) devance ${couper(chemin2, 70)} (rang ${secondRank}). Page cible : ${couper(cheminCible, 70)}. `;
  const detail: AlertDetail = {
    beforeWeek: first.weekStart,
    weekStart: latest.weekStart,
    unit: "place",
    device: serie.device,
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
    dedupKey: cannibalisationKey({ siteId: ctx.siteId, keywordId: serie.keywordId, device: serie.device, changeDate: first.weekStart }),
    kind: "cannibalisation",
    subject: serie.query,
    title,
    detail,
    severity: "warning",
  };
}

/**
 * Situation 2 : changement de page classée (`RankedPageChange` ou `previousUrl != url`) vers une URL non cible, sans annuler
 * l'alerte si un relevé ultérieur passe `null` (perte après changement d'URL).
 */
function detectPageChanged(
  serie: SerieCannibalisation,
  cible: string,
  allReadings: readonly ReleveCannibalisation[],
  okReadings: readonly ReleveCannibalisation[],
  ctx: ContexteCannibalisation,
): AlertCandidate | null {
  const changes = mergedChanges(serie, okReadings);
  if (changes.length === 0) return null;

  // On privilégie le dernier départ depuis la page cible ; sinon le dernier changement vers une page non cible.
  const departuresFromTarget = changes.filter((c) => estLaCible(c.pageAvant, cible) && !estLaCible(c.pageApres, cible));
  const nonTargetChanges = changes.filter((c) => !estLaCible(c.pageApres, cible));
  const c = departuresFromTarget[departuresFromTarget.length - 1] ?? nonTargetChanges[nonTargetChanges.length - 1];
  if (!c) return null;

  const base = c.positionAvant;
  if (base === null) return null;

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

  // Un relevé ultérieur à `position === null` (perte du top 100) n'annule PAS l'alerte ; une URL vide alors que la position
  // est classée reste écartée.
  for (const r of suivants) {
    if (r.position !== null && (!r.url || !r.url.trim())) return null;
  }

  const degrade = (r: ReleveCannibalisation): boolean => at100(r.position) - base > ctx.places;
  const courant = suivants[suivants.length - 1]!;
  const classicDegraded = degrade(suivants[0]!) && degrade(suivants[1]!) && degrade(courant);
  const lostAfterSwitch = courant.position === null && degrade(courant);
  if (!classicDegraded && !lostAfterSwitch) return null;

  // Dernière URL classée connue depuis le changement (peut être antérieure à courant si courant est null).
  let lastRankedUrl = c.pageApres;
  for (let i = suivants.length - 1; i >= 0; i--) {
    const u = suivants[i]!.url?.trim();
    if (u) {
      lastRankedUrl = u;
      break;
    }
  }

  const priorReading = [...okReadings].reverse().find((r) => r.weekStart < c.date);
  const perte = at100(courant.position) - base;
  const critique = courant.position === null || perte >= 3 * ctx.places;
  const cheminCible = cheminDe(cible);
  const cheminClasse = cheminDe(lastRankedUrl);
  const appareil = deviceText(serie.device);

  const title = buildTitle(
    (q) =>
      `Cannibalisation possible sur « ${q} » (${appareil}) : la page classée n'est plus ${couper(cheminCible, 60)}, position ${placeText(base)} vers ${placeText(courant.position)}`,
    serie.query,
  );
  const positions = suivants
    .slice(-6)
    .map((r) => `${placeText(r.position)} (semaine du ${r.weekStart})`)
    .join(", ");
  const debut = `Page cible : ${couper(cheminCible, 80)}. Page classée : ${couper(cheminClasse, 80)}, depuis la semaine du ${c.date}. Position avant le changement : ${placeText(base)} ; relevés suivants : ${positions}. `;

  const detail: AlertDetail = {
    before: base,
    after: courant.position,
    ...(priorReading ? { beforeWeek: priorReading.weekStart } : {}),
    weekStart: courant.weekStart,
    unit: "place",
    device: serie.device,
    keyword: serie.query.slice(0, 300),
    page: lastRankedUrl.slice(0, 2000),
    targetPage: cible.slice(0, 2000),
    url: lastRankedUrl.slice(0, 2000),
    previousUrl: c.pageAvant.slice(0, 2000),
    reason: "page_changed",
    note: buildNote(debut),
  };
  return {
    dedupKey: cannibalisationKey({ siteId: ctx.siteId, keywordId: serie.keywordId, device: serie.device, changeDate: c.date }),
    kind: "cannibalisation",
    subject: serie.query,
    title,
    detail,
    severity: critique ? "critical" : "warning",
  };
}

/**
 * Situation 1 : mauvaise page cible persistante — mot-clé classé avec une URL `!= targetPage` sur >= 2 relevés `OK`
 * consécutifs, même s'il n'a jamais été classé sur `targetPage` auparavant.
 */
function detectWrongTargetPersistent(
  serie: SerieCannibalisation,
  cible: string,
  okReadings: readonly ReleveCannibalisation[],
  ctx: ContexteCannibalisation,
): AlertCandidate | null {
  const run: ReleveCannibalisation[] = [];
  for (let i = okReadings.length - 1; i >= 0; i--) {
    const r = okReadings[i]!;
    if (r.position === null || !r.url || !r.url.trim() || estLaCible(r.url, cible)) break;
    run.unshift(r);
  }
  if (run.length < 2) return null;

  const first = run[0]!;
  const latest = run[run.length - 1]!;
  const prev = run[run.length - 2]!;
  const cheminCible = cheminDe(cible);
  const cheminClasse = cheminDe(latest.url!);
  const appareil = deviceText(serie.device);
  const perte = first.position !== null && latest.position !== null ? latest.position - first.position : 0;
  const critique = perte >= 3 * ctx.places;

  const title = buildTitle(
    (q) => `Mauvaise page classée sur « ${q} » (${appareil}) : ${couper(cheminClasse, 45)} au lieu de ${couper(cheminCible, 45)}`,
    serie.query,
  );
  const debut = `Page cible : ${couper(cheminCible, 80)}. Page classée : ${couper(cheminClasse, 80)} sur ${run.length} relevés consécutifs (depuis la semaine du ${first.weekStart}, position ${placeText(latest.position)}). `;
  const detail: AlertDetail = {
    before: first.position,
    after: latest.position,
    beforeWeek: first.weekStart,
    weekStart: latest.weekStart,
    unit: "place",
    device: serie.device,
    keyword: serie.query.slice(0, 300),
    page: latest.url!.slice(0, 2000),
    targetPage: cible.slice(0, 2000),
    url: latest.url!.slice(0, 2000),
    previousUrl: prev.url!.slice(0, 2000),
    reason: "wrong_target_persistent",
    note: buildNote(debut),
  };
  return {
    dedupKey: cannibalisationKey({ siteId: ctx.siteId, keywordId: serie.keywordId, device: serie.device, changeDate: first.weekStart }),
    kind: "cannibalisation",
    subject: serie.query,
    title,
    detail,
    severity: critique ? "critical" : "warning",
  };
}

/** Candidat d'alerte pour UNE série, ou null. */
export function evaluerSerieCannibalisation(serie: SerieCannibalisation, ctx: ContexteCannibalisation): AlertCandidate | null {
  const cible = serie.targetPage?.trim() ?? "";
  if (!cible) return null;

  const allReadings = dedupReadings(serie.releves);
  const okReadings = allReadings.filter(isOk);

  // Ordre de priorité : 1) co-classement intra-SERP (ownUrls), 2) changement de page dégradant / perte null, 3) mauvaise cible persistante.
  return (
    detectIntraSerp(serie, cible, okReadings, ctx) ??
    detectPageChanged(serie, cible, allReadings, okReadings, ctx) ??
    detectWrongTargetPersistent(serie, cible, okReadings, ctx)
  );
}

/**
 * Une alerte `cannibalisation` déjà ouverte (non recréée comme candidat ce passage) doit-elle rester ouverte ?
 * - mot-clé en attente de son relevé de la semaine : gardée ouverte ;
 * - mot-clé plus suivi ou page cible retirée : résolue ;
 * - retour sur la page cible : exige `HYSTERESIS_RECOVERY_READINGS` (2) relevés `OK` consécutifs proprement classés sur la
 *   cible (sans co-classement intra-SERP défavorable) depuis la date de l'alerte avant d'auto-résoudre.
 */
export function cannibalisationStillHolds(
  open: OpenAlertRef,
  series: readonly SerieCannibalisation[],
  pending?: ReadonlySet<string>,
): boolean {
  if (open.kind !== "cannibalisation") return false;
  const key = parseOpenKey(open.dedupKey, "cannibalisation");
  if (!key) return false;
  if (pending?.has(pendingKey(key.keywordId, key.device))) return true;
  const s = series.find((x) => x.keywordId === key.keywordId && x.device === key.device);
  const cible = s?.targetPage?.trim() ?? "";
  if (!s || !cible) return false;

  const changeDate = open.dedupKey.split(":").at(-1);
  const since = changeDate && /^\d{4}-\d{2}-\d{2}$/.test(changeDate) ? changeDate : null;
  const readings = dedupReadings(s.releves).filter((r) => !since || r.weekStart >= since);
  if (readings.length < HYSTERESIS_RECOVERY_READINGS) return true;
  const tail = readings.slice(-HYSTERESIS_RECOVERY_READINGS);
  // Résolue uniquement si les 2 derniers relevés consécutifs sont tous deux OK et proprement sur la page cible.
  return !tail.every((r) => isCleanOnTarget(r, cible));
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
