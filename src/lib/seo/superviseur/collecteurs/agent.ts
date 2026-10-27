import { prisma } from "@/lib/db";
import { readReport } from "@/lib/claude-runs";
import { allRecommendations, type SeoRecommendation } from "@/lib/seo";
import { keywordSiteKey } from "@/lib/seo/site-keywords";
import { keyOf } from "../empreinte";
import type { RecommendationCandidate, RecommendationEffort, RecommendationKind, RecommendationPriority } from "../types";
import { changedSince, contentKind, unchangedResult, type CollectContext, type CollectResult, type Collector } from "./types";

/**
 * Collecteur « Agent SEO » : les recommandations du dernier rapport réussi de l'Agent SEO (ClaudeRun SEO_AUDIT) du site.
 * Lecture seule. La clé (action + titre + page) ne dépend pas du run : un nouveau rapport qui répète une recommandation
 * retombe sur la même recommandation du superviseur.
 */

const PRIORITY: Record<SeoRecommendation["priority"], RecommendationPriority> = { high: "HIGH", medium: "MEDIUM", low: "LOW" };
const EFFORT: Record<NonNullable<SeoRecommendation["effort"]>, RecommendationEffort> = { small: "SMALL", medium: "MEDIUM", large: "LARGE" };
const RANK: Record<RecommendationPriority, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

function kindOf(rec: SeoRecommendation, ctx: CollectContext): RecommendationKind {
  return rec.action === "technical" ? "CODE" : contentKind(ctx.site);
}

export const collecteAgent: Collector = async (ctx): Promise<CollectResult> => {
  // Identifiant de ClaudeRun.siteId : l'UUID Umami s'il existe, sinon l'identifiant du Site (`keywordSiteKey`, site-keywords.ts).
  const runSiteId = keywordSiteKey(ctx.site);

  const run = await prisma.claudeRun.findFirst({
    where: { kind: "SEO_AUDIT", status: "SUCCESS", siteId: runSiteId, report: { not: null } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, report: true, finishedAt: true, updatedAt: true },
  });
  if (!run) return { source: "AGENT", unchanged: false, candidates: [] };
  if (!changedSince(run.finishedAt ?? run.updatedAt, ctx.since)) return unchangedResult("AGENT");

  const report = readReport(run.report);
  if (!report) return { source: "AGENT", unchanged: false, candidates: [] };

  const candidates = allRecommendations(report)
    .map((rec): RecommendationCandidate => {
      const page = rec.page || null;
      const details = rec.details.trim();
      const keywords = rec.keywords.length > 0 ? `Mots-clés visés : ${rec.keywords.join(", ")}` : "";
      return {
        siteId: ctx.site.id,
        source: "AGENT",
        key: keyOf(rec.action, rec.title, page),
        sourceRef: run.id,
        title: rec.title,
        detail: [details, keywords].filter((s) => s !== "").join("\n\n"),
        pageUrl: page,
        priority: PRIORITY[rec.priority],
        effort: rec.effort ? EFFORT[rec.effort] : "MEDIUM",
        kind: kindOf(rec, ctx),
      };
    })
    // Tri stable par priorité, puis doublons écartés : la version la plus prioritaire d'une clé répétée est gardée.
    .sort((a, b) => RANK[a.priority ?? "MEDIUM"] - RANK[b.priority ?? "MEDIUM"]);

  const seen = new Set<string>();
  const unique = candidates.filter((c) => (seen.has(c.key) ? false : (seen.add(c.key), true)));
  return { source: "AGENT", unchanged: false, candidates: unique };
};
