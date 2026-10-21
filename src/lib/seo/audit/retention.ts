import { prisma } from "@/lib/db";

/**
 * Rétention des audits d'un site : au-delà des `KEEP_AUDITS` derniers audits réussis, les pages, liens et problèmes sont supprimés
 * (la ligne `SiteAudit`, son score, ses compteurs et ses `siteFacts` restent, `detailsPurgedAt` renseigné). Un audit échoué ou
 * annulé depuis plus de `FAILED_RETENTION_DAYS` jours perd aussi ses données. Les mesures PageSpeed ne sont pas touchées.
 *
 * La suppression se fait par petits lots, hors transaction longue, en cédant la main à la boucle d'événements entre deux lots
 * (même esprit que purge.ts). Les liens et les problèmes partent AVANT les pages : supprimer d'abord les pages déclencherait une
 * cascade par page (voir « Index des clés étrangères » dans docs/ARCHITECTURE.md). `detailsPurgedAt` n'est posé qu'à la fin de la
 * purge de l'audit : une purge interrompue est reprise au passage suivant.
 */

/** Nombre d'audits réussis dont le détail est conservé, par site. */
export const KEEP_AUDITS = 10;
/** Âge (jours) au-delà duquel le détail d'un audit échoué ou annulé est supprimé. */
export const FAILED_RETENTION_DAYS = 7;
/** Lignes supprimées par lot (défaut). */
export const RETENTION_BATCH_SIZE = 1_000;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface RetentionOptions {
  keep?: number;
  batchSize?: number;
  now?: Date;
}

export interface RetentionResult {
  purgedAudits: number;
  deleted: { links: number; issues: number; pages: number };
}

const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Supprime par lots les lignes d'un audit dans une table de la liste fermée ; renvoie le nombre de lignes supprimées. */
async function deleteInBatches(table: "AuditLink" | "AuditIssue" | "AuditPage", auditId: string, batchSize: number): Promise<number> {
  let total = 0;
  for (;;) {
    let n: number;
    // Nom de table issu de la liste fermée ci-dessus (littéral dans la requête) ; identifiant d'audit et taille de lot en paramètres.
    if (table === "AuditLink") {
      n = await prisma.$executeRaw`DELETE FROM "AuditLink" WHERE id IN (SELECT id FROM "AuditLink" WHERE auditId = ${auditId} LIMIT ${batchSize})`;
    } else if (table === "AuditIssue") {
      n = await prisma.$executeRaw`DELETE FROM "AuditIssue" WHERE id IN (SELECT id FROM "AuditIssue" WHERE auditId = ${auditId} LIMIT ${batchSize})`;
    } else {
      n = await prisma.$executeRaw`DELETE FROM "AuditPage" WHERE id IN (SELECT id FROM "AuditPage" WHERE auditId = ${auditId} LIMIT ${batchSize})`;
    }
    if (n === 0) return total;
    total += n;
    await yieldToEventLoop();
  }
}

export async function applyRetention(siteId: string, opts: RetentionOptions = {}): Promise<RetentionResult> {
  const keep = Math.max(0, Math.floor(opts.keep ?? KEEP_AUDITS));
  const batchSize = Math.max(1, Math.floor(opts.batchSize ?? RETENTION_BATCH_SIZE));
  const now = opts.now ?? new Date();
  const limit = now.getTime() - FAILED_RETENTION_DAYS * DAY_MS;

  // Audits réussis, du plus récent au plus ancien (début, à défaut mise en file). Les déjà purgés comptent dans le classement.
  const successes = await prisma.siteAudit.findMany({
    where: { siteId, status: "SUCCESS" },
    select: { id: true, startedAt: true, queuedAt: true, detailsPurgedAt: true },
  });
  successes.sort((a, b) => (b.startedAt ?? b.queuedAt).getTime() - (a.startedAt ?? a.queuedAt).getTime());
  const oldSuccess = successes.slice(keep).filter((a) => a.detailsPurgedAt === null);

  // Audits échoués ou annulés trop vieux (date de fin, à défaut de début, à défaut de mise en file).
  const failures = await prisma.siteAudit.findMany({
    where: { siteId, status: { in: ["FAILED", "CANCELED"] }, detailsPurgedAt: null },
    select: { id: true, finishedAt: true, startedAt: true, queuedAt: true },
  });
  const oldFailures = failures.filter((a) => (a.finishedAt ?? a.startedAt ?? a.queuedAt).getTime() < limit);

  const result: RetentionResult = { purgedAudits: 0, deleted: { links: 0, issues: 0, pages: 0 } };
  for (const audit of [...oldSuccess, ...oldFailures]) {
    result.deleted.links += await deleteInBatches("AuditLink", audit.id, batchSize);
    result.deleted.issues += await deleteInBatches("AuditIssue", audit.id, batchSize);
    result.deleted.pages += await deleteInBatches("AuditPage", audit.id, batchSize);
    // Marqueur posé en dernier ; la condition évite d'écraser une purge concurrente déjà terminée.
    await prisma.siteAudit.updateMany({ where: { id: audit.id, detailsPurgedAt: null }, data: { detailsPurgedAt: now } });
    result.purgedAudits++;
  }
  return result;
}
