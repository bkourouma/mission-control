import { prisma } from "@/lib/db";
import { findProtectedPathViolations } from "../autopilote/chemins-proteges";
import { mergeToken } from "../autopilote/config";
import { loadEffectivePolicy } from "../autopilote/politique";
import { createHtmlLanguagePullRequest, createControlledPagePullRequest, readDefaultSourceTree } from "../superviseur/github";
import { linkPullRequest, moveRecommendation } from "../superviseur/store";
import type { ExecContext } from "../superviseur/executeurs/types";
import { assertSiteCapability } from "./capacites";
import { correctNextPage, nextPageSources, type NextCorrectionIntent } from "./metadata-next";
import { createGuardedFetcher } from "../audit/fetch-guard";
import { publishedSha } from "./deploiements";
import { Parser } from "htmlparser2";

function renderedMetadata(html: string) {
  let title = "", description = "", noindex = false, inTitle = false;
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (tag === "title") inTitle = true;
      if (tag === "meta" && attrs.name?.toLowerCase() === "description") description = attrs.content ?? "";
      if (tag === "meta" && /^(?:robots|googlebot)$/i.test(attrs.name ?? "") && /\bnoindex\b/i.test(attrs.content ?? "")) noindex = true;
    },
    ontext(value) { if (inTitle) title += value; },
    onclosetag(tag) { if (tag === "title") inTitle = false; },
  });
  parser.end(html);
  return { title: title.trim(), description: description.trim(), noindex };
}

async function tryNextCorrection(ctx: ExecContext, repo: string): Promise<boolean> {
  if (ctx.rec.source !== "AUDIT" || !ctx.rec.pageUrl || !["title-missing", "meta-description-missing", "description-missing", "internal-link-to-redirect"].includes(ctx.rec.sourceRef ?? "")) return false;
  const capability = await prisma.seoCapability.findUnique({ where: { siteId_capability: { siteId: ctx.site.id, capability: "DETERMINISTIC_METADATA" } } });
  const token = mergeToken();
  if (!capability?.enabled || !token) return false;
  const origin = `https://${ctx.site.domain}`;
  const url = new URL(ctx.rec.pageUrl, origin);
  if (url.origin !== origin || url.search || url.hash) return false;
  const now = new Date();
  const page = await prisma.auditPage.findFirst({
    where: { url: url.href, audit: { siteId: ctx.site.id, status: "SUCCESS", finishedAt: { gte: new Date(now.getTime() - 14 * 86400_000), lte: now } }, crawledAt: { lte: now }, blockedByRobots: false, indexable: true },
    orderBy: { crawledAt: "desc" },
    include: { linksFrom: { where: { isInternal: true, toStatus: { in: [301, 308] } }, take: 10 } },
  });
  if (!page) return false;
  const deps = { token, tokenName: "GITHUB_MERGE_TOKEN" };
  const tree = await readDefaultSourceTree(repo, deps);
  const paths = nextPageSources(tree.paths, url.pathname);
  if (paths.length !== 1) return false;
  const beforeWrite = async () => {
    await assertSiteCapability(ctx.site.id, "DETERMINISTIC_METADATA");
    await assertSiteCapability(ctx.site.id, "CODE");
    const policy = await loadEffectivePolicy(ctx.site.id);
    if (!policy.active || policy.paused || findProtectedPathViolations(paths, policy.protectedPaths).length) throw new Error("Correction déterministe suspendue par la politique du site");
  };
  await beforeWrite();
  const fetcher = createGuardedFetcher({ domain: ctx.site.domain, userAgent: "MissionControl-CorrectionProof/1.0", defaultTimeoutMs: 10_000, defaultMaxBytes: 256_000 });
  const source = await fetcher.fetchFollow({ url: url.href, method: "GET" });
  if (source.response.status !== 200 || source.leftDomain || source.chain.length || publishedSha(source.response.headers, source.response.body.toString("utf8")) !== tree.sha) return false;
  const live = renderedMetadata(source.response.body.toString("utf8"));
  if (live.noindex || /\bnoindex\b/i.test(source.response.headers["x-robots-tag"] ?? "")) return false;
  let intent: NextCorrectionIntent | null = null;
  if (ctx.rec.sourceRef === "title-missing" && !live.title && !page.title && page.h1Count === 1 && page.h1) intent = { kind: "TITLE_FROM_H1", h1: page.h1 };
  if (["meta-description-missing", "description-missing"].includes(ctx.rec.sourceRef ?? "") && !live.description && !page.metaDescription) intent = { kind: "DESCRIPTION_FROM_OPENGRAPH" };
  if (ctx.rec.sourceRef === "internal-link-to-redirect") {
    for (const link of page.linksFrom.slice(0, 3)) {
      const target = new URL(link.toUrl, origin);
      if (target.origin !== origin || target.search || target.hash) continue;
      const proof = await fetcher.fetchFollow({ url: target.href, method: "GET" });
      if (!proof.chain.length || proof.chain.some((hop) => ![301, 308].includes(hop.status)) || proof.leftDomain || proof.loop || proof.tooManyRedirects || proof.response.status !== 200) continue;
      const destination = new URL(proof.finalUrl);
      const rendered = renderedMetadata(proof.response.body.toString("utf8"));
      if (destination.origin !== origin || destination.search || destination.hash || rendered.noindex || /\bnoindex\b/i.test(proof.response.headers["x-robots-tag"] ?? "")) continue;
      intent = { kind: "FOLLOW_INTERNAL_REDIRECT", from: target.href, to: destination.href, origin };
      break;
    }
  }
  if (!intent) return false;
  const correction = intent;
  const pr = await createControlledPagePullRequest(repo, {
    branch: `claude/seo-safe-${ctx.rec.id}`, path: paths[0], baseSha: tree.sha,
    transform: (content) => correctNextPage(content, paths[0], correction), beforeWrite,
    reason: intent.kind === "FOLLOW_INTERNAL_REDIRECT" ? "suivre la destination permanente prouvée du lien interne" : "réutiliser le contenu existant pour la métadonnée absente",
  }, deps);
  if (!pr) return false;
  await linkPullRequest(ctx.rec.id, { prUrl: pr.url, prNumber: pr.number, prState: "OPEN", ciState: "PENDING", reviewState: "REVIEW_REQUIRED" });
  await moveRecommendation(ctx.rec.id, "PR_OPEN");
  await ctx.log(`Correction déterministe ${intent.kind} dans ${pr.url}, source ${tree.sha} ; CI et revue indépendante requises.`);
  return true;
}

export async function tryStaticMetadataCorrection(
  ctx: ExecContext,
  repo: string,
): Promise<boolean> {
  if (ctx.rec.sourceRef !== "lang-missing") return tryNextCorrection(ctx, repo);
  if (
    ctx.rec.source !== "AUDIT" ||
    ctx.rec.sourceRef !== "lang-missing" ||
    !ctx.rec.pageUrl
  )
    return false;
  const configured = await prisma.seoCapability.findUnique({
    where: {
      siteId_capability: {
        siteId: ctx.site.id,
        capability: "DETERMINISTIC_METADATA",
      },
    },
  });
  if (!configured?.enabled) return false;
  await assertSiteCapability(ctx.site.id, "DETERMINISTIC_METADATA");
  const token = mergeToken();
  if (!token) return false;
  const site = await prisma.site.findUniqueOrThrow({
    where: { id: ctx.site.id },
    select: { language: true },
  });
  const url = new URL(ctx.rec.pageUrl, `https://${ctx.site.domain}/`);
  if (url.hostname !== ctx.site.domain || url.search || url.hash) return false;
  const path = url.pathname.replace(/^\/+|\/+$/g, "");
  if (path && !/^[a-zA-Z0-9_/-]+(?:\.html)?$/.test(path)) return false;
  const html = path.endsWith(".html")
    ? path
    : path
      ? `${path}/index.html`
      : "index.html";
  const policy = await loadEffectivePolicy(ctx.site.id);
  const paths = [`public/${html}`, html].filter(
    (file) =>
      findProtectedPathViolations([file], policy.protectedPaths).length === 0,
  );
  const pr = await createHtmlLanguagePullRequest(
    repo,
    { branch: `claude/seo-lang-${ctx.rec.id}`, paths, language: site.language, beforeWrite: async () => {
      await assertSiteCapability(ctx.site.id, "DETERMINISTIC_METADATA");
      await assertSiteCapability(ctx.site.id, "CODE");
      const current = await loadEffectivePolicy(ctx.site.id);
      if (!current.active || current.paused || findProtectedPathViolations(paths, current.protectedPaths).length) throw new Error("Correction déterministe suspendue par la politique du site");
    } },
    { token, tokenName: "GITHUB_MERGE_TOKEN" },
  );
  if (!pr) return false;
  await linkPullRequest(ctx.rec.id, {
    prUrl: pr.url,
    prNumber: pr.number,
    prState: "OPEN",
    ciState: "PENDING",
    reviewState: "REVIEW_REQUIRED",
  });
  await moveRecommendation(ctx.rec.id, "PR_OPEN");
  await ctx.log(
    `Métadonnée corrigée dans ${pr.url} ; CI et vérification indépendante en attente.`,
  );
  return true;
}
