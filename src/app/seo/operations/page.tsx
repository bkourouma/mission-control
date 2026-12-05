import { prisma } from "@/lib/db";
import { OperationsScreen } from "@/components/seo/operations/screen";
export const dynamic = "force-dynamic";
export const metadata = { title: "Opérations SEO" };
export default async function OperationsPage({ searchParams }: PageProps<"/seo/operations">) {
  const [sites, search] = await Promise.all([
    prisma.site.findMany({
      where: { archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    searchParams,
  ]);
  // « ?site=<id> » (liens « Voir le détail de l'indexation ») : site présélectionné s'il fait partie de la liste.
  const wanted = Array.isArray(search.site) ? search.site[0] : search.site;
  const initialSiteId = sites.some((s) => s.id === wanted) ? wanted : undefined;
  return <OperationsScreen sites={sites} initialSiteId={initialSiteId} />;
}
