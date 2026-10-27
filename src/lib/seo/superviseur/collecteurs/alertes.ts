import { prisma } from "@/lib/db";
import { parseAlertDetail, type AlertDetail, type SeoAlertKind } from "@/lib/seo/alerts/types";
import type { RecommendationCandidate, RecommendationKind, RecommendationPriority } from "../types";
import { contentKind, unchangedResult, type CollectSite, type Collector } from "./types";

/** Collecteur « ALERT » : alertes SEO ouvertes ou vues du site (le récapitulatif hebdomadaire est ignoré). */

const PRIORITE: Record<string, RecommendationPriority> = { critical: "HIGH", warning: "MEDIUM", info: "LOW" };
const RANG: Record<RecommendationPriority, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

function kindOf(type: string, site: Pick<CollectSite, "hasWordPress">): RecommendationKind {
  switch (type as SeoAlertKind) {
    case "page_error":
    case "new_blocking_issue":
      return "CODE";
    case "position_drop":
    case "leave_top10":
    case "competitor_ahead":
    case "new_keywords":
      return contentKind(site);
    default:
      return "EXTERNAL_MANUAL"; // traffic_drop, custom et types inconnus : à traiter à la main
  }
}

const estUneUrl = (s: string) => /^https?:\/\//i.test(s.trim());

function phrase(type: string, subject: string): string {
  switch (type as SeoAlertKind) {
    case "page_error":
      return `La page ${subject} répond par une erreur : vérifiez-la et corrigez la cause.`;
    case "new_blocking_issue":
      return `Le dernier audit détecte un nouveau problème bloquant (${subject}) : corrigez-le en priorité.`;
    case "position_drop":
      return `Le mot-clé « ${subject} » a perdu des places dans Google : revoyez le contenu de la page visée.`;
    case "leave_top10":
      return `Le mot-clé « ${subject} » est sorti du top 10 : renforcez le contenu de la page visée.`;
    case "competitor_ahead":
      return `Un concurrent est passé devant vous sur « ${subject} » : améliorez votre page pour reprendre l'avantage.`;
    case "new_keywords":
      return `De nouvelles requêtes entrent dans le top 10 (${subject}) : consolidez les pages concernées.`;
    case "traffic_drop":
      return `Le trafic a fortement baissé (${subject}) : cherchez la cause (saisonnalité, indexation, changement de site).`;
    default:
      return `Une alerte personnalisée s'est déclenchée sur « ${subject} » : examinez la situation.`;
  }
}

const valeur = (v: unknown) => (v === null || v === undefined ? "" : String(v));

function rationaleOf(d: AlertDetail): string {
  const avant = valeur(d.before);
  const apres = valeur(d.after);
  const unite = d.unit ? ` ${d.unit}` : "";
  if (avant !== "" && apres !== "") return `Avant : ${avant}${unite} ; après : ${apres}${unite}`;
  if (apres !== "") return `Valeur actuelle : ${apres}${unite}`;
  if (avant !== "") return `Valeur précédente : ${avant}${unite}`;
  return "";
}

export const collecteAlertes: Collector = async (ctx) => {
  if (ctx.since !== null) {
    const since = ctx.since;
    const modifiees = await prisma.seoAlert.count({
      where: {
        siteId: ctx.site.id,
        OR: [{ lastSeenAt: { gt: since } }, { resolvedAt: { gt: since } }, { firstSeenAt: { gt: since } }],
      },
    });
    if (modifiees === 0) return unchangedResult("ALERT");
  }

  const rows = await prisma.seoAlert.findMany({
    where: { siteId: ctx.site.id, status: { in: ["OPEN", "SEEN"] }, kind: { not: "digest" } },
    orderBy: [{ lastSeenAt: "desc" }, { id: "asc" }],
  });

  const candidates: RecommendationCandidate[] = rows.map((a) => ({
    siteId: ctx.site.id,
    source: "ALERT",
    key: a.dedupKey,
    sourceRef: a.id,
    title: a.title,
    detail: phrase(a.kind, a.subject),
    rationale: rationaleOf(parseAlertDetail(a.detail)),
    pageUrl: estUneUrl(a.subject) ? a.subject.trim() : null,
    priority: PRIORITE[a.severity] ?? "MEDIUM",
    kind: kindOf(a.kind, ctx.site),
  }));
  candidates.sort((a, b) => RANG[a.priority ?? "MEDIUM"] - RANG[b.priority ?? "MEDIUM"]); // tri stable : récentes d'abord
  return { source: "ALERT", unchanged: false, candidates };
};
