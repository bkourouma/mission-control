import { prisma } from "@/lib/db";
import { redactSecrets } from "@/lib/claude-run-events";
import type { PublicationBlockersReport } from "@/lib/seo/publication/types";
import type { ActionRun } from "@/lib/seo/superviseur/journal";
import type { Recommendation } from "@/lib/seo/superviseur/types";
import type { AuteurFusion } from "@/lib/seo/superviseur/fusion-auteur";
import type { ActionRunDto, FusionDto, RecommendationDto, SiteRefDto } from "@/components/seo/superviseur/types";

/** Conversions vers les DTO JSON de l'écran (dates en texte ISO, site joint, secrets masqués à la lecture). */

interface SiteRow {
  id: string;
  name: string;
  domain: string;
  archivedAt: Date | null;
}

const SITE_SELECT = { id: true, name: true, domain: true, archivedAt: true } as const;

export const toSiteRef = (s: SiteRow): SiteRefDto => ({ id: s.id, name: s.name, domain: s.domain, archived: s.archivedAt !== null });

/** Tous les sites (archivés compris), triés par nom. */
export async function listSiteRefs(): Promise<SiteRefDto[]> {
  const rows = await prisma.site.findMany({ select: SITE_SELECT, orderBy: { name: "asc" } });
  return rows.map(toSiteRef);
}

export function toRecommendationDto(r: Recommendation, sites: ReadonlyMap<string, SiteRefDto>): RecommendationDto {
  return {
    ...r,
    lastError: r.lastError === null || r.lastError === undefined ? r.lastError : redactSecrets(r.lastError),
    dismissReason: r.dismissReason === null || r.dismissReason === undefined ? r.dismissReason : redactSecrets(r.dismissReason),
    integrationBranch: r.integrationBranch ?? null,
    firstSeenAt: r.firstSeenAt.toISOString(),
    lastSeenAt: r.lastSeenAt.toISOString(),
    decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    site: sites.get(r.siteId) ?? null,
  };
}

/** Variante pour une seule recommandation : va chercher son site. */
export async function toRecommendationDtoAvecSite(r: Recommendation): Promise<RecommendationDto> {
  const row = await prisma.site.findUnique({ where: { id: r.siteId }, select: SITE_SELECT });
  return toRecommendationDto(r, new Map(row ? [[row.id, toSiteRef(row)]] : []));
}

/** Enrichit un DTO de recommandation avec l'état du garde-fou technique avant fusion (PR de code). */
export function withPublicationGate(dto: RecommendationDto, gate: PublicationBlockersReport | null): RecommendationDto {
  if (!gate) return dto;
  return {
    ...dto,
    publicationGate: gate,
    publicationBlockers: gate.blockers,
    publicationWarnings: gate.warnings,
  };
}

export function toActionRunDto(r: ActionRun): ActionRunDto {
  return {
    id: r.id,
    recommendationId: r.recommendationId,
    kind: r.kind,
    status: r.status,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
    log: redactSecrets(r.log),
    costUsd: r.costUsd,
  };
}

const FUSION_TEXTE_MAX = 60;
const borne = (t: string): string => redactSecrets(t).slice(0, FUSION_TEXTE_MAX);

/** Auteur de la fusion en DTO : date en ISO, login (et libellé qui le contient) masqués puis bornés à 60 caractères. */
export function toFusionDto(auteur: AuteurFusion | null): FusionDto | null {
  if (!auteur) return null;
  const login = auteur.login === null ? null : borne(auteur.login);
  return {
    origine: auteur.origine,
    // Le libellé de l'origine GITHUB embarque le login : il est donc borné plus largement (texte fixe + login borné).
    libelle: redactSecrets(auteur.libelle).slice(0, FUSION_TEXTE_MAX + 80),
    login,
    le: auteur.le ? auteur.le.toISOString() : null,
    commit: auteur.commit,
  };
}
