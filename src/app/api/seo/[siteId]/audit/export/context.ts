/**
 * Contexte commun des routes d'export : audit lisible (dernier réussi ou `?audit=`) et domaine du site pour le nom de fichier.
 * Erreurs du moteur conservées : 404 site ou audit inconnu, 409 audit non terminé ou purgé.
 */
import { prisma } from "@/lib/db";
import { resolveReadableAudit, textParam } from "@/lib/seo/audit/score-route";

export type ExportContext = { auditId: string | null; domain: string };

export async function resolveExportContext(siteId: string, sp: URLSearchParams): Promise<ExportContext> {
  const audit = await resolveReadableAudit(siteId, textParam(sp, "audit")); // vérifie aussi que le site existe (404)
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { domain: true } });
  return { auditId: audit?.id ?? null, domain: site?.domain ?? "" };
}
