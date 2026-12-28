import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileSearch, SearchX } from "lucide-react";
import { InventoryTable } from "@/components/seo/content-inventory/inventory-table";
import { inventoryHref, noSource, windowsSentence } from "@/components/seo/content-inventory/logic";
import { Pagination } from "@/components/seo/content-inventory/pagination";
import { SearchForm } from "@/components/seo/content-inventory/search-form";
import { SourceNotices } from "@/components/seo/content-inventory/source-notices";
import { StatusFilters } from "@/components/seo/content-inventory/status-filters";
import { StatusHelp } from "@/components/seo/content-inventory/status-help";
import { EmptyState } from "@/components/seo/ui/empty-state";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { buttonVariants } from "@/components/ui/button";
import { PageShell } from "@/components/ui/page-shell";
import { applyInventoryQuery, parseInventoryQuery } from "@/lib/seo/content-inventory/list";
import { loadInventory } from "@/lib/seo/content-inventory/queries";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Contenus" };
// Les données changent à chaque collecte : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoContenusPage({ params, searchParams }: PageProps<"/seo/[siteId]/contenus">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const data = await loadInventory(siteId);
  if (!data) notFound();

  const header = (
    <SectionHeader
      title="Contenus"
      description={`Les pages de ${data.site.domain}, et pour chacune ce qu'il convient de faire. Commencez par « À rafraîchir » et « À fusionner ».`}
    />
  );

  if (noSource(data.sources)) {
    return (
      <PageShell size="wide">
        {header}
        <EmptyState
          icon={FileSearch}
          title="Aucune donnée à afficher pour le moment"
          description="La liste se remplit à partir d'un audit du site, de Search Console (les chiffres de Google) et de Google Analytics 4. Lancez un audit, ou reliez Search Console, pour voir apparaître vos pages."
          action={
            <>
              <Link href={`/seo/${encodeURIComponent(data.site.id)}/audit`} className={cn(buttonVariants({ variant: "default" }))}>
                Lancer un audit
              </Link>
              <Link href={`/seo/${encodeURIComponent(data.site.id)}/parametres`} className={cn(buttonVariants({ variant: "outline" }))}>
                Relier Search Console
              </Link>
            </>
          }
        />
        <SourceNotices siteId={data.site.id} sources={data.sources} />
      </PageShell>
    );
  }

  const query = parseInventoryQuery(new URLSearchParams(Object.entries(search).flatMap(([k, v]) => (typeof v === "string" ? [[k, v] as [string, string]] : Array.isArray(v) && v[0] !== undefined ? [[k, v[0]] as [string, string]] : []))));
  const result = applyInventoryQuery(data.rows, query);
  const windows = windowsSentence(data.windows, data.ga4Window);

  return (
    <PageShell size="wide" className="gap-4 md:gap-4">
      {header}
      <SourceNotices siteId={data.site.id} sources={data.sources} />
      <StatusFilters siteId={data.site.id} query={query} counts={result.counts} />
      <SearchForm siteId={data.site.id} query={query} total={result.total} />
      <StatusHelp />
      {result.total === 0 ? (
        <EmptyState
          icon={SearchX}
          title="Aucune page ne correspond"
          description="Essayez une autre recherche ou un autre statut."
          action={
            <Link href={inventoryHref(data.site.id, query, { status: null, q: "" })} className={cn(buttonVariants({ variant: "outline" }))}>
              Voir toutes les pages
            </Link>
          }
        />
      ) : (
        <>
          <InventoryTable siteId={data.site.id} query={query} rows={result.rows} />
          <Pagination siteId={data.site.id} query={query} page={result.page} pageCount={result.pageCount} total={result.total} />
        </>
      )}
      {windows ? <p className="text-xs text-muted-foreground">Périodes analysées. {windows}</p> : null}
    </PageShell>
  );
}
