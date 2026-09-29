import { requireIngestToken } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { apiHandler, readJson } from "@/lib/http";
import { openclawIngestSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/**
 * Webhook entrant d'OpenClaw / du VPS  (Authorization: Bearer <INGEST_TOKEN>)
 *
 *  Tâche  : {"type":"task","externalId":"cron-42","name":"Sauvegarde DB","kind":"cron","status":"RUNNING"}
 *           → renvoyer le même externalId avec status SUCCESS/ERROR met la tâche à jour.
 *  Santé  : {"type":"heartbeat","status":"ONLINE","cpuPercent":12,"memPercent":41,"diskPercent":63}
 *           → à envoyer toutes les 1-2 min ; sans battement récent le dashboard affiche « Hors ligne ».
 */
export const POST = apiHandler(async (req: Request) => {
  requireIngestToken(req);
  const body = openclawIngestSchema.parse(await readJson(req));

  if (body.type === "heartbeat") {
    await prisma.systemHeartbeat.create({
      data: {
        source: body.source ?? "openclaw",
        status: body.status,
        cpuPercent: body.cpuPercent,
        memPercent: body.memPercent,
        diskPercent: body.diskPercent,
        message: body.message,
      },
    });
    // On ne garde que 7 jours de battements : la table reste minuscule.
    await prisma.systemHeartbeat.deleteMany({ where: { receivedAt: { lt: new Date(Date.now() - 7 * 86_400_000) } } });
    return Response.json({ ok: true });
  }

  const { externalId, status } = body;
  const data = {
    name: body.name,
    kind: body.kind ?? "task",
    status,
    message: body.message,
    logTail: body.logTail,
    exitCode: body.exitCode,
    durationMs: body.durationMs,
    // Une tâche qui démarre (ou se termine) sans date explicite est datée de maintenant.
    startedAt: body.startedAt ?? (status === "RUNNING" ? new Date() : undefined),
    finishedAt: body.finishedAt ?? (status === "SUCCESS" || status === "ERROR" ? new Date() : undefined),
  };
  const task = externalId
    ? await prisma.openClawTask.upsert({ where: { externalId }, create: { externalId, ...data }, update: data })
    : await prisma.openClawTask.create({ data });
  return Response.json({ ok: true, id: task.id }, { status: 201 });
});
