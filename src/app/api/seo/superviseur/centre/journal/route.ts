import { prisma } from "@/lib/db";
import { synchroniserExecutions } from "@/lib/seo/superviseur/centre/journal-executions";
import { journalQuerySchema } from "@/lib/seo/superviseur/centre/schemas";
import type { CentreExecutionDto, CentreJournalReponse } from "@/lib/seo/superviseur/centre/types";
import { json, superviseurHandler } from "@/lib/seo/superviseur/executeurs/http";

export const dynamic = "force-dynamic";

/** Dernières exécutions lancées depuis le centre, de la plus récente à la plus ancienne : `?siteId=&limit=` (50 par défaut, 200 au plus). */
export const GET = superviseurHandler(async (req: Request) => {
  const params = new URL(req.url).searchParams;
  const q = journalQuerySchema.parse({ siteId: params.get("siteId") ?? undefined, limit: params.get("limit") ?? undefined });
  // Les travaux de fond (passage, audit, rapport…) ne sont clos qu'au passage de l'automatisation (toutes les 5 min, et jamais si elle
  // est coupée) : on aligne les lignes EN_FILE / EN_COURS sur l'état réel des runs avant de répondre. Un échec ne bloque pas la lecture.
  await synchroniserExecutions({ ...(q.siteId ? { siteIds: [q.siteId] } : {}), limite: 200 }).catch((err) =>
    console.error("[centre] journal : synchronisation impossible :", err instanceof Error ? err.message : "inconnue"),
  );
  const rows = await prisma.seoCentreExecution.findMany({
    where: q.siteId ? { siteId: q.siteId } : {},
    orderBy: { startedAt: "desc" },
    take: q.limit ?? 50,
  });
  const executions = rows.map(
    (r): CentreExecutionDto => ({
      id: r.id,
      siteId: r.siteId,
      actionId: r.actionId,
      trigger: r.trigger as CentreExecutionDto["trigger"],
      status: r.status as CentreExecutionDto["status"],
      refId: r.refId,
      costUsd: r.costUsd,
      message: r.message,
      attempt: r.attempt,
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
    }),
  );
  return json({ executions } satisfies CentreJournalReponse);
});
