import { prisma } from "@/lib/db";
import { AI_REFERRAL_SOURCES, type AiReferralSource } from "./classify";
import type { AiReferralPeriod, AiReferralsDto, AiReferralSeries } from "./types";

const DAY_MS = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const startOfUtcDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

interface Row {
  day: string;
  source: string;
  visits: number;
}

const isSource = (s: string): s is AiReferralSource => (AI_REFERRAL_SOURCES as readonly string[]).includes(s);

/** Agrégation pure : lignes de la période courante et de la précédente → DTO. Les lignes d'une source inconnue sont ignorées. */
export function buildAiReferralsDto(input: { days: AiReferralPeriod; to: string; rows: readonly Row[]; previousRows: readonly Row[]; hasData: boolean }): AiReferralsDto {
  const { days, to, rows, previousRows, hasData } = input;
  const toMs = Date.parse(`${to}T00:00:00Z`);
  const dates = Array.from({ length: days }, (_, i) => iso(toMs - (days - 1 - i) * DAY_MS));
  const from = dates[0];
  const perSource = new Map<AiReferralSource, Map<string, number>>();
  const perDay = new Map<string, number>();
  for (const r of rows) {
    if (!isSource(r.source) || r.day < from || r.day > to) continue;
    const v = Math.max(0, r.visits);
    const m = perSource.get(r.source) ?? new Map<string, number>();
    m.set(r.day, (m.get(r.day) ?? 0) + v);
    perSource.set(r.source, m);
    perDay.set(r.day, (perDay.get(r.day) ?? 0) + v);
  }
  const sums = AI_REFERRAL_SOURCES.map((source) => ({ source, visits: [...(perSource.get(source)?.values() ?? [])].reduce((a, b) => a + b, 0) }));
  const total = sums.reduce((a, s) => a + s.visits, 0);
  const sources = sums.map((s) => ({ ...s, sharePercent: total > 0 ? Math.round((s.visits / total) * 1000) / 10 : 0 }));

  const series: AiReferralSeries[] = sums
    .filter((s) => s.visits > 0)
    .sort((a, b) => b.visits - a.visits)
    .slice(0, 4)
    .map((s) => ({ source: s.source, points: dates.map((date) => ({ date, value: perSource.get(s.source)?.get(date) ?? 0 })) }));

  const previousTotal = previousRows.length > 0 ? previousRows.filter((r) => isSource(r.source)).reduce((a, r) => a + Math.max(0, r.visits), 0) : null;
  const changePercent = previousTotal && previousTotal > 0 ? Math.round(((total - previousTotal) / previousTotal) * 1000) / 10 : null;

  return { days, from, to, total, previousTotal, changePercent, sources, daily: dates.map((date) => ({ date, value: perDay.get(date) ?? 0 })), series, hasData };
}

/** Lecture pour l'écran : `days` jours se terminant aujourd'hui (UTC), comparés aux `days` jours d'avant. Tables vides : DTO à zéro. */
export async function readAiReferrals(siteId: string, days: AiReferralPeriod, now: Date = new Date()): Promise<AiReferralsDto> {
  const toMs = startOfUtcDay(now);
  const to = iso(toMs);
  const from = iso(toMs - (days - 1) * DAY_MS);
  const prevFrom = iso(toMs - (2 * days - 1) * DAY_MS);
  const prevTo = iso(toMs - days * DAY_MS);
  const [rows, previousRows, any] = await Promise.all([
    prisma.seoAiReferralDay.findMany({ where: { siteId, day: { gte: from, lte: to } }, select: { day: true, source: true, visits: true } }),
    prisma.seoAiReferralDay.findMany({ where: { siteId, day: { gte: prevFrom, lte: prevTo } }, select: { day: true, source: true, visits: true } }),
    prisma.seoAiReferralDay.findFirst({ where: { siteId }, select: { id: true } }),
  ]);
  return buildAiReferralsDto({ days, to, rows, previousRows, hasData: any !== null });
}
