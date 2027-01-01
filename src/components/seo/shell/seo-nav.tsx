"use client";

import {
  Bell, Bot, FileCode, Files, FileText, FolderKanban, Folders, Gauge, Inbox, LayoutDashboard, SlidersHorizontal, Workflow, LineChart, Link2, ListChecks, ChevronDown, Menu, PenLine, Plus, ScanSearch, Search, Settings, ShieldCheck, Sparkles, Swords, Tags, TrendingUp,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { groupNavItems, type NavGroup } from "./nav-groups";
import { activeItemId, navItems, type NavItem } from "./nav-items";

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

/** Hauteur des fondus de la colonne : l'entrée active ne doit pas rester dessous. */
const FADE = 32;

/** Fait défiler le seul conteneur donné (jamais la page) pour que l'entrée active y soit visible, hors des fondus. */
function revealActive(box: HTMLElement | null) {
  const item = box?.querySelector<HTMLElement>('[aria-current="page"]');
  if (!box || !item) return;
  const view = box.getBoundingClientRect();
  const rect = item.getBoundingClientRect();
  if (rect.top < view.top + FADE || rect.bottom > view.bottom - FADE) box.scrollTop += rect.top - view.top - (view.height - rect.height) / 2;
}

/** Fondu limité aux bords (haut, bas) au-delà desquels il reste des entrées. */
function fadeStyle({ top, bottom }: { top: boolean; bottom: boolean }) {
  if (!top && !bottom) return undefined;
  const mask = `linear-gradient(to bottom, ${top ? `transparent, #000 ${FADE}px` : "#000, #000 0"}, ${
    bottom ? `#000 calc(100% - ${FADE}px), transparent` : "#000 100%, #000"
  })`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/**
 * Navigation du module SEO. `variant="side"` : colonne latérale (≥ lg) ; `variant="tabs"` : barre « Menu SEO »
 * qui ouvre la liste dans un panneau (tablette et téléphone). Le layout affiche les deux ; le CSS n'en laisse voir qu'une.
 */
export function SeoNav({ variant }: { variant: "side" | "tabs" }) {
  const pathname = usePathname();
  const params = useParams<{ siteId?: string }>();
  const siteId = typeof params.siteId === "string" ? params.siteId : null;
  const items = navItems(siteId);
  const active = activeItemId(items, pathname);
  const groups = groupNavItems(items);

  return variant === "tabs" ? (
    <MobileNav groups={groups} active={active} current={items.find((i) => i.id === active)} pathname={pathname} inSite={siteId !== null} />
  ) : (
    <SideNav groups={groups} active={active} inSite={siteId !== null} />
  );
}

interface ListProps {
  groups: NavGroup[];
  active: string | null;
  inSite: boolean;
}

/** Colonne latérale : liste défilante sans barre visible (fondus), « Paramètres » toujours affiché en bas. */
function SideNav({ groups, ...props }: ListProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const pinned = groups.filter((g) => g.id === "parametres");

  useEffect(() => revealActive(ref.current), [props.active]);

  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    let height = box.clientHeight;
    const update = () => {
      const top = box.scrollTop > 1;
      const bottom = box.scrollHeight - box.clientHeight - box.scrollTop > 1;
      setEdges((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
    };
    // La hauteur de la fenêtre change : l'entrée active est ramenée ; la liste change (section repliée) : seuls les fondus.
    const observer = new ResizeObserver(() => {
      if (box.clientHeight !== height) revealActive(box);
      height = box.clientHeight;
      update();
    });
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    box.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      box.removeEventListener("scroll", update);
    };
  }, []);

  return (
    <nav aria-label="Navigation SEO" className="flex h-full flex-col">
      <div ref={ref} className="no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-2" style={fadeStyle(edges)}>
        <NavList {...props} groups={groups.filter((g) => g.id !== "parametres")} />
      </div>
      {pinned.length > 0 && (
        <div className="shrink-0 px-2 pb-2">
          <NavList {...props} groups={pinned} />
        </div>
      )}
    </nav>
  );
}

function MobileNav({ current, pathname, ...props }: ListProps & { current: NavItem | undefined; pathname: string }) {
  const [open, setOpen] = useState(false);
  // Toute navigation (retour du navigateur compris) referme le panneau.
  const [openedOn, setOpenedOn] = useState(pathname);
  if (openedOn !== pathname) {
    setOpenedOn(pathname);
    setOpen(false);
  }
  const listRef = useRef<HTMLDivElement>(null);
  const Icon = current ? (ICONS[current.id] ?? Gauge) : null;

  return (
    <div className="sticky top-0 z-20 border-b border-sidebar-border bg-sidebar/95 pt-[env(safe-area-inset-top)] backdrop-blur lg:hidden print:hidden">
      <div className="flex items-center gap-3 px-4 py-1.5 md:px-6">
        <Sheet open={open} onOpenChange={setOpen} onOpenChangeComplete={(shown) => shown && revealActive(listRef.current)}>
          <SheetTrigger render={<Button variant="outline" className="shrink-0 pointer-coarse:min-h-11" />}>
            <Menu aria-hidden />
            Menu SEO
          </SheetTrigger>
          <SheetContent side="left" responsive className="md:w-72">
            <SheetHeader>
              <SheetTitle>Menu SEO</SheetTitle>
            </SheetHeader>
            <SheetBody ref={listRef} className="px-3">
              <nav aria-label="Navigation SEO">
                <NavList {...props} touch onNavigate={() => setOpen(false)} />
              </nav>
            </SheetBody>
          </SheetContent>
        </Sheet>
        <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
          {Icon && <Icon className="size-4 shrink-0 text-primary" aria-hidden />}
          <span className="truncate">{current?.label ?? "SEO"}</span>
        </p>
      </div>
    </div>
  );
}

type EntryOptions = {
  /** Cibles de 44 px (panneau tactile). */
  touch?: boolean;
  onNavigate?: () => void;
};

function NavList({ groups, active, inSite, ...options }: ListProps & EntryOptions) {
  return (
    <div className="flex flex-col gap-2">
      {groups.map((g) =>
        g.id === "tous-les-sites" && inSite ? (
          <AllSites key={g.id} group={g} active={active} {...options} />
        ) : (
          <div key={g.id} className={cn("flex flex-col gap-px", g.id === "parametres" && "border-t border-sidebar-border pt-2")}>
            {g.title && <p className="px-2 pb-0.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{g.title}</p>}
            <Entries items={g.items} active={active} {...options} />
          </div>
        ),
      )}
    </div>
  );
}

/** Dans un site, les entrées globales sont repliées (ouvertes si la page courante en fait partie). */
function AllSites({ group, active, ...options }: { group: NavGroup; active: string | null } & EntryOptions) {
  const id = useId();
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? group.items.some((i) => i.id === active);
  return (
    <div className="flex flex-col gap-px border-b border-sidebar-border pb-1.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setChoice(!open)}
        className={cn(
          "flex min-h-7 items-center justify-between gap-2 rounded-lg px-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11",
          options.touch && "min-h-11",
        )}
      >
        {group.title}
        <ChevronDown className={cn("size-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
      </button>
      <div id={id} hidden={!open} className={cn(open && "flex flex-col gap-px")}>
        <Entries items={group.items} active={active} {...options} />
      </div>
    </div>
  );
}

function Entries({ items, active, ...options }: { items: NavItem[]; active: string | null } & EntryOptions) {
  return items.map((item) => <NavEntry key={item.id} item={item} active={active === item.id} {...options} />);
}

function NavEntry({ item, active, touch, onNavigate }: { item: NavItem; active: boolean } & EntryOptions) {
  const Icon = ICONS[item.id] ?? Gauge;
  const base = cn(
    "relative flex min-h-7 items-center gap-2 rounded-lg px-2 py-0.5 text-[0.8125rem] leading-tight pointer-coarse:min-h-11",
    touch && "min-h-11 gap-3 text-sm",
  );
  if (item.disabled || !item.href) {
    // Pas un lien réel : sans href, donc jamais focalisable ; annoncé comme lien indisponible.
    return (
      <span role="link" aria-disabled="true" className={cn(base, "cursor-not-allowed text-muted-foreground")}>
        <Icon className="size-4 shrink-0 opacity-50" aria-hidden />
        <span className="min-w-0 flex-1 break-words">{item.label}</span>
        <span className={SOON_BADGE}>Bientôt<span className="sr-only"> disponible</span></span>
      </span>
    );
  }
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        base,
        "text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        active && "bg-sidebar-accent font-semibold text-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-primary",
      )}
    >
      <Icon className={cn("size-4 shrink-0", active && "text-primary")} aria-hidden />
      <span className="min-w-0 break-words">{item.label}</span>
    </Link>
  );
}
