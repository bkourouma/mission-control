import { prisma } from "@/lib/db";
import { keywordSiteKey } from "../site-keywords";
import type { QualificationDiscovery, SiteDiscoveryInput } from "./qualification-discovery";

/** Only fill absent associations, in one transaction; user declarations and competing links win. */
export async function reconcileDiscoveredConfiguration(site: SiteDiscoveryInput, discovery: QualificationDiscovery) {
  const selected = discovery.selected;
  const hasRepository = selected.repository && discovery.observations.some(o => o.kind === "REPOSITORY" && o.value === selected.repository && o.state === "CONFIRMED");
  const hasAnalytics = (!site.gscProperty && selected.gscProperty) || (!site.ga4PropertyId && selected.ga4PropertyId) || (!site.umamiWebsiteId && selected.umamiWebsiteId);
  if (!hasRepository && !hasAnalytics) return [];
  return prisma.$transaction(async tx => {
    const current = await tx.site.findUnique({ where: { id: site.id } });
    if (!current || current.archivedAt || current.domain !== site.domain) return ["SITE_CHANGED_DURING_DISCOVERY"];
    const changed: string[] = [];
    const data: { gscProperty?: string; ga4PropertyId?: string; umamiWebsiteId?: string } = {};
    for (const [field, kind] of [["gscProperty", "GSC"], ["ga4PropertyId", "GA4"], ["umamiWebsiteId", "UMAMI"]] as const) {
      const value = selected[field];
      if (current[field] || !value || !discovery.observations.some(o => o.kind === kind && o.value === value && o.state === "CONFIRMED")) continue;
      if (field === "umamiWebsiteId" && await tx.site.findFirst({ where: { umamiWebsiteId: value, id: { not: current.id } }, select: { id: true } })) continue;
      data[field] = value;
      changed.push(field);
    }
    const oldKey = keywordSiteKey(current);
    const newKey = data.umamiWebsiteId ?? oldKey;
    if (newKey !== oldKey) {
      // A second existing repository association makes changing the legacy key ambiguous.
      const target = await tx.projectRepo.findUnique({ where: { siteId: newKey } });
      if (target) { delete data.umamiWebsiteId; changed.splice(changed.indexOf("umamiWebsiteId"), 1); }
      else await tx.projectRepo.updateMany({ where: { siteId: oldKey }, data: { siteId: newKey } });
    }
    if (Object.keys(data).length) await tx.site.update({ where: { id: current.id }, data });
    const siteKey = data.umamiWebsiteId ?? oldKey;
    if (!hasRepository || await tx.projectRepo.findUnique({ where: { siteId: siteKey } })) return changed;
    const repo = await tx.projectRepo.findUnique({ where: { fullName: selected.repository! } });
    if (repo?.siteId && repo.siteId !== siteKey) return [...changed, "REPOSITORY_ALREADY_LINKED_ELSEWHERE"];
    if (repo) {
      const attached = await tx.projectRepo.updateMany({ where: { id: repo.id, siteId: null }, data: { siteId: siteKey, ...(!repo.defaultBranch && discovery.repositoryProof ? { defaultBranch: discovery.repositoryProof.branch } : {}) } });
      if (attached.count) changed.push("repository");
      return changed;
    }
    // A strongly proved repository may initialise its minimal dashboard project.
    // This creates no server, subscription, credentials or production deployment.
    await tx.project.create({ data: { name: current.name, description: `Découvert par qualification : domaine ${current.domain}, dépôt ${selected.repository}, SHA public ${discovery.page?.publishedSha}.`, repos: { create: { fullName: selected.repository!, siteId: siteKey, defaultBranch: discovery.repositoryProof?.branch ?? null, lastCommitSha: discovery.repositoryProof?.headSha ?? null } } } });
    changed.push("project", "repository");
    return changed;
  });
}
