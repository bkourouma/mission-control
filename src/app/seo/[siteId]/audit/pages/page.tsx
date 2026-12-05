import type { Metadata } from "next";
import { NoAuditState, PurgedAuditState } from "@/components/seo/audit/empty-states";
import { loadExplorer } from "@/components/seo/audit/explorer/explorer-data";
import { ExplorerScreen } from "@/components/seo/audit/explorer/explorer-screen";
import { SectionHeader } from "@/components/seo/ui";

export const metadata: Metadata = { title: "Explorateur de pages" };
// Les audits changent à chaque passage du robot : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoAuditPagesPage({ params, searchParams }: PageProps<"/seo/[siteId]/audit/pages">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const data = await loadExplorer(siteId, search);

  return (
    <div className="min-w-0 space-y-4">
      <SectionHeader
        as="h2"
        title="Explorateur de pages"
        description="Les pages explorées lors du dernier audit : combinez des filtres ET / OU, choisissez les colonnes, triez et exportez en CSV."
      />
      {data.kind === "none" ? (
        <NoAuditState />
      ) : data.kind === "purged" ? (
        <PurgedAuditState />
      ) : data.kind === "error" ? (
        <p role="alert" className="rounded-xl border border-urgent/40 bg-urgent/5 p-4 text-sm">
          {data.message}
        </p>
      ) : (
        <ExplorerScreen siteId={siteId} auditId={data.auditId} view={data.view} total={data.total} rows={data.rows} hasGscData={data.hasGscData} gscStaleLastDay={data.gscStaleLastDay} notices={data.notices} />
      )}
    </div>
  );
}
