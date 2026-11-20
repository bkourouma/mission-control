import { prisma } from "@/lib/db";
import { findProtectedPathViolations } from "../autopilote/chemins-proteges";
import { mergeToken } from "../autopilote/config";
import { loadEffectivePolicy } from "../autopilote/politique";
import { createHtmlLanguagePullRequest } from "../superviseur/github";
import { linkPullRequest, moveRecommendation } from "../superviseur/store";
import type { ExecContext } from "../superviseur/executeurs/types";
import { assertSiteCapability } from "./capacites";

export async function tryStaticMetadataCorrection(
  ctx: ExecContext,
  repo: string,
): Promise<boolean> {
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
    { branch: `claude/seo-lang-${ctx.rec.id}`, paths, language: site.language },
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
