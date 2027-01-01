"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { BottomNav } from "@/components/shell/bottom-nav";
import { CommandPalette } from "@/components/shell/command-palette";
import { DESKTOP_QUERY, MAIN_CLASSES } from "@/components/shell/layout-queries";
import { isPaletteShortcut, openOverlays, shortcutBlocked } from "@/components/shell/shortcut";
import { Sidebar } from "@/components/shell/sidebar";
import { SidebarBoot } from "@/components/shell/sidebar-boot";
import { syncState } from "@/components/shell/sync-state";
import { useMediaQuery } from "@/components/shell/use-client-store";
import { useStats } from "@/lib/hooks";

/** Pages sans barre de navigation : l'utilisateur n'est pas (encore) connecté, ou c'est un invité qui répond à une invitation (/rsvp, publique). */
const BARE = ["/login", "/setup", "/rsvp"];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (BARE.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return <>{children}</>;
  return <ShellInner pathname={pathname}>{children}</ShellInner>;
}

function ShellInner({ pathname, children }: { pathname: string; children: ReactNode }) {
  const { data: stats } = useStats();
  // « Maintenant » vit dans un état (rendu pur) et est rafraîchi toutes les 30 s.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const sync = syncState(stats?.accounts ?? [], now);
  const unread = stats?.totalUnread ?? 0;

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Le tiroir se ferme à toute navigation (lien, retour du navigateur…).
  const [drawerPath, setDrawerPath] = useState(pathname);
  if (drawerPath !== pathname) {
    setDrawerPath(pathname);
    setDrawerOpen(false);
  }
  const desktop = useMediaQuery(DESKTOP_QUERY);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isPaletteShortcut(event)) return;
      // Toujours : sinon le navigateur ouvre sa propre barre de recherche.
      event.preventDefault();
      // Pas de palette par-dessus une saisie en cours (dialogue, tiroir, menu) ; elle reste refermable.
      if (shortcutBlocked(openOverlays(document))) return;
      setDrawerOpen(false);
      setPaletteOpen((open) => !open);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const openPalette = () => {
    setDrawerOpen(false);
    setPaletteOpen(true);
  };

  return (
    <div className="flex min-h-dvh">
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground"
      >
        Aller au contenu
      </a>
      <SidebarBoot />
      <Sidebar pathname={pathname} unread={unread} sync={sync} onSearch={openPalette} />
      <main id="contenu" tabIndex={-1} className={`min-w-0 flex-1 outline-none ${MAIN_CLASSES}`}>
        {children}
      </main>
      <BottomNav pathname={pathname} unread={unread} sync={sync} open={drawerOpen && !desktop} onOpenChange={setDrawerOpen} onSearch={openPalette} />
      <CommandPalette pathname={pathname} open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}
