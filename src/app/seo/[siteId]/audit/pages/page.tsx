import type { Metadata } from "next";
import Link from "next/link";
import { NoAuditState, PurgedAuditState } from "@/components/seo/audit/empty-states";
import { loadExplorer } from "@/components/seo/audit/explorer/explorer-data";
import { ExplorerScreen } from "@/components/seo/audit/explorer/explorer-screen";
import { SectionHeader } from "@/components/seo/ui";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";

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
        description="Toutes les pages lues lors du dernier audit. Filtrez, triez, choisissez les colonnes et exportez la liste (CSV)."
      />
      {data.kind === "none" ? (
        <NoAuditState
          action={
            <Link href={`/seo/${encodeURIComponent(siteId)}/audit`} className={buttonVariants({ variant: "outline" })}>
              Aller à la vue d&apos;ensemble pour lancer un audit
            </Link>
          }
        />
      ) : data.kind === "purged" ? (
        <PurgedAuditState />
      ) : data.kind === "error" ? (
        <Alert variant="error">{data.message}</Alert>
      ) : (
        <ExplorerScreen siteId={siteId} auditId={data.auditId} view={data.view} total={data.total} rows={data.rows} hasGscData={data.hasGscData} gscStaleLastDay={data.gscStaleLastDay} notices={data.notices} />
      )}
    </div>
  );
}
