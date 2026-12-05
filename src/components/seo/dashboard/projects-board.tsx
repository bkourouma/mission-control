"use client";

import { ChevronDown, Search, X } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { countCards, filterCards, hideArchived } from "@/lib/seo/dashboard-filter";
import type { ProjectsDashboard } from "@/lib/seo/dashboard-types";
import { ProjectCard } from "./project-card";
import { ProjectEmpty } from "./project-empty";

/**
 * Liste des projets : filtre texte instantané (état local, sans rechargement), dossiers repliables, interrupteur
 * « sites archivés ». Les données arrivent déjà chargées (archivés compris) : tout se joue côté navigateur.
 */
export function ProjectsBoard({ dashboard }: { dashboard: ProjectsDashboard }) {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  const { groups, activeCount, archivedCount } = dashboard;
  const filtering = query.trim() !== "";

  const visible = useMemo(() => filterCards(showArchived ? groups : hideArchived(groups), query), [groups, showArchived, query]);

  if (activeCount + archivedCount === 0) return <ProjectEmpty />;

  const toggle = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <label htmlFor={searchId} className="sr-only">
            Filtrer les sites par nom ou domaine
          </label>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrer par nom ou domaine"
            autoComplete="off"
            className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-search-cancel-button]:hidden"
          />
          {filtering && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Effacer le filtre"
              className="absolute right-0.5 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>

        {archivedCount > 0 && (
          <button
            type="button"
            role="switch"
            aria-checked={showArchived}
            onClick={() => setShowArchived((v) => !v)}
            className="inline-flex min-h-10 items-center gap-2.5 self-start rounded-lg px-1 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:self-auto"
          >
            <span aria-hidden className={cn("relative h-5 w-9 shrink-0 rounded-full border border-border transition-colors", showArchived ? "bg-primary" : "bg-muted")}>
              <span className={cn("absolute top-0.5 size-3.5 rounded-full bg-background shadow-sm transition-all", showArchived ? "left-[1.1rem]" : "left-0.5")} />
            </span>
            Afficher les sites archivés ({archivedCount})
          </button>
        )}
      </div>

      <p className="sr-only" role="status" aria-live="polite">
        {filtering ? `${countCards(visible)} site(s) correspondent au filtre.` : ""}
      </p>

      {visible.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-12 text-center">
          {filtering ? (
            <>
              <h2 className="text-sm font-medium">Aucun site ne correspond à « {query.trim()} »</h2>
              <p className="text-sm text-muted-foreground">Vérifiez l&apos;orthographe ou cherchez un autre nom ou domaine.</p>
              <button
                type="button"
                onClick={() => setQuery("")}
                className="inline-flex min-h-10 items-center rounded-md px-2 text-sm font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                Effacer le filtre
              </button>
            </>
          ) : (
            <>
              <h2 className="text-sm font-medium">Tous vos sites sont archivés</h2>
              <p className="text-sm text-muted-foreground">Activez « Afficher les sites archivés » pour les consulter.</p>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {visible.map((group) => {
            const key = group.folderId ?? "__aucun__";
            // Un filtre actif déplie tout : une correspondance ne doit jamais rester cachée.
            const open = filtering || !collapsed.has(key);
            const panelId = `${searchId}-${key}`;
            return (
              <section key={key} aria-labelledby={`${panelId}-titre`} className="space-y-2.5">
                <h2 id={`${panelId}-titre`} className="text-sm font-semibold">
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={panelId}
                    disabled={filtering}
                    onClick={() => toggle(key)}
                    className="flex min-h-10 w-full items-center gap-2 rounded-lg px-1 text-left outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:hover:bg-transparent"
                  >
                    <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} aria-hidden />
                    <span className="truncate">{group.name}</span>
                    <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
                      {group.cards.length} {group.cards.length > 1 ? "sites" : "site"}
                    </span>
                  </button>
                </h2>
                <div id={panelId} className={cn("grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3", !open && "hidden")}>
                  {group.cards.map((card) => (
                    <ProjectCard key={card.id} card={card} trafficEnd={dashboard.trafficRange.to} />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
