import { sameMethod } from "@/lib/seo/ai-visibility/method";
import { prisma } from "@/lib/db";
import { contentKind, unchangedResult, type Collector } from "./types";

const MAX_AGE_MS = 35 * 86_400_000;

/** Read-only backlink loss signal. It never buys links or asserts an SEO cause. */
export const collecteBacklinks: Collector = async ctx => {
  const rows = await prisma.seoBacklinkSnapshot.findMany({ where: { siteId: ctx.site.id }, orderBy: { createdAt: "desc" }, take: 2 });
  const latest = rows[0];
  const previous = rows[1];
  if (ctx.since && latest && latest.createdAt <= ctx.since) return unchangedResult("BACKLINKS");
  if (!latest || !previous || ctx.now.getTime() - latest.createdAt.getTime() > MAX_AGE_MS) return { source: "BACKLINKS", unchanged: false, candidates: [] };
  const loss = previous.referringDomains - latest.referringDomains;
  if (loss <= 0 || loss / Math.max(previous.referringDomains, 1) < 0.1) return { source: "BACKLINKS", unchanged: false, candidates: [] };
  return { source: "BACKLINKS", unchanged: false, candidates: [{ siteId: ctx.site.id, source: "BACKLINKS", sourceRef: latest.id,
    key: "referring-domains-loss", title: `${loss} domaines référents en moins depuis le relevé précédent`,
    detail: `Instantané ${latest.id} du ${latest.date}, comparé à ${previous.id} du ${previous.date}. Vérifiez les liens perdus et les pages cibles avant toute démarche.`,
    rationale: "Une baisse du nombre de domaines référents est observée dans deux instantanés comparables. Elle ne prouve pas la cause d’une variation de trafic.",
    priority: "MEDIUM", kind: "EXTERNAL_MANUAL", pageUrl: `https://${ctx.site.domain}/` }] };
};

/** API observations remain separate from public ChatGPT/Perplexity interface visibility. */
export const collecteVisibiliteIa: Collector = async ctx => {
  const runs = await prisma.seoAiVisibilityRun.findMany({ where: { siteId: ctx.site.id, state: "DONE" }, orderBy: { startedAt: "desc" }, take: 2, include: { results: { where: { state: "OK" }, select: { promptText: true, model: true, cited: true, mentioned: true } } } });
  const latest = runs[0];
  const previous = runs[1];
  if (ctx.since && latest?.finishedAt && latest.finishedAt <= ctx.since) return unchangedResult("AI_VISIBILITY");
  if (!latest || !previous || !sameMethod(latest, previous) || ctx.now.getTime() - latest.startedAt.getTime() > MAX_AGE_MS) return { source: "AI_VISIBILITY", unchanged: false, candidates: [] };
  const before = new Map(previous.results.map(r => [`${r.promptText}\0${r.model}`, r]));
  const losses = latest.results.filter(r => { const p = before.get(`${r.promptText}\0${r.model}`); return p && (p.cited || p.mentioned) && !r.cited && !r.mentioned; });
  return { source: "AI_VISIBILITY", unchanged: false, candidates: losses.slice(0, 5).map(r => ({
    siteId: ctx.site.id, source: "AI_VISIBILITY", sourceRef: latest.id, key: `loss:${r.model}:${r.promptText}`,
    title: `Mention IA à vérifier pour « ${r.promptText.slice(0, 100)} »`,
    detail: `Le relevé API ${latest.id} du ${latest.startedAt.toISOString()} n’a pas cité le site sur ${r.model}, contrairement au relevé ${previous.id}. Même invite et même modèle. Répéter avant d’interpréter cette variation.`,
    rationale: "Les réponses API sont variables et ne représentent pas les interfaces publiques des assistants. Examiner le contenu métier utile, sa fiabilité et les liens internes.",
    priority: "LOW", kind: contentKind(ctx.site), pageUrl: `https://${ctx.site.domain}/`,
  })) };
};
