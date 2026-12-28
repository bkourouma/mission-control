import Link from "next/link";
import { ScrollRow } from "@/components/ui/scroll-row";
import { cn } from "@/lib/utils";
import { concurrentsHref, type ConcurrentView, type ConcurrentsParams } from "./params";

const TABS: ReadonlyArray<{ id: ConcurrentView; label: string }> = [
  { id: "comparaison", label: "Comparaison" },
  { id: "decouverte", label: "Découverte" },
  { id: "variations", label: "Variations" },
  { id: "domaine", label: "Vue d'un domaine" },
  { id: "ecart", label: "Écart de mots-clés" },
  { id: "historique", label: "Historique" },
  { id: "pages", label: "Nouvelles pages" },
];

/** Sous-onglets de l'écran Concurrents : de vrais liens, en rangée défilante sur téléphone (l'onglet actif reste visible). */
export function ConcurrentsTabsNav({ siteId, state }: { siteId: string; state: ConcurrentsParams }) {
  return (
    <nav aria-label="Vues de l'écran Concurrents" className="min-w-0">
      <ScrollRow contentClassName="lg:w-full">
        <ul className="flex grow gap-1 lg:flex-wrap rounded-lg bg-muted/60 p-1">
          {TABS.map((t) => {
            const active = t.id === state.vue;
            return (
              <li key={t.id} className="shrink-0">
                <Link
                  href={concurrentsHref(siteId, state, { vue: t.id })}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex items-center justify-center rounded-md border border-transparent px-3 py-1.5 text-[0.8125rem] whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
                    active && "border-border-strong bg-surface-raised font-medium text-foreground shadow-xs dark:bg-accent",
                  )}
                >
                  {t.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </ScrollRow>
    </nav>
  );
}
