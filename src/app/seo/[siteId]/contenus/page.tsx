import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileSearch, SearchX } from "lucide-react";
import { InventoryTable } from "@/components/seo/content-inventory/inventory-table";
import { noSource, windowsSentence } from "@/components/seo/content-inventory/logic";
import { Pagination } from "@/components/seo/content-inventory/pagination";
import { SearchForm } from "@/components/seo/content-inventory/search-form";
import { SourceNotices } from "@/components/seo/content-inventory/source-notices";
import { StatusFilters } from "@/components/seo/content-inventory/status-filters";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { buttonVariants } from "@/components/ui/button";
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
      description={`Toutes les pages de ${data.site.domain} au même endroit, avec ce que Google, Google Analytics et l'audit en disent, et ce qu'il convient d'en faire : rafraîchir, fusionner, renforcer ou laisser tranquille.`}
    />
  );

  if (noSource(data.sources)) {
    return (
      <div className="min-w-0 space-y-6 p-4 md:p-6">
        {header}
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-6 py-12 text-center">
          <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <FileSearch className="size-5" aria-hidden />
          </span>
          <h2 className="text-sm font-medium">Aucune donnée à afficher pour le moment</h2>
          <p className="max-w-md text-sm text-muted-foreground">
            La liste se remplit à partir d&apos;un audit du site, de Search Console et de Google Analytics 4. Lancez un audit, ou reliez Search Console, pour voir apparaître vos pages.
          </p>
          <SourceNotices siteId={data.site.id} sources={data.sources} />
          <div className="flex flex-wrap justify-center gap-2">
            <Link href={`/seo/${encodeURIComponent(data.site.id)}/audit`} className={cn(buttonVariants({ variant: "default" }))}>
              Lancer un audit
            </Link>
            <Link href={`/seo/${encodeURIComponent(data.site.id)}/parametres`} className={cn(buttonVariants({ variant: "outline" }))}>
              Relier Search Console
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const query = parseInventoryQuery(new URLSearchParams(Object.entries(search).flatMap(([k, v]) => (typeof v === "string" ? [[k, v] as [string, string]] : Array.isArray(v) && v[0] !== undefined ? [[k, v[0]] as [string, string]] : []))));
  const result = applyInventoryQuery(data.rows, query);
  const windows = windowsSentence(data.windows, data.ga4Window);

  return (
    <div className="min-w-0 space-y-4 p-4 md:p-6">
      {header}
      <SourceNotices siteId={data.site.id} sources={data.sources} />
      {windows ? <p className="text-xs text-muted-foreground">{windows}</p> : null}
      <StatusFilters siteId={data.site.id} query={query} counts={result.counts} />
      <SearchForm siteId={data.site.id} query={query} total={result.total} />
      {result.total === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-12 text-center">
          <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <SearchX className="size-5" aria-hidden />
          </span>
          <h2 className="text-sm font-medium">Aucune page ne correspond</h2>
          <p className="max-w-md text-sm text-muted-foreground">Essayez une autre recherche, ou choisissez « Tous » dans les statuts.</p>
        </div>
      ) : (
        <>
          <InventoryTable siteId={data.site.id} query={query} rows={result.rows} />
          <Pagination siteId={data.site.id} query={query} page={result.page} pageCount={result.pageCount} total={result.total} />
        </>
      )}
    </div>
  );
}
