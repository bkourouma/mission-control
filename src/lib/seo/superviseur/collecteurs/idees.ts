import { prisma } from "@/lib/db";
import type { RecommendationCandidate, RecommendationKind, RecommendationPriority } from "../types";
import { contentKind, unchangedResult, type CollectSite, type Collector } from "./types";

/** Collecteur « IDEA » : idées SEO nouvelles (statut NEW) du site. */

const PRIORITE: Record<string, RecommendationPriority> = { high: "HIGH", medium: "MEDIUM", low: "LOW" };
const RANG: Record<RecommendationPriority, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

function kindOf(type: string, site: Pick<CollectSite, "hasWordPress">): RecommendationKind {
  switch (type) {
    case "technical":
    case "ux":
      return "CODE";
    case "content":
    case "semantic":
    case "serp_features":
      return contentKind(site);
    default:
      return "EXTERNAL_MANUAL"; // links, strategy et types inconnus
  }
}

/** Rend le JSON `rationale` en « clé : valeur » ; tolérant au JSON illisible (texte vide). */
function rationaleOf(raw: string): string {
  try {
    const v: unknown = JSON.parse(raw);
    if (v === null || typeof v !== "object" || Array.isArray(v)) return "";
    return Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== null && x !== undefined && x !== "")
      .map(([k, x]) => `${k} : ${typeof x === "object" ? JSON.stringify(x) : String(x)}`)
      .join(" ; ");
  } catch {
    return "";
  }
}

export const collecteIdees: Collector = async (ctx) => {
  if (ctx.since !== null) {
    const since = ctx.since;
    // Toutes les idées du site (pas seulement NEW) : une idée passée en TASKED ou DISMISSED fait disparaître sa candidate.
    const modifiees = await prisma.seoIdea.count({
      where: {
        siteId: ctx.site.id,
        dedupKey: { not: { startsWith: "news:" } },
        OR: [{ updatedAt: { gt: since } }, { lastSeenAt: { gt: since } }],
      },
    });
    if (modifiees === 0) return unchangedResult("IDEA");
  }

  const rows = await prisma.seoIdea.findMany({
    where: {
      siteId: ctx.site.id,
      status: "NEW",
      dedupKey: { not: { startsWith: "news:" } },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
  });

  const candidates: RecommendationCandidate[] = rows.map((i) => ({
    siteId: ctx.site.id,
    source: "IDEA",
    key: i.dedupKey,
    sourceRef: i.id,
    title: i.title,
    detail: i.keyword ? `Mot-clé concerné : ${i.keyword}` : "",
    rationale: rationaleOf(i.rationale),
    pageUrl: i.page,
    priority: PRIORITE[i.priority] ?? "MEDIUM",
    kind: kindOf(i.type, ctx.site),
  }));
  candidates.sort((a, b) => RANG[a.priority ?? "MEDIUM"] - RANG[b.priority ?? "MEDIUM"]);
  return { source: "IDEA", unchanged: false, candidates };
};
