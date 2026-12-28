"use client";

import { Archive, ChevronDown, Search, X } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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
          <Input
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrer par nom ou domaine"
            autoComplete="off"
            className="h-10 pl-9 pr-11 [&::-webkit-search-cancel-button]:hidden"
          />
          {filtering && (
            <Button type="button" variant="ghost" size="icon" onClick={() => setQuery("")} aria-label="Effacer le filtre" className="absolute right-0.5 top-1/2 -translate-y-1/2 active:not-aria-[haspopup]:-translate-y-1/2">
              <X aria-hidden />
            </Button>
          )}
        </div>

        {archivedCount > 0 && (
          <Label className="min-h-10 gap-2.5 self-start text-sm font-normal pointer-coarse:min-h-11 sm:self-auto">
            <Switch checked={showArchived} onCheckedChange={setShowArchived} />
            Afficher les sites archivés ({archivedCount})
          </Label>
        )}
      </div>

      <p className="sr-only" role="status" aria-live="polite">
        {filtering ? `${countCards(visible)} site(s) correspondent au filtre.` : ""}
      </p>

      {visible.length === 0 ? (
        filtering ? (
          <EmptyState
            bordered
            headingLevel={2}
            icon={<Search />}
            title={`Aucun site ne correspond à « ${query.trim()} »`}
            description="Vérifiez l'orthographe ou cherchez un autre nom ou domaine."
            action={
              <Button type="button" variant="outline" onClick={() => setQuery("")}>
                Effacer le filtre
              </Button>
            }
          />
        ) : (
          <EmptyState bordered headingLevel={2} icon={<Archive />} title="Tous vos sites sont archivés" description="Activez « Afficher les sites archivés » pour les consulter." />
        )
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
                    className="flex min-h-10 pointer-coarse:min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:hover:bg-transparent"
                  >
                    <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} aria-hidden />
                    <span className="truncate">{group.name}</span>
                    <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
                      {group.cards.length} {group.cards.length > 1 ? "sites" : "site"}
                    </span>
                  </button>
                </h2>
                <div id={panelId} className={cn("grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] items-start gap-4", !open && "hidden")}>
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
