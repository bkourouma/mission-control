import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { keywordSiteKey } from "../site-keywords";
import { githubToken } from "../superviseur/github";
import {
  testConnection,
  testWordPressPublicationConnection,
} from "../wordpress/service";

export const READINESS_TTL_MS = 7 * 86400_000;
type JsonObject = Record<string, unknown>;
export interface QualificationDeps {
  fetch?: typeof fetch;
  token?: string | null;
  now?: Date;
}

function object(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

/** Les noms de sondes ou d'installation ne prouvent pas qu'une suite de tests a été exécutée. */
export function isExecutedTestStep(name: string): boolean {
  const normalized = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  if (
    /^(?:install|setup|set up|cache|restore|download|installer|installation|preparer|preparation)\b/.test(
      normalized,
    )
  )
    return false;
  if (
    /(?:^|[:\s])(?:install|setup|prepare|cache|download)(?:[:\s]|$)|\s(?:--(?:version|help|list)|list)(?:\s|$)/.test(
      normalized,
    )
  )
    return false;

  // Noms générés par GitHub pour des commandes explicites, avec leur script ou leur lanceur de tests.
  const packageScript =
    /^(?:run )?(?:npm|pnpm|yarn|bun) (?:run )?test(?::[a-z0-9:_-]+)?(?:\s|$)/;
  const runner =
    /^(?:run )?(?:(?:npx|bunx) |(?:pnpm|yarn) exec )?(?:vitest|jest|mocha|pytest|phpunit)(?:\s|$)/;
  const browserRunner =
    /^(?:run )?(?:(?:npx|bunx) |(?:pnpm|yarn) exec )?(?:playwright test|cypress run)(?:\s|$)/;
  const nodeTests = /^(?:run )?node\b.*\s--test(?:\s|=|$)/;
  if (
    packageScript.test(normalized) ||
    runner.test(normalized) ||
    browserRunner.test(normalized) ||
    nodeTests.test(normalized)
  )
    return true;

  // Libellés explicites de suites unitaires/intégration, en français et en anglais.
  return /^(?:(?:run|execute|launch|executer(?: les)?|lancer(?: les)?) )?(?:(?:unit|integration|e2e|end-to-end) )?tests?(?: (?:unitaires?|d['’]integration|integration|de bout en bout|e2e|fonctionnels?|suite))?$/.test(
    normalized,
  );
}

export async function getSiteReadiness(siteId: string) {
  return prisma.seoSiteReadiness.findUnique({ where: { siteId } });
}

/** Lecture bornée de la chaîne existante; aucun workflow de production n'est déclenché pour un essai. */
export async function refreshSiteReadiness(
  siteId: string,
  deps: QualificationDeps = {},
) {
  const site = await prisma.site.findUnique({ where: { id: siteId } });
  if (!site || site.archivedAt)
    throw new HttpError(409, "Site absent ou archivé");
  const now = deps.now ?? new Date();
  const repo = await prisma.projectRepo.findFirst({
    where: { siteId: keywordSiteKey(site) },
  });
  const wordpress = await prisma.seoWordPressConnection.findUnique({
    where: { siteId },
  });
  const syncs = await prisma.seoSyncRun.findMany({
    where: {
      siteId,
      status: "SUCCESS",
      finishedAt: { gte: new Date(now.getTime() - 7 * 86400_000), lte: now },
    },
    orderBy: { finishedAt: "desc" },
    take: 20,
    select: { source: true, finishedAt: true },
  });
  const blockers: string[] = [];
  let technology = wordpress ? "WORDPRESS" : "UNKNOWN";
  let headSha: string | null = null;
  let chainSha: string | null = null;
  let chainVerifiedAt: Date | null = null;
  let scripts: JsonObject = {};
  let workflows: Array<{ name: string; path: string }> = [];
  let wordpressOk = false;
  if (wordpress) {
    const result = await testConnection(siteId, {});
    wordpressOk =
      result.ok &&
      result.canEditPosts === true &&
      (await testWordPressPublicationConnection(siteId));
    if (!wordpressOk)
      blockers.push(
        "Connexion WordPress non vérifiée ou droits edit_posts/publish_posts absents",
      );
  }
  if (repo) {
    const token = deps.token === undefined ? githubToken() : deps.token;
    if (!token) blockers.push("Jeton GitHub de lecture absent");
    else {
      async function read(path: string, optional = false): Promise<unknown> {
        const response = await (deps.fetch ?? fetch)(
          `https://api.github.com/repos/${repo!.fullName}${path ? `/${path}` : ""}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: "application/vnd.github+json",
            },
            redirect: "error",
            signal: AbortSignal.timeout(15_000),
          },
        );
        if (optional && response.status === 404) return {};
        if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`);
        const text = await response.text();
        if (text.length > 1_000_000)
          throw new Error("Réponse GitHub trop volumineuse");
        return JSON.parse(text);
      }
      try {
        const metadata = object(await read(""));
        const branch = String(metadata.default_branch ?? "main");
        const ref = object(await read(`commits/${encodeURIComponent(branch)}`));
        headSha = typeof ref.sha === "string" ? ref.sha : null;
        if (!headSha || !/^[a-f0-9]{40}$/.test(headSha))
          throw new Error("SHA courant illisible");
        const packageFile = object(
          await read(
            `contents/package.json?ref=${encodeURIComponent(branch)}`,
            true,
          ),
        );
        if (typeof packageFile.content === "string") {
          const pkg = object(
            JSON.parse(
              Buffer.from(packageFile.content, "base64").toString("utf8"),
            ),
          );
          scripts = object(pkg.scripts);
          const dependencies = {
            ...object(pkg.dependencies),
            ...object(pkg.devDependencies),
          };
          technology = dependencies.next
            ? "NEXTJS"
            : dependencies.react
              ? "REACT"
              : "NODE";
        }
        const workflowData = object(
          await read("actions/workflows?per_page=100"),
        );
        workflows = (
          Array.isArray(workflowData.workflows) ? workflowData.workflows : []
        ).map((item) => {
          const value = object(item);
          return {
            name: String(value.name ?? ""),
            path: String(value.path ?? ""),
          };
        });
        const runData = object(
          await read(
            `actions/runs?branch=${encodeURIComponent(branch)}&head_sha=${headSha}&per_page=100`,
          ),
        );
        const runs = (
          Array.isArray(runData.workflow_runs) ? runData.workflow_runs : []
        ).map(object);
        const latestByWorkflow = new Map<string, JsonObject>();
        for (const run of runs.filter((run) => run.head_sha === headSha)) {
          const key = String(run.workflow_id ?? run.path ?? run.name);
          const previous = latestByWorkflow.get(key);
          if (!previous || Number(run.id) > Number(previous.id))
            latestByWorkflow.set(key, run);
        }
        let tested = false;
        let deployed = false;
        const chainTimes: number[] = [];
        const relevant = [...latestByWorkflow.values()].filter((run) =>
          /(?:^ci$|ci.?cd|check|test|quality|build|lint|security|deploy|d[eé]ploi)/i.test(
            String(run.name),
          ),
        );
        const unsafe =
          runs.length >= 100 ||
          relevant.some((run) => run.conclusion !== "success");
        if (!unsafe)
          for (const run of relevant.slice(0, 10)) {
            if (typeof run.id !== "number") continue;
            const jobsData = object(
              await read(`actions/runs/${run.id}/jobs?per_page=100`),
            );
            const jobs = (
              Array.isArray(jobsData.jobs) ? jobsData.jobs : []
            ).map(object);
            const successfulSteps = jobs
              .filter((job) => job.conclusion === "success")
              .flatMap((job) =>
                (Array.isArray(job.steps) ? job.steps : []).map(object),
              )
              .filter((step) => step.conclusion === "success");
            tested ||= successfulSteps.some((step) =>
              isExecutedTestStep(String(step.name)),
            );
            deployed ||=
              jobs.some(
                (job) =>
                  job.conclusion === "success" &&
                  /deploy|d[eé]ploi/i.test(String(job.name)),
              ) || /deploy|d[eé]ploi/i.test(String(run.name));
            const timestamp = Date.parse(String(run.updated_at));
            if (Number.isFinite(timestamp)) chainTimes.push(timestamp);
          }
        if (!unsafe && tested && deployed && chainTimes.length) {
          chainSha = headSha;
          chainVerifiedAt = new Date(Math.max(...chainTimes));
        }
        if (!scripts.build) blockers.push("Script build non détecté");
        if (
          !Object.keys(scripts).some(
            (script) => script === "test" || script.startsWith("test:"),
          )
        )
          blockers.push("Script test non détecté");
        if (!workflows.length) blockers.push("Aucun workflow CI détecté");
        if (!chainSha)
          blockers.push(
            "Chaîne CI/déploiement réussie non observée sur le SHA courant",
          );
      } catch {
        blockers.push(
          "Lecture GitHub impossible : vérifier accès au dépôt et quotas",
        );
      }
    }
  } else if (!wordpress) blockers.push("Aucun dépôt GitHub ni CMS relié");
  if (!site.gscProperty && !site.ga4PropertyId && !site.umamiWebsiteId)
    blockers.push("Aucune connexion analytique configurée");
  const data = {
    checkedAt: now,
    repository: repo?.fullName ?? null,
    headSha,
    technology,
    languages: JSON.stringify([site.language]),
    connections: JSON.stringify({
      gsc: {
        configured: Boolean(site.gscProperty),
        verified: syncs.some((sync) => sync.source === "GSC"),
        lastSuccessAt:
          syncs
            .find((sync) => sync.source === "GSC")
            ?.finishedAt?.toISOString() ?? null,
      },
      ga4: {
        configured: Boolean(site.ga4PropertyId),
        verified: syncs.some((sync) => sync.source === "GA4"),
        lastSuccessAt:
          syncs
            .find((sync) => sync.source === "GA4")
            ?.finishedAt?.toISOString() ?? null,
      },
      umami: {
        configured: Boolean(site.umamiWebsiteId),
        verified: null,
        reason: "L'association seule ne prouve pas la réception de visites",
      },
      wordpress: wordpressOk,
    }),
    scripts: JSON.stringify(scripts),
    workflows: JSON.stringify(workflows),
    blockers: JSON.stringify(blockers),
    chainSha,
    chainVerifiedAt,
  };
  return prisma.seoSiteReadiness.upsert({
    where: { siteId },
    create: { siteId, ...data },
    update: data,
  });
}

/** Une qualification gratuite par passage, traitée par les mêmes baux persistants que les collectes. */
export async function refreshSiteReadinessTick(now = new Date()) {
  const sites = await prisma.site.findMany({
    where: { archivedAt: null },
    orderBy: { id: "asc" },
    select: { id: true },
  });
  if (!sites.length) return { scheduled: 0 };
  const rows = await prisma.seoSiteReadiness.findMany({
    where: { siteId: { in: sites.map((site) => site.id) } },
    select: { siteId: true, checkedAt: true },
  });
  const checked = new Map(
    rows.map((row) => [row.siteId, row.checkedAt.getTime()]),
  );
  const candidate = sites
    .filter(
      (site) => now.getTime() - (checked.get(site.id) ?? 0) > 6 * 3600_000,
    )
    .sort((a, b) => (checked.get(a.id) ?? 0) - (checked.get(b.id) ?? 0))[0];
  if (!candidate) return { scheduled: 0 };
  const { enqueueCollection } = await import("./queue");
  await enqueueCollection(
    { siteId: candidate.id, kind: "SITE_QUALIFICATION" },
    prisma,
    now,
  );
  return { scheduled: 1, siteId: candidate.id };
}
