"use client";

import { AlertTriangle, Bell, Bot, CalendarDays, FolderKanban, Inbox, LayoutDashboard, Radar, SearchCheck, Users, UsersRound, MonitorPlay } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { LogoutButton } from "@/components/auth/logout-button";
import { ago } from "@/lib/format";
import { useStats } from "@/lib/hooks";
import { cn } from "@/lib/utils";

const NAV = [
  // `short` : libellé de la barre du bas (8 colonnes sur mobile, pas la place d'écrire « Boîte globale »).
  { href: "/", label: "Accueil", short: "Accueil", icon: LayoutDashboard },
  { href: "/inbox", label: "Boîte globale", short: "Boîte", icon: Inbox },
  { href: "/projects", label: "Projets", short: "Projets", icon: FolderKanban },
  { href: "/sessions", label: "Sessions Claude", short: "Claude", icon: Bot },
  { href: "/seo", label: "SEO", short: "SEO", icon: SearchCheck },
  { href: "/youtube", label: "YouTube", short: "YouTube", icon: MonitorPlay },
  { href: "/crm", label: "CRM", short: "CRM", icon: UsersRound },
  { href: "/events", label: "Événements", short: "Events", icon: CalendarDays },
  { href: "/alerts", label: "Alertes", short: "Alertes", icon: Bell },
  { href: "/accounts", label: "Comptes", short: "Comptes", icon: Users },
] as const;

/** Une synchro plus vieille que ça (sur un compte actif) suggère que le worker est arrêté. */
const STALE_MS = 5 * 60_000;

/** Pages sans barre de navigation : l'utilisateur n'est pas (encore) connecté, ou c'est un invité qui répond à une invitation (/rsvp, publique). */
const BARE = ["/login", "/setup", "/rsvp"];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // Pas de barre, mais un landmark <main> comme toutes les autres pages (lecteurs d'écran, saut au contenu).
  if (BARE.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return <main>{children}</main>;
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

  // Les comptes de démo n'ont pas de vraie synchro : ils ne déclenchent pas l'alerte « worker arrêté ».
  const active = (stats?.accounts ?? []).filter((a) => a.enabled && !a.demo);
  const lastSync = active.map((a) => a.lastSyncAt).filter((d): d is string => !!d).sort().pop() ?? null;
  const stale = active.length > 0 && (!lastSync || now - new Date(lastSync).getTime() > STALE_MS);

  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  const unread = stats?.totalUnread ?? 0;

  return (
    <div className="flex min-h-dvh">
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground"
      >
        Aller au contenu
      </a>
      {/* ── Barre latérale (≥ md) ── */}
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-sidebar-border bg-sidebar md:flex">
        <div className="flex items-center gap-2.5 px-4 py-4">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/30">
            <Radar className="size-4.5" />
          </span>
          <div className="leading-tight">
            <p className="text-sm font-semibold tracking-tight">Mission Control</p>
            <p className="text-[11px] text-muted-foreground">Centre de pilotage</p>
          </div>
        </div>

        <nav className="flex flex-col gap-0.5 px-2 pt-2" aria-label="Navigation principale">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={isActive(href) ? "page" : undefined}
              className={cn(
                "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-muted-foreground transition-colors motion-reduce:transition-none outline-none focus-visible:ring-2 focus-visible:ring-ring hover:bg-sidebar-accent hover:text-foreground",
                isActive(href) && "bg-sidebar-accent font-medium text-foreground",
              )}
            >
              <Icon className="size-4" />
              <span className="flex-1">{label}</span>
              {href === "/inbox" && unread > 0 && (
                <span
                  aria-label={`${unread} message${unread > 1 ? "s" : ""} non lu${unread > 1 ? "s" : ""}`}
                  className="rounded-full bg-primary/20 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-primary"
                >
                  {unread > 999 ? "999+" : unread}
                </span>
              )}
            </Link>
          ))}
        </nav>

        <div className="mt-auto space-y-2 p-3 text-xs">
          {stale ? (
            <div role="status" className="flex gap-2 rounded-lg bg-high/10 p-2.5 text-high ring-1 ring-high/25">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <p>
                Synchronisation à l&apos;arrêt ({ago(lastSync)}). Lance <code className="font-mono">npm run worker</code>.
              </p>
            </div>
          ) : (
            active.length > 0 && (
              <p className="flex items-center gap-1.5 px-1 text-muted-foreground">
                <span className="size-1.5 rounded-full bg-ok" /> Synchro {ago(lastSync)}
              </p>
            )
          )}
          <LogoutButton className="w-full text-muted-foreground" />
        </div>
      </aside>

      <main id="contenu" tabIndex={-1} className="min-w-0 outline-none flex-1 pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0">{children}</main>

      {/* ── Barre du bas (< md) ── */}
      <nav
        className="fixed inset-x-0 bottom-0 z-30 flex overflow-x-auto border-t border-sidebar-border bg-sidebar/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
        aria-label="Navigation principale"
      >
        {NAV.map(({ href, short, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={isActive(href) ? "page" : undefined}
            className={cn(
              "relative flex min-w-[4.25rem] flex-1 shrink-0 flex-col items-center gap-0.5 min-h-14 justify-center py-2 text-[11px] text-muted-foreground outline-none transition-colors motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              isActive(href) && "font-semibold text-primary after:absolute after:top-0 after:h-0.5 after:w-8 after:rounded-full after:bg-primary",
            )}
          >
            <Icon className="size-5" />
            {short}
            {href === "/inbox" && unread > 0 && (
              <span
                aria-label={`${unread} message${unread > 1 ? "s" : ""} non lu${unread > 1 ? "s" : ""}`}
                className="absolute top-1 left-1/2 ml-2 rounded-full bg-primary px-1.5 text-[10px] font-bold text-primary-foreground tabular-nums"
              >
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </Link>
        ))}
      </nav>
    </div>
  );
}
