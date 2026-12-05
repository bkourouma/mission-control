import { Download, Search } from "lucide-react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CONTENT_INVENTORY_NAV } from "@/lib/seo/content-inventory/nav";
import { INVENTORY_SEARCH_MAX_CHARS, inventoryQueryParams, type InventoryQuery } from "@/lib/seo/content-inventory/list";
import { cn } from "@/lib/utils";
import { inventoryCsvHref, inventoryHref } from "./logic";

/** Recherche (formulaire GET : fonctionne sans JavaScript) et export CSV avec les mêmes filtres. */
export function SearchForm({ siteId, query, total }: { siteId: string; query: InventoryQuery; total: number }) {
  // Statut, tri et taille de page sont conservés ; la page revient à 1 et la recherche est celle du champ.
  const hidden = Array.from(inventoryQueryParams({ ...query, q: "", page: 1 }).entries());
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <form method="get" action={CONTENT_INVENTORY_NAV.href(siteId)} role="search" className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-md">
        {hidden.map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <label htmlFor="contenus-q" className="sr-only">
          Rechercher une page ou un titre
        </label>
        <Input id="contenus-q" name="q" type="search" defaultValue={query.q} maxLength={INVENTORY_SEARCH_MAX_CHARS} placeholder="Rechercher une page ou un titre…" autoComplete="off" />
        <Button type="submit" variant="outline" className="shrink-0">
          <Search className="size-4" aria-hidden /> Rechercher
        </Button>
        {query.q ? (
          <Link href={inventoryHref(siteId, query, { q: "" })} className={cn(buttonVariants({ variant: "ghost" }), "shrink-0")}>
            Effacer
          </Link>
        ) : null}
      </form>
      {/* Lien simple (pas un bouton) : le navigateur télécharge le fichier renvoyé par la route. */}
      <a href={inventoryCsvHref(siteId, query)} download className={cn(buttonVariants({ variant: "outline" }), "shrink-0")} aria-label={`Exporter en CSV les ${total} pages affichées par les filtres`}>
        <Download className="size-4" aria-hidden /> Exporter en CSV
      </a>
    </div>
  );
}
