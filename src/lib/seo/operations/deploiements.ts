import { randomUUID } from "node:crypto";
import { Parser } from "htmlparser2";
import { prisma } from "@/lib/db";
import { createGuardedFetcher } from "../audit/fetch-guard";
import {
  captureSiteSnapshot,
  compareWithBaseline,
  siteOrigin,
} from "../autopilote/controle-en-ligne";
import { findSiteRepo } from "../autopilote/depot-site";
import { loadEffectivePolicy } from "../autopilote/politique";
import type { SiteBaselineSnapshot } from "../autopilote/types";
import {
  comparePublishedFiles,
  listRecentBranchRuns,
} from "../superviseur/github";
import { enqueueCollection } from "./queue";
import { maskSecrets } from "../superviseur/masque";
import { markWatchedPagesChanged } from "./page-watch";

const INTERVAL = 15 * 60_000;

export function deploymentSourceState(
  status: string,
  conclusion: string | null,
) {
  if (status !== "completed") return "WAITING";
  return conclusion === "success" ? "CHECKING" : "WORKFLOW_FAILED";
}

/** Extraction stricte d'une version publique, jamais depuis le nom d'une branche. */
export function publishedSha(
  headers: Record<string, string>,
  html: string,
): string | null {
  const header = headers["x-commit-sha"] ?? headers["x-build-sha"];
  if (header && /^[a-f0-9]{40}$/.test(header)) return header;
  const found: string[] = [];
  const parser = new Parser({
    onopentag(name, attrs) {
      if (
        name === "meta" &&
        ["git-commit", "commit-sha"].includes(attrs.name) &&
        /^[a-f0-9]{40}$/.test(attrs.content ?? "")
      )
        found.push(attrs.content);
    },
  });
  parser.end(html);
  return found.length && new Set(found).size === 1 ? found[0] : null;
}

export function seoDiffChecks(files: readonly string[]) {
  const categories = {
    routes: files.filter((f) =>
      /(?:app|pages)\/.*(?:page|route|index)\.[jt]sx?$/.test(f),
    ),
    metadata: files.filter((f) =>
      /(?:layout|head|sitemap|robots|metadata|hreflang|next\.config)/i.test(f),
    ),
    conversion: files.filter((f) =>
      /(?:contact|checkout|inscription|register|signup|devis|demo|pricing|tarif|form)/i.test(
        f,
      ),
    ),
    mobilePerformance: files.filter((f) => /\.(?:css|tsx|jsx)$/.test(f)),
  };
  return {
    ...categories,
    checksRequired: [
      "status",
      "canonical",
      "hreflang",
      "title",
      "h1",
      "robots",
      "redirects",
      ...(categories.conversion.length ? ["conversion-path"] : []),
      ...(categories.mobilePerformance.length
        ? ["mobile-layout", "performance"]
        : []),
    ],
  };
}

/**
 * Surveillance des workflows de publication de chaque site, même sans recommandation autopilote.
 * Une réussite CI sans version publique reste UNVERIFIED. Aucun rollback d'une publication manuelle.
 */
export async function watchSiteDeployments(
  now = new Date(),
): Promise<{ checked: number; errors: string[] }> {
  const result = { checked: 0, errors: [] as string[] };
  const sites = await prisma.site.findMany({
    where: { archivedAt: null },
    select: { id: true },
  });
  for (const site of sites) {
    try {
      const repo = await findSiteRepo(site.id);
      if (!repo?.defaultBranch) continue;
      const recent = await prisma.seoDeploymentObservation.findFirst({
        where: { siteId: site.id },
        orderBy: { updatedAt: "desc" },
      });
      if (recent && now.getTime() - recent.updatedAt.getTime() < INTERVAL)
        continue;
      const policy = await loadEffectivePolicy(site.id);
      const runs = await listRecentBranchRuns(repo.repo, repo.defaultBranch);
      const deployRuns = runs.filter((r) =>
        policy.deployWorkflow
          ? [r.name, r.path, r.path.split("/").pop()].some(
              (p) => p?.toLowerCase() === policy.deployWorkflow?.toLowerCase(),
            )
          : /deploy|d[ée]ploi|\bcd\b/i.test(r.name + " " + r.path),
      );
      // Le workflow le plus récent définit la version attendue. Les anciens restent consultables.
      const run = deployRuns.sort((a, b) => b.id - a.id)[0];
      if (!run) continue;
      if (
        recent &&
        ["VERIFIED", "REGRESSION", "WORKFLOW_FAILED"].includes(recent.state) &&
        recent.runId === String(run.id)
      ) {
        await prisma.seoDeploymentObservation.update({
          where: { id: recent.id },
          data: { nextCheckAt: new Date(now.getTime() + INTERVAL) },
        });
        continue;
      }
      const row = await prisma.seoDeploymentObservation.upsert({
        where: { siteId_runId: { siteId: site.id, runId: String(run.id) } },
        create: {
          siteId: site.id,
          repo: repo.repo,
          runId: String(run.id),
          runUrl: run.url,
          commitSha: run.sha,
        },
        update: {},
      });
      if (
        ["VERIFIED", "REGRESSION", "WORKFLOW_FAILED"].includes(row.state) ||
        row.nextCheckAt > now ||
        row.attempts >= 3
      )
        continue;
      const token = randomUUID();
      const acquired = await prisma.seoDeploymentObservation.updateMany({
        where: {
          id: row.id,
          OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
        },
        data: {
          leaseToken: token,
          leaseUntil: new Date(now.getTime() + 5 * 60_000),
        },
      });
      if (!acquired.count) continue;
      try {
        const paths = [...new Set(["/", ...policy.keyPages])].slice(0, 5);
        const snapshot = await captureSiteSnapshot(
          siteOrigin(repo.domain, false),
          paths,
          { now },
        );
        const stage = deploymentSourceState(run.status, run.conclusion);
        if (stage === "WAITING") {
          await prisma.seoDeploymentObservation.updateMany({
            where: { id: row.id, leaseToken: token },
            data: {
              baseline: row.baseline ?? JSON.stringify(snapshot),
              state: stage,
              nextCheckAt: new Date(now.getTime() + INTERVAL),
            },
          });
          continue;
        }
        const fetcher = createGuardedFetcher({
          domain: repo.domain,
          userAgent: "MissionControl-Deployment/1.0",
          defaultTimeoutMs: 10_000,
          defaultMaxBytes: 256_000,
        });
        const page = await fetcher.fetchFollow({
          url: `https://${repo.domain}/`,
          method: "GET",
        });
        const sha = publishedSha(
          page.response.headers,
          page.response.body.toString("utf8"),
        );
        const findings = row.baseline
          ? compareWithBaseline(
              JSON.parse(row.baseline) as SiteBaselineSnapshot,
              snapshot,
            )
          : [];
        const previous = await prisma.seoDeploymentObservation.findFirst({
          where: {
            siteId: site.id,
            runId: { not: row.runId },
            state: "VERIFIED",
          },
          orderBy: { createdAt: "desc" },
        });
        const files = previous
          ? await comparePublishedFiles(repo.repo, previous.commitSha, run.sha)
          : [];
        const diffChecks = seoDiffChecks(files);
        const unhealthy =
          snapshot.pages.some(
            (p) => p.status === null || p.status >= 400 || p.noindex,
          ) ||
          snapshot.robots.disallowAll ||
          findings.some((f) => !f.ok);
        const state =
          stage === "WORKFLOW_FAILED"
            ? stage
            : unhealthy
              ? "REGRESSION"
              : sha === run.sha
                ? "VERIFIED"
                : "UNVERIFIED";
        if (state === "VERIFIED" && (!previous || previous.commitSha !== run.sha)) {
          const recommendations = await prisma.seoRecommendation.findMany({
            where: { siteId: site.id, pageUrl: { not: null }, autopilotState: { mergeCommitSha: run.sha } },
            select: { pageUrl: true }, take: 30,
          });
          // URLs configured as strategic or explicitly attached to this commit.
          // Arbitrary source filenames are never guessed into public routes.
          await markWatchedPagesChanged(site.id, [...paths, ...recommendations.flatMap((rec) => rec.pageUrl ? [rec.pageUrl] : [])], `DEPLOYMENT:${run.sha}`, now);
        }
        await prisma.seoDeploymentObservation.updateMany({
          where: { id: row.id, leaseToken: token },
          data: {
            state,
            checkedAt: now,
            attempts: { increment: 1 },
            nextCheckAt: new Date(now.getTime() + INTERVAL),
            report: JSON.stringify({
              shaExpected: run.sha,
              shaObserved: sha,
              findings,
              snapshot,
              diffChecks,
              verifiedScope:
                "Version publiée et contrôles HTML des pages ciblées",
              pendingChecks: diffChecks.checksRequired.filter((check) =>
                [
                  "mobile-layout",
                  "performance",
                  "conversion-path",
                  "hreflang",
                ].includes(check),
              ),
              diffBaseline: previous?.commitSha ?? null,
              limitation: sha
                ? null
                : "Le site doit exposer x-commit-sha, x-build-sha ou une meta commit-sha pour attester la version.",
            }),
          },
        });
        if (state !== "WORKFLOW_FAILED" && row.attempts === 0) {
          await enqueueCollection({
            siteId: site.id,
            kind: "PAGE_PROBE",
            payload: { urls: paths, renderJavaScript: true },
          });
          await enqueueCollection({ siteId: site.id, kind: "SPEED" });
        }
        result.checked++;
      } finally {
        await prisma.seoDeploymentObservation.updateMany({
          where: { id: row.id, leaseToken: token },
          data: { leaseToken: null, leaseUntil: null },
        });
      }
    } catch (error) {
      result.errors.push(
        maskSecrets(error instanceof Error ? error.message : String(error)),
      );
    }
  }
  return result;
}
