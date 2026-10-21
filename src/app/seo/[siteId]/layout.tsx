import { notFound } from "next/navigation";
import { SiteHeader } from "@/components/seo/shell/site-header";
import type { SwitcherSite } from "@/components/seo/shell/site-switcher";
import { prisma } from "@/lib/db";

export default async function SiteLayout({ children, params }: LayoutProps<"/seo/[siteId]">) {
  const { siteId } = await params;
  const [site, others] = await Promise.all([
    prisma.site.findUnique({ where: { id: siteId }, select: { id: true, name: true, domain: true, archivedAt: true } }),
    prisma.site.findMany({ where: { archivedAt: null }, select: { id: true, name: true, domain: true }, orderBy: { name: "asc" } }),
  ]);
  if (!site) notFound();

  const current: SwitcherSite = { id: site.id, name: site.name, domain: site.domain, archived: site.archivedAt !== null };
  const sites: SwitcherSite[] = others.map((s) => ({ ...s, archived: false }));
  // Un site archivé doit rester sélectionnable dans la liste.
  if (current.archived) {
    sites.push(current);
    sites.sort((a, b) => a.name.localeCompare(b.name, "fr"));
  }

  return (
    <>
      <SiteHeader site={current} sites={sites} />
      {children}
    </>
  );
}
