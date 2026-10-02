import { requireIngestToken } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { apiHandler, readJson } from "@/lib/http";
import { matchReported } from "@/lib/repos";
import { repoIngestSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/**
 * Suivi des dépôts GitHub par OpenClaw  (Authorization: Bearer <INGEST_TOKEN>)
 *
 *  GET  → la liste des dépôts à relever : {"repos":["bkourouma/immotopia", …]}
 *         (projets non terminés uniquement — la liste se gère dans l'interface, pas dans le script)
 *  POST → l'état relevé, pour un ou plusieurs dépôts :
 *         {"repos":[{"fullName":"bkourouma/immotopia","defaultBranch":"main",
 *                    "lastCommit":{"sha":"a1b2c3d","message":"Corrige le login","author":"Baba","date":"2026-10-01T09:30:00Z"},
 *                    "commits7d":12,"openPrs":2,"ci":{"status":"SUCCESS","url":"https://github.com/…/actions/runs/1"}}]}
 *         Champ absent = inchangé ; null = inconnu. Un dépôt qui n'est relié à aucun projet est ignoré
 *         et listé dans `unmatched` (jamais créé automatiquement).
 */
export const GET = apiHandler(async (req: Request) => {
  requireIngestToken(req);
  const repos = await prisma.projectRepo.findMany({ where: { project: { status: { not: "DONE" } } }, select: { fullName: true }, orderBy: { fullName: "asc" } });
  return Response.json({ repos: repos.map((r) => r.fullName) });
});

export const POST = apiHandler(async (req: Request) => {
  requireIngestToken(req);
  const { repos: reports } = repoIngestSchema.parse(await readJson(req));

  const tracked = await prisma.projectRepo.findMany({ select: { id: true, fullName: true } });
  const { matched, unmatched } = matchReported(tracked, reports);

  const now = new Date();
  await prisma.$transaction(
    matched.map(({ repo, report: r }) =>
      prisma.projectRepo.update({
        where: { id: repo.id },
        data: {
          syncedAt: now,
          defaultBranch: r.defaultBranch,
          commits7d: r.commits7d,
          openPrs: r.openPrs,
          // `undefined` = on ne touche à rien ; `null` = on efface (état inconnu).
          ...(r.lastCommit === undefined
            ? {}
            : {
                lastCommitSha: r.lastCommit?.sha ?? null,
                lastCommitMessage: r.lastCommit?.message ?? null,
                lastCommitAuthor: r.lastCommit?.author ?? null,
                lastCommitAt: r.lastCommit?.date ?? null,
              }),
          ...(r.ci === undefined ? {} : { ciStatus: r.ci?.status ?? null, ciUrl: r.ci?.url ?? null }),
        },
      }),
    ),
  );
  return Response.json({ ok: true, updated: matched.length, unmatched });
});
