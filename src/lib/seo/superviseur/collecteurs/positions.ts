import { READABLE_CHECK, isAwaitingConfirmation, measureCheck } from "@/lib/seo/rank-measure";
import type { PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { PENDING_MAX_AGE_MS, PENDING_SERVICE } from "@/lib/seo/rank-collect";
import { parseRankTag } from "@/lib/seo/rank-collect-logic";
import { loadOpenWeeklyFailures } from "@/lib/seo/rank-events";
import { keywordSiteKey } from "@/lib/seo/site-keywords";
import { keyOf } from "../empreinte";
import { TITLE_MAX_CHARS, type RecommendationCandidate, type RecommendationPriority } from "../types";
import { changedSince, contentKind, unchangedResult, type CollectResult, type Collector } from "./types";

/**
 * Collecteur « Positions » : mots-clés suivis dont la position Google recule entre les deux derniers relevés hebdomadaires.
 * Lecture seule dans la base (aucun appel DataForSEO, aucun appel réseau).
 *
 * Garde-fous contre les fausses alertes (un relevé hebdomadaire seul est volatil) :
 *  - mots-clés du site, y compris hérités (seoSiteId vide, siteId = clé du site) ;
 *  - un relevé n'est « valide » que s'il a une position, ou si, sans position, le résultat Google a bien été lu
 *    (`results` non vide) : « position nulle + résultats vides » = échec d'analyse ou historique sans résultats, jamais une sortie ;
 *  - rien n'est produit si la série a moins de 2 relevés, si l'un des deux n'est pas valide, si les deux semaines sont séparées de plus
 *    de 14 jours, si le dernier relevé a plus de 8 jours, ou si un relevé du mot-clé est en attente / en échec ouvert ;
 *  - anti-oscillation : si le relevé encore précédent est valide, il doit confirmer que le mot-clé était bien au niveau d'avant ;
 *  - confirmation (option prudente) : la priorité HIGH exige que l'AUTRE appareil (même mot-clé, même lieu) montre aussi une baisse du
 *    même type sur ses deux derniers relevés valides. Le relevé précédent-précédent ne confirme jamais. Sans confirmation : MEDIUM
 *    au plus, titre et texte « à confirmer », et la recommandation est une action à faire soi-même (relever à nouveau) : elle
 *    ne peut pas être confiée à un agent qui modifierait la page sur la foi d'un seul relevé.
 */

/** Recul minimal (en places) pour signaler une chute, et recul à partir duquel la priorité est haute. */
export const DROP_MIN_PLACES = 3;
export const DROP_HIGH_PLACES = 6;
/** Dernière place du top 10. */
export const TOP_TEN = 10;
/** Relevé considéré comme ancien au-delà de ce délai (millisecondes). */
export const STALE_CHECK_MS = 21 * 24 * 3_600_000;
/** Le dernier relevé comparé doit dater de moins de ce délai pour produire une chute ou une sortie. */
export const FRESH_CHECK_MS = 8 * 24 * 3_600_000;
/** Écart maximal (jours) entre les semaines de deux relevés comparés. */
export const MAX_WEEK_GAP_DAYS = 14;
const IN_CHUNK = 500;

const PRIORITY_RANK: Record<RecommendationPriority, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const clip = (s: string) => (s.length > TITLE_MAX_CHARS ? `${s.slice(0, TITLE_MAX_CHARS - 1)}…` : s);
const placeText = (p: number | null) => (p === null ? "hors des 100 premiers (résultat Google bien lu)" : `${p}`);
const deviceLabel = (d: string) => (d === "mobile" ? "mobile" : "ordinateur");
const dayMs = (week: string) => new Date(`${week}T00:00:00.000Z`).getTime();
const gapDays = (a: string, b: string) => Math.abs(dayMs(a) - dayMs(b)) / 86_400_000;

type Direction = "exit" | "drop";

/** `results` lu et non vide : preuve que la page de résultats a été analysée (le site est donc vraiment absent du top 100). */
function hasResults(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0;
  } catch {
    return false;
  }
}

/** Vrai si le passage de p1 (relevé précédent) à p2 (relevé récent) est une baisse de ce type. */
function isDecline(type: Direction, p1: number | null, p2: number | null): boolean {
  if (type === "exit") return p1 !== null && p1 <= TOP_TEN && (p2 === null || p2 > TOP_TEN);
  return p1 !== null && p2 !== null && p2 - p1 >= DROP_MIN_PLACES;
}

interface Check {
  id: number;
  device: string;
  locationCode: number;
  weekStart: string;
  checkedAt: Date;
  position: number | null;
  url: string | null;
  status: string;
  confirmStatus: string;
  depthRead: number | null;
}

/** Relevé `SUSPECT` que rien n'a confirmé : jamais le fondement d'une action sur le code. */
const isUnconfirmed = (c: Check) => c.status === "SUSPECT" && c.confirmStatus !== "CONFIRMED";

/** Série retenue d'un mot-clé : celle du relevé le plus récent (égalité : mobile, puis lieu le plus petit), semaines décroissantes. */
function pickSeries(checks: Check[]): Check[] {
  const series = new Map<string, Check[]>();
  for (const c of checks) {
    const k = `${c.device}|${c.locationCode}`;
    const list = series.get(k);
    if (list) list.push(c);
    else series.set(k, [c]);
  }
  const latestOf = (list: Check[]) => Math.max(...list.map((c) => c.checkedAt.getTime()));
  const best = [...series.values()].sort((a, b) => {
    const diff = latestOf(b) - latestOf(a);
    if (diff !== 0) return diff;
    const mobile = Number(b[0].device === "mobile") - Number(a[0].device === "mobile");
    return mobile !== 0 ? mobile : a[0].locationCode - b[0].locationCode;
  })[0];
  return best ? [...best].sort((a, b) => b.weekStart.localeCompare(a.weekStart)) : [];
}

export const collectePositions: Collector = async (ctx): Promise<CollectResult> => {
  const siteId = ctx.site.id;
  const keywords = await prisma.seoKeyword.findMany({
    where: { status: "TRACKED", OR: [{ seoSiteId: siteId }, { siteId: keywordSiteKey(ctx.site) }] },
    select: { id: true, query: true, page: true },
    // Une requête suivie dans plusieurs lieux donne la même empreinte (clé sans le lieu) : passage.ts garde la première candidate
    // de la liste FINALE, triée plus bas par priorité puis gravité. C'est donc le lieu où la baisse est la plus forte qui l'emporte ;
    // à égalité, le tri (stable) garde cet ordre de lecture déterministe : lieu du site (placeKey 0) d'abord, puis les autres lieux.
    orderBy: [{ query: "asc" }, { placeKey: "asc" }, { id: "asc" }],
  });
  if (keywords.length === 0) return { source: "POSITIONS", unchanged: false, candidates: [] };

  const ids = keywords.map((k) => k.id);
  const latest = await prisma.seoRankCheck.aggregate({ where: { keywordId: { in: ids }, ...READABLE_CHECK }, _max: { checkedAt: true } });
  const lastCheckedAt = latest._max.checkedAt ?? null;
  const stale = lastCheckedAt === null || ctx.now.getTime() - lastCheckedAt.getTime() > STALE_CHECK_MS;
  // La règle « relevé ancien » dépend de l'heure : tant qu'elle s'applique, on relit même sans nouveau relevé.
  if (!stale && !changedSince(lastCheckedAt, ctx.since)) return unchangedResult("POSITIONS");

  // Relevés sans le gros JSON `results` (relu plus bas pour les seuls relevés à position nulle qui en ont besoin).
  const checks = await prisma.seoRankCheck.findMany({
    where: { keywordId: { in: ids }, ...READABLE_CHECK },
    select: { id: true, keywordId: true, device: true, locationCode: true, weekStart: true, checkedAt: true, position: true, url: true, status: true, confirmStatus: true, depthRead: true },
  });
  const byKeyword = new Map<string, Check[]>();
  for (const c of checks) {
    const list = byKeyword.get(c.keywordId);
    if (list) list.push(c);
    else byKeyword.set(c.keywordId, [c]);
  }

  // Séries retenues, séries de l'autre appareil, et relevés à position nulle dont la validité doit être vérifiée.
  const picked = new Map<string, { series: Check[]; other: Check[] }>();
  const needResults = new Set<number>();
  for (const kw of keywords) {
    const all = byKeyword.get(kw.id) ?? [];
    const series = pickSeries(all);
    if (series.length < 2) continue;
    const otherDevice = series[0].device === "mobile" ? "desktop" : "mobile";
    const other = all
      .filter((c) => c.device === otherDevice && c.locationCode === series[0].locationCode)
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart))
      .slice(0, 4);
    picked.set(kw.id, { series, other });
    for (const c of [...series.slice(0, 3), ...other]) if (c.position === null) needResults.add(c.id);
  }
  const withResults = new Set<number>();
  const needList = [...needResults];
  for (let i = 0; i < needList.length; i += IN_CHUNK) {
    const rows = await prisma.seoRankCheck.findMany({ where: { id: { in: needList.slice(i, i + IN_CHUNK) } }, select: { id: true, results: true } });
    for (const r of rows) if (hasResults(r.results)) withResults.add(r.id);
  }
  const isValid = (c: Check | undefined): c is Check => c !== undefined && measureCheck(c) !== "unknown" && (c.position !== null || withResults.has(c.id));

  // Mots-clés avec un relevé en attente (marqueur récent) ou un échec hebdomadaire ouvert : on n'alerte pas dessus.
  const busy = new Set<string>();
  const markers = await prisma.dataForSeoSpend.findMany({
    where: { service: PENDING_SERVICE, createdAt: { gt: new Date(ctx.now.getTime() - PENDING_MAX_AGE_MS) } },
    select: { taskId: true },
  });
  for (const m of markers) {
    const key = parseRankTag(m.taskId);
    if (key) busy.add(key.keywordId);
  }
  const failures = await loadOpenWeeklyFailures(prisma as unknown as PrismaClient, { siteId, now: ctx.now });
  for (const f of failures) {
    const key = parseRankTag(f.tag);
    if (key) busy.add(key.keywordId);
  }

  const isFresh = (c: Check) => ctx.now.getTime() - c.checkedAt.getTime() < FRESH_CHECK_MS;
  /** Second signal indépendant : les deux derniers relevés VALIDES de l'autre appareil montrent une baisse du même type. */
  const confirmation = (other: Check[], type: Direction): { device: string; from: number | null; to: number | null } | null => {
    const valid = other.filter(isValid);
    if (valid.length < 2) return null;
    const [recent, previous] = valid;
    if (isUnconfirmed(recent) || isUnconfirmed(previous)) return null;
    if (!isFresh(recent) || gapDays(recent.weekStart, previous.weekStart) > MAX_WEEK_GAP_DAYS) return null;
    return isDecline(type, previous.position, recent.position) ? { device: recent.device, from: previous.position, to: recent.position } : null;
  };

  const content = contentKind(ctx.site);
  const ranked: Array<{ candidate: RecommendationCandidate; severity: number }> = [];
  for (const kw of keywords) {
    const entry = picked.get(kw.id);
    if (!entry || busy.has(kw.id)) continue;
    const { series, other } = entry;
    const [now, before, older] = series;
    // Vérification automatique encore attendue (moins de 24 h) sur l'un des appareils : ne rien conclure.
    if ([...series.slice(0, 2), ...other.slice(0, 2)].some((c) => isAwaitingConfirmation(c, ctx.now))) continue;
    if (!isValid(now) || !isValid(before)) continue;
    if (gapDays(now.weekStart, before.weekStart) > MAX_WEEK_GAP_DAYS || !isFresh(now)) continue;
    const p1 = before.position;
    const p2 = now.position;
    const exitsTopTen = isDecline("exit", p1, p2);
    const drop = p1 !== null && p2 !== null ? p2 - p1 : 0;
    const isDrop = !exitsTopTen && drop >= DROP_MIN_PLACES;
    if (!exitsTopTen && !isDrop) continue;
    // Anti-oscillation : si le relevé encore précédent est valide, il doit montrer que le mot-clé était bien au niveau d'avant.
    if (isValid(older)) {
      const p0 = older.position;
      if (exitsTopTen && !(p0 !== null && p0 <= TOP_TEN)) continue;
      // p0 nul (hors classement) avec une chute entre deux positions : pas une oscillation, on ne bloque pas.
      if (isDrop && p0 !== null && p2 !== null && p2 - p0 < DROP_MIN_PLACES) continue;
    }

    const confirmed = isUnconfirmed(now) || isUnconfirmed(before) ? null : confirmation(other, exitsTopTen ? "exit" : "drop");
    const pageUrl = kw.page?.trim() || now.url || before.url || null;
    // Baisse non confirmée : rien à modifier sur le site tant qu'un second relevé ne l'a pas établie.
    const base = { siteId, source: "POSITIONS" as const, pageUrl, effort: "MEDIUM" as const, kind: confirmed ? content : ("EXTERNAL_MANUAL" as const) };
    const weeks = `entre les semaines du ${before.weekStart} et du ${now.weekStart}`;
    const lost = p2 !== null && p1 !== null ? ` (${p2 - p1} places perdues)` : "";
    const moved = `Position passée de ${placeText(p1)} à ${placeText(p2)} sur ${deviceLabel(now.device)}${lost} ${weeks}.`;
    const proof = confirmed
      ? ` Confirmé par l'autre appareil (${deviceLabel(confirmed.device)} : ${placeText(confirmed.from)} -> ${placeText(confirmed.to)}).`
      : " Non confirmé par un second relevé.";
    const common = "C'est le dernier relevé hebdomadaire qui l'indique, et un relevé hebdomadaire peut varier d'une semaine à l'autre. ";
    const detail = confirmed
      ? `${common}Les deux appareils (ordinateur et mobile) reculent : comparez votre page avec les résultats qui vous dépassent, puis renforcez-la (contenu, titres, liens internes).`
      : `${common}Baisse non confirmée par l'autre appareil : à confirmer par un relevé à la demande (bouton « Relever maintenant » de l'écran Positions) avant de modifier la page.`;

    if (exitsTopTen) {
      ranked.push({
        severity: p2 === null ? 101 - (p1 as number) : p2 - (p1 as number),
        candidate: {
          ...base,
          key: keyOf("sortie-top10", kw.query),
          title: clip(confirmed ? `Sortie probable du top 10 : « ${kw.query} »` : `Sortie possible du top 10 (à confirmer) : « ${kw.query} »`),
          detail,
          rationale: `${moved}${proof}`,
          priority: confirmed ? "HIGH" : "MEDIUM",
        },
      });
    } else {
      ranked.push({
        severity: drop,
        candidate: {
          ...base,
          key: keyOf("chute", kw.query),
          title: clip(confirmed ? `Position en baisse : « ${kw.query} »` : `Baisse possible de position (à confirmer) : « ${kw.query} »`),
          detail,
          rationale: `${moved}${proof}`,
          priority: confirmed && drop >= DROP_HIGH_PLACES ? "HIGH" : "MEDIUM",
        },
      });
    }
  }

  if (stale) {
    const days = lastCheckedAt ? Math.floor((ctx.now.getTime() - lastCheckedAt.getTime()) / 86_400_000) : null;
    ranked.push({
      severity: 0,
      candidate: {
        siteId,
        source: "POSITIONS",
        key: "releve-ancien",
        title: "Le relevé des positions est ancien",
        detail: "Les positions de vos mots-clés suivis ne sont plus relevées régulièrement. Utilisez le bouton « Relever maintenant » de l'écran Positions pour lancer un relevé à la demande : le coût estimé est affiché avant l'envoi.",
        rationale: days === null ? "Aucun relevé de position n'existe encore pour les mots-clés suivis." : `Dernier relevé il y a ${days} jours.`,
        pageUrl: null,
        priority: "LOW",
        effort: "SMALL",
        kind: "EXTERNAL_AUTO",
      },
    });
  }

  ranked.sort(
    (a, b) =>
      PRIORITY_RANK[a.candidate.priority ?? "MEDIUM"] - PRIORITY_RANK[b.candidate.priority ?? "MEDIUM"] ||
      b.severity - a.severity ||
      a.candidate.key.localeCompare(b.candidate.key),
  );
  return { source: "POSITIONS", unchanged: false, candidates: ranked.map((r) => r.candidate) };
};
