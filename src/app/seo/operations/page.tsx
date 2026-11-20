import { prisma } from "@/lib/db";
import { OperationsScreen } from "@/components/seo/operations/screen";
export const dynamic = "force-dynamic";
export const metadata = { title: "Opérations SEO" };
export default async function OperationsPage() {
  const sites = await prisma.site.findMany({
    where: { archivedAt: null },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return <OperationsScreen sites={sites} />;
}
