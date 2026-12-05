"use client";

import {
  Bell, Bot, FileCode, Files, FileText, FolderKanban, Folders, Gauge, Inbox, LayoutDashboard, SlidersHorizontal, Workflow, LineChart, Link2, ListChecks, PenLine, Plus, ScanSearch, Search, Settings, ShieldCheck, Sparkles, Swords, Tags, TrendingUp,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { activeItemId, navItems, type NavItem } from "./nav-items";
import { cn } from "@/lib/utils";

const ICONS: Record<string, LucideIcon> = {
  superviseur: Inbox,
  autopilote: Workflow,
  "autopilote-reglages": SlidersHorizontal,
  "autopilote-site": Workflow,
  projets: FolderKanban,
  dossiers: Folders,
  nouveau: Plus,
  "vue-ensemble": LayoutDashboard,
  "search-console": Search,
  trafic: TrendingUp,
  contenus: Files,
  positions: LineChart,
  agent: Bot,
  parametres: Settings,
  audit: ShieldCheck,
  "mots-cles": Tags,
  redaction: PenLine,
  concurrents: Swords,
  backlinks: Link2,
  "visibilite-ia": Sparkles,
  robots: FileCode,
  originalite: ScanSearch,
  alertes: Bell,
  actions: ListChecks,
  rapports: FileText,
};

const SOON_BADGE = "rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground";

/**
 * Navigation du module SEO. `variant="side"` : colonne latérale (≥ md) ; `variant="tabs"` : rangée d'onglets défilante (téléphone).
 * Le layout affiche les deux ; le CSS n'en laisse visible qu'une.
 */
export function SeoNav({ variant }: { variant: "side" | "tabs" }) {
  const pathname = usePathname();
  const params = useParams<{ siteId?: string }>();
  const siteId = typeof params.siteId === "string" ? params.siteId : null;
  const items = navItems(siteId);
  const active = activeItemId(items, pathname);
  const tabsRef = useRef<HTMLUListElement>(null);

  // Téléphone : l'onglet actif est ramené dans la rangée défilante, sans faire défiler la page.
  useEffect(() => {
    if (variant !== "tabs") return;
    tabsRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [variant, active]);

  if (variant === "tabs") {
    return (
      <nav aria-label="Navigation SEO (onglets)" className="sticky top-0 z-20 border-b border-sidebar-border bg-sidebar/95 backdrop-blur md:hidden">
        <ul ref={tabsRef} className="relative flex gap-1 overflow-x-auto px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {items.map((item) => (
            <li key={item.id} className="shrink-0 scroll-mx-3">
              <NavEntry item={item} active={active === item.id} compact />
            </li>
          ))}
        </ul>
      </nav>
    );
  }

  const groups: { title: string | null; items: NavItem[] }[] = [];
  const push = (title: string | null, section: NavItem["section"][]) => {
    const list = items.filter((i) => section.includes(i.section));
    if (list.length) groups.push({ title, items: list });
  };
  push(null, ["global"]);
  push("Ce site", ["site"]);
  push(null, ["soon"]);

  return (
    <nav aria-label="Navigation SEO" className="flex flex-col gap-4 p-3">
      {groups.map((g) => (
        <div key={`${g.title ?? "groupe"}-${g.items[0].id}`} className="flex flex-col gap-0.5">
          {g.title && <p className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{g.title}</p>}
          {g.items.map((item) => (
            <NavEntry key={item.id} item={item} active={active === item.id} />
          ))}
        </div>
      ))}
    </nav>
  );
}

function NavEntry({ item, active, compact = false }: { item: NavItem; active: boolean; compact?: boolean }) {
  const Icon = ICONS[item.id] ?? Gauge;
  const base = cn(
    "flex items-center gap-2.5 rounded-lg px-2.5 text-sm whitespace-nowrap",
    compact ? "min-h-10 py-2" : "py-2 pointer-coarse:min-h-10",
  );
  if (item.disabled || !item.href) {
    // Pas un lien réel : sans href, donc jamais focalisable ; annoncé comme lien indisponible.
    return (
      <span role="link" aria-disabled="true" className={cn(base, "cursor-not-allowed text-muted-foreground/60")}>
        <Icon className="size-4 shrink-0" />
        <span className={cn(!compact && "flex-1")}>{item.label}</span>
        <span className={SOON_BADGE}>Bientôt<span className="sr-only"> disponible</span></span>
      </span>
    );
  }
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        base,
        "text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
        active && "bg-sidebar-accent font-medium text-foreground",
      )}
    >
      <Icon className="size-4 shrink-0" />
      {item.label}
    </Link>
  );
}
