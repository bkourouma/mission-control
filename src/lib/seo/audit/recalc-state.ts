/**
 * État « recalcul en cours » d'un audit : une réévaluation des contrôles est demandée (`reevaluateRequestedAt` non nul)
 * et le worker ne l'a pas encore traitée. Lecture légère, réutilisée par la route `audit/recalcul` et les pages serveur.
 *
 * Mêmes règles que `resolveReadableAudit` (score-route.ts) : par défaut le dernier audit SUCCESS non purgé du site
 * (faux s'il n'y en a pas) ; un `audit` d'un autre site ou inconnu donne 404 ; un audit non terminé ou purgé, 409 ;
 * site inconnu, 404.
 */
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";

/**
 * Une seule requête Prisma, partie du site : le site inconnu se détecte sans lecture supplémentaire, et la relation
 * `audits` borne d'office la recherche à ce site (un audit d'un autre site ressort donc vide, comme un audit inconnu).
 */
export async function readRecalculating(siteId: string, auditId?: string): Promise<boolean> {
  const select = { status: true, detailsPurgedAt: true, reevaluateRequestedAt: true } as const;
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: {
      id: true,
      audits: auditId
        ? { where: { id: auditId }, select, take: 1 }
        : { where: { status: "SUCCESS", detailsPurgedAt: null }, orderBy: [{ startedAt: "desc" }, { id: "desc" }], select, take: 1 },
    },
  });
  if (!site) throw notFound("Site");
  const row = site.audits[0];
  if (!row) {
    if (auditId) throw notFound("Audit");
    return false;
  }
  if (row.status !== "SUCCESS") throw new HttpError(409, "Cet audit n'est pas terminé : ses résultats ne sont pas encore disponibles.");
  if (row.detailsPurgedAt) throw new HttpError(409, "Le détail de cet audit n'est plus conservé (seuls son score et ses compteurs le sont).");
  return row.reevaluateRequestedAt !== null;
}
