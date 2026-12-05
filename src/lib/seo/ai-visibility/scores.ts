/** Scores de la « Visibilité IA » : taux de citation, part de voix, tendance, matrice invite × modèle. Fonctions pures. */
import { normalizeDomain } from "@/lib/dataforseo/domain";
import type { MatrixCell, ModelScore, ScoreRow, ScoreSummary, ShareOfVoiceRow, VisibilityTrend } from "./types";

export function summarize(rows: ScoreRow[]): ScoreSummary {
  let total = 0;
  let cited = 0;
  for (const r of rows) {
    if (r.failed) continue;
    total += 1;
    if (r.cited) cited += 1;
  }
  return { total, cited, percent: total === 0 ? null : Math.round((cited / total) * 100) };
}

export function scoreByModel(rows: ScoreRow[], models: string[]): ModelScore[] {
  return models.map((model) => ({ model, ...summarize(rows.filter((r) => r.model === model)) }));
}

export function scoreByPrompt(rows: ScoreRow[]): Map<string, ScoreSummary> {
  const groups = new Map<string, ScoreRow[]>();
  for (const r of rows) {
    const list = groups.get(r.promptId);
    if (list) list.push(r);
    else groups.set(r.promptId, [r]);
  }
  const out = new Map<string, ScoreSummary>();
  for (const [id, list] of groups) out.set(id, summarize(list));
  return out;
}

/** Part de voix : présence d'un domaine dans une réponse = 1 ; part en % avec une décimale. */
export function shareOfVoice(rows: ScoreRow[], siteDomain: string, competitorDomains: string[]): ShareOfVoiceRow[] {
  const site = normalizeDomain(siteDomain);
  const tracked: string[] = [];
  for (const c of competitorDomains) {
    const d = normalizeDomain(c);
    if (d && d !== site && !tracked.includes(d)) tracked.push(d);
  }
  const counts = new Map<string, number>(tracked.map((d) => [d, 0]));
  let siteAnswers = 0;
  for (const r of rows) {
    if (r.failed) continue;
    if (r.cited) siteAnswers += 1;
    const present = new Set(r.competitors.map((c) => normalizeDomain(c.domain)));
    for (const d of present) if (counts.has(d)) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  const all = [
    { domain: site, isSite: true, answers: siteAnswers },
    ...tracked.map((domain) => ({ domain, isSite: false, answers: counts.get(domain) ?? 0 })),
  ];
  const sum = all.reduce((s, x) => s + x.answers, 0);
  const result: ShareOfVoiceRow[] = all.map((x) => ({
    ...x,
    sharePercent: sum === 0 ? null : Math.round((x.answers / sum) * 1000) / 10,
  }));
  // Tri stable : le site, placé en premier, reste devant en cas d'égalité.
  return result.sort((a, b) => b.answers - a.answers);
}

export function computeTrend(current: number | null, previous: number | null): VisibilityTrend {
  if (current === null || previous === null || !Number.isFinite(current) || !Number.isFinite(previous)) {
    return { delta: null, direction: null };
  }
  const delta = Math.round((current - previous) * 10) / 10;
  return { delta, direction: Math.abs(delta) < 1 ? "flat" : delta > 0 ? "up" : "down" };
}

export function buildMatrix(input: { promptIds: string[]; models: string[]; rows: ScoreRow[] }): MatrixCell[][] {
  // Pour un même couple, on garde la dernière ligne, en préférant une réponse exploitable à un échec.
  const byPair = new Map<string, ScoreRow>();
  for (const r of input.rows) {
    const key = JSON.stringify([r.promptId, r.model]);
    const prev = byPair.get(key);
    if (!prev || !r.failed || prev.failed) byPair.set(key, r);
  }
  return input.promptIds.map((promptId) =>
    input.models.map((model): MatrixCell => {
      const r = byPair.get(JSON.stringify([promptId, model]));
      if (!r) return { promptId, model, state: "pending", kind: "none", sourceRank: null, brandRank: null, sentiment: null };
      if (r.failed) return { promptId, model, state: "failed", kind: "none", sourceRank: null, brandRank: null, sentiment: null };
      return { promptId, model, state: r.cited ? "cited" : "not_cited", kind: r.kind, sourceRank: r.sourceRank, brandRank: r.brandRank ?? null, sentiment: r.sentiment ?? null };
    }),
  );
}
