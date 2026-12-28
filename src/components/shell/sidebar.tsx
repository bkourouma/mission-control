"use client";

import { PanelLeftClose, PanelLeftOpen, Radar, Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { LogoutButton } from "@/components/auth/logout-button";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { cn } from "@/lib/utils";
import { DESKTOP_FLEX } from "./layout-queries";
import { isNavActive, NAV_GROUPS, unreadLabel } from "./nav-config";
import { NAV_ICONS } from "./nav-icons";
import { RailTooltip } from "./rail-tooltip";
import { ScrollFade } from "./scroll-fade";
import { AUTO_QUERIES, isRail, sidebarContext, sidebarMode } from "./sidebar-mode";
import type { SyncState } from "./sync-state";
import { SyncStatus } from "./sync-status";
import { useMediaQuery, useSidebarChoice } from "./use-client-store";

/** Barre latérale (écran large et assez haut), repliable en rail d'icônes. Le repli est appliqué par sidebar-css.ts. */
export function Sidebar({ pathname, unread, sync, onSearch }: { pathname: string; unread: number; sync: SyncState; onSearch: () => void }) {
  const context = sidebarContext(pathname);
  const [choice, setChoice] = useSidebarChoice(context);
  const wide = useMediaQuery(AUTO_QUERIES[context]);
  // Pour les infobulles et le libellé du bouton seulement : l'apparence vient du CSS.
  const rail = isRail(sidebarMode(choice, context), wide);
  // Pas d'animation de largeur au chargement : seulement après un clic sur le bouton de repli.
  const [animate, setAnimate] = useState(false);
  const toggleLabel = rail ? "Déplier le menu" : "Replier le menu";

  return (
    <aside
      data-context={context}
      className={cn(
        "mc-sidebar sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-sidebar-border bg-sidebar pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]",
        DESKTOP_FLEX,
        animate && "transition-[width] duration-200 motion-reduce:transition-none",
      )}
    >
      <div className="mc-item flex items-center gap-2.5 px-3 py-2">
        <span aria-hidden className="mc-wide-only flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/30">
          <Radar className="size-4.5" />
        </span>
        <div className="mc-wide-only min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-semibold tracking-tight">Mission Control</p>
          <p className="truncate text-xs text-muted-foreground">Centre de pilotage</p>
        </div>
        <RailTooltip rail={rail} label={toggleLabel}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={toggleLabel}
            title={rail ? undefined : toggleLabel}
            className="size-8 text-muted-foreground pointer-coarse:size-11"
            onClick={() => {
              setAnimate(true);
              setChoice(rail ? "expanded" : "rail");
            }}
          >
            <PanelLeftClose aria-hidden className="mc-wide-only" />
            <PanelLeftOpen aria-hidden className="mc-rail-only" />
          </Button>
        </RailTooltip>
      </div>

      <div className="px-2 pb-1">
        <RailTooltip rail={rail} label="Rechercher (Ctrl K)">
          <Button
            variant="outline"
            aria-label="Rechercher"
            aria-keyshortcuts="Control+K Meta+K"
            className="mc-item h-9 w-full justify-start gap-2 text-muted-foreground pointer-coarse:min-h-11"
            onClick={onSearch}
          >
            <Search aria-hidden className="size-4" />
            <span className="mc-label flex-1 text-left">Rechercher</span>
            <Kbd className="mc-wide-only">Ctrl K</Kbd>
          </Button>
        </RailTooltip>
      </div>

      <ScrollFade>
        <nav aria-label="Navigation principale" className="px-2 pb-1">
          {NAV_GROUPS.map((group, index) => (
            <div key={group.id} role="group" aria-labelledby={`nav-${group.id}`} className={index === 0 ? "pt-1.5" : "pt-2"}>
              {index > 0 && <div aria-hidden className="mc-rail-only mx-2 mb-1 border-t border-sidebar-border" />}
              <p id={`nav-${group.id}`} className="mc-label px-2.5 pb-0.5 text-xs font-medium text-muted-foreground">
                {group.title}
              </p>
            <ul className="flex flex-col gap-0.5">
              {group.items.map(({ href, label }) => {
                const Icon = NAV_ICONS[href];
                const active = isNavActive(href, pathname);
                const count = href === "/inbox" ? unread : 0;
                const name = count > 0 ? `${label}, ${unreadLabel(count)}` : label;
                return (
                  <li key={href}>
                    <RailTooltip rail={rail} label={name}>
                      <Link
                        href={href}
                        aria-label={name}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "mc-item flex min-h-8 items-center gap-2.5 rounded-lg px-2.5 py-1 text-sm text-muted-foreground outline-none transition-colors hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none pointer-coarse:min-h-11",
                          active && "bg-sidebar-accent font-medium text-foreground",
                        )}
                      >
                        <span className="relative shrink-0">
                          <Icon aria-hidden className={cn("size-4", active && "text-primary")} />
                          {count > 0 && <span aria-hidden className="mc-rail-only absolute -top-1 -right-1 block size-2 rounded-full bg-primary ring-2 ring-sidebar" />}
                        </span>
                        <span className="mc-label min-w-0 flex-1 truncate">{label}</span>
                        {count > 0 && (
                          <span aria-hidden className="mc-wide-only rounded-full bg-primary/12 px-1.5 text-xs font-semibold tabular-nums text-primary">
                            {count > 999 ? "999+" : count}
                          </span>
                        )}
                      </Link>
                    </RailTooltip>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        </nav>
      </ScrollFade>

      <div className="space-y-1.5 border-t border-sidebar-border p-2">
        <SyncStatus sync={sync} compact rail={rail} />
        <div className="mc-stack flex items-center gap-1">
          <LogoutButton
            className="mc-item min-h-8 min-w-8 flex-1 self-stretch text-muted-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            labelClassName="mc-label"
            tooltip={rail}
          />
          <ThemeToggle side="right" align="end" />
        </div>
      </div>
    </aside>
  );
}
