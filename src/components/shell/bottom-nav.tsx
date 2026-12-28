"use client";

import { Ellipsis, Search } from "lucide-react";
import Link from "next/link";
import { LogoutButton } from "@/components/auth/logout-button";
import { Button } from "@/components/ui/button";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { cn } from "@/lib/utils";
import { DESKTOP_HIDDEN } from "./layout-queries";
import { BOTTOM_ENTRIES, DRAWER_GROUPS, isDrawerActive, isNavActive, unreadLabel } from "./nav-config";
import { NAV_ICONS } from "./nav-icons";
import type { SyncState } from "./sync-state";
import { SyncStatus } from "./sync-status";

const TARGET =
  "relative flex min-h-14 min-w-0 flex-col items-center justify-center gap-0.5 py-2 text-[11px] text-muted-foreground outline-none transition-colors motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const TARGET_ACTIVE = "font-semibold text-primary after:absolute after:top-0 after:h-0.5 after:w-8 after:rounded-full after:bg-primary";

type BottomNavProps = {
  pathname: string;
  unread: number;
  sync: SyncState;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSearch: () => void;
};

/** Téléphone : quatre pages et « Plus », qui ouvre un tiroir avec tout le reste. */
export function BottomNav({ pathname, unread, sync, open, onOpenChange, onSearch }: BottomNavProps) {
  const drawerActive = isDrawerActive(pathname);
  const close = () => onOpenChange(false);

  return (
    <nav
      aria-label="Navigation principale"
      className={cn(
        "fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-sidebar-border bg-sidebar/95 pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] backdrop-blur",
        DESKTOP_HIDDEN,
      )}
    >
      {BOTTOM_ENTRIES.map(({ href, label, short }) => {
        const Icon = NAV_ICONS[href];
        const active = isNavActive(href, pathname);
        const count = href === "/inbox" ? unread : 0;
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            aria-label={count > 0 ? `${label}, ${unreadLabel(count)}` : undefined}
            className={cn(TARGET, active && TARGET_ACTIVE)}
          >
            <Icon aria-hidden className="size-5" />
            {short ?? label}
            {count > 0 && (
              // Fond opaque sous la teinte : le compteur chevauche l'icône.
              <span aria-hidden className="absolute top-0.5 left-1/2 ml-1.5 rounded-full bg-sidebar">
                <span className="block rounded-full bg-primary/12 px-1.5 text-xs font-semibold tabular-nums text-primary">{count > 99 ? "99+" : count}</span>
              </span>
            )}
          </Link>
        );
      })}

      <Sheet open={open} onOpenChange={(next) => onOpenChange(next)}>
        <SheetTrigger render={<button type="button" className={cn(TARGET, drawerActive && TARGET_ACTIVE)} />}>
          <Ellipsis aria-hidden className="size-5" />
          Plus
          {drawerActive && <span className="sr-only">(contient la page actuelle)</span>}
          {sync.status === "stale" && (
            <>
              <span aria-hidden className="absolute top-2 left-1/2 ml-2 size-2.5 rounded-full bg-warning ring-2 ring-sidebar" />
              <span className="sr-only">(synchronisation à l&apos;arrêt)</span>
            </>
          )}
        </SheetTrigger>
        <SheetContent side="bottom" className="pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
          <SheetHeader>
            <SheetTitle>Menu</SheetTitle>
            <SheetDescription className="sr-only">Autres pages, recherche, thème et déconnexion.</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-4">
            <Button variant="outline" size="lg" className="h-12 w-full justify-start gap-2 text-muted-foreground" onClick={onSearch}>
              <Search aria-hidden className="size-4" />
              Rechercher
            </Button>

            {DRAWER_GROUPS.map((group) => (
              <div key={group.id} role="group" aria-labelledby={`drawer-${group.id}`}>
                <p id={`drawer-${group.id}`} className="pb-1.5 type-caption font-medium text-muted-foreground">
                  {group.title}
                </p>
                <ul className="grid grid-cols-2 gap-2">
                  {group.items.map(({ href, label }) => {
                    const Icon = NAV_ICONS[href];
                    const active = isNavActive(href, pathname);
                    return (
                      <li key={href}>
                        <Link
                          href={href}
                          onClick={close}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "flex min-h-12 items-center gap-2 rounded-lg border border-border bg-surface-raised px-3 text-sm outline-none transition-colors motion-reduce:transition-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                            active && "bg-accent font-semibold ring-1 ring-primary/40",
                          )}
                        >
                          <Icon aria-hidden className={cn("size-4 shrink-0 text-muted-foreground", active && "text-primary")} />
                          <span className="min-w-0 leading-tight break-words">{label}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}

            <ThemeToggle variant="segmented" />
            <SyncStatus sync={sync} onNavigate={close} />
            <LogoutButton variant="outline" className="w-full justify-center pointer-coarse:min-h-11" />
          </SheetBody>
        </SheetContent>
      </Sheet>
    </nav>
  );
}
