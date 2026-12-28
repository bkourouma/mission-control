"use client";

import { ChevronDown, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ScrollRow } from "@/components/ui/scroll-row";
import { cn } from "@/lib/utils";

/** Élément visé par une ancre (#id) s'il est dans la section (elle-même comprise), sinon null. */
export function anchorTargetIn<T>(hash: string, find: (id: string) => T | null, section: { contains(target: T): boolean } | null): T | null {
  const target = hash.startsWith("#") && hash.length > 1 ? find(hash.slice(1)) : null;
  return target !== null && section?.contains(target) ? target : null;
}

/** Gestes par lesquels l'utilisateur reprend la main sur le défilement. */
const USER_SCROLL = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
/** Au-delà, les sections ont fini de se charger : on ne recale plus. */
const FOLLOW_MS = 10_000;
let stopFollowing: (() => void) | null = null;

/**
 * Amène `target` en haut de l'écran et l'y ramène tant que `container` change de hauteur (les sections du dessus
 * se chargent après coup). S'arrête au premier geste de l'utilisateur ; une seule ancre suivie à la fois.
 */
export function followAnchor(
  target: Pick<Element, "scrollIntoView">,
  container: Element,
  events: Pick<Window, "addEventListener" | "removeEventListener"> = window,
  Observer: new (callback: () => void) => Pick<ResizeObserver, "observe" | "disconnect"> = ResizeObserver,
): () => void {
  stopFollowing?.();
  let done = false;
  const align = () => {
    if (!done) target.scrollIntoView({ block: "start" });
  };
  const observer = new Observer(align);
  const stop = () => {
    if (done) return;
    done = true;
    observer.disconnect();
    clearTimeout(timer);
    for (const type of USER_SCROLL) events.removeEventListener(type, stop, true);
  };
  const timer = setTimeout(stop, FOLLOW_MS);
  for (const type of USER_SCROLL) events.addEventListener(type, stop, { capture: true, passive: true });
  observer.observe(container);
  align();
  stopFollowing = stop;
  return stop;
}

/**
 * Section de la page Paramètres. Repliable au besoin : le contenu reste monté quand il est masqué
 * (une saisie non enregistrée n'est jamais perdue) et une ancre (#id) qui le vise le déplie.
 */
export function SettingsSection({
  id,
  title,
  description,
  collapsible = false,
  danger = false,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  collapsible?: boolean;
  danger?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(!collapsible);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let frame = 0;
    const reveal = (hash: string) => {
      const target = anchorTargetIn<Element>(hash, (anchor) => document.getElementById(anchor), ref.current);
      if (!target) return;
      setOpen(true);
      // Après le dépliage ; le conteneur est la colonne de toutes les sections.
      frame = requestAnimationFrame(() => {
        const column = ref.current?.parentElement;
        if (column) stop = followAnchor(target, column);
      });
    };
    const onHash = () => reveal(window.location.hash);
    // Recliquer sur la même ancre ne change pas l'adresse : on écoute aussi le clic.
    const onClick = (e: MouseEvent) => reveal((e.target as Element | null)?.closest?.('a[href^="#"]')?.getAttribute("href") ?? "");
    onHash();
    window.addEventListener("hashchange", onHash);
    document.addEventListener("click", onClick);
    return () => {
      cancelAnimationFrame(frame);
      stop?.();
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("click", onClick);
    };
  }, []);

  const heading = (
    <span className="flex items-center gap-2">
      {danger && <TriangleAlert className="size-4 shrink-0" aria-hidden />}
      {title}
    </span>
  );

  return (
    <section
      ref={ref}
      id={id}
      aria-labelledby={`${id}-titre`}
      className={cn("min-w-0 scroll-mt-20 rounded-xl border bg-card text-card-foreground md:scroll-mt-6", danger ? "mt-6 border-destructive/50" : "border-border")}
    >
      <div className={cn("relative flex items-start gap-3 p-4 md:p-5", collapsible && "rounded-xl hover:bg-muted/40")}>
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-titre`} className={cn("type-section-title", danger && "text-destructive")}>
            {collapsible ? (
              <button
                type="button"
                aria-expanded={open}
                aria-controls={`${id}-contenu`}
                onClick={() => setOpen((v) => !v)}
                className="text-left outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-3 focus-visible:after:ring-ring"
              >
                {heading}
              </button>
            ) : (
              heading
            )}
          </h2>
          {description && <p className="type-body mt-1 max-w-prose text-pretty text-muted-foreground">{description}</p>}
        </div>
        {collapsible && (
          <span aria-hidden className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground">
            <span className="hidden sm:inline">{open ? "Replier" : "Afficher"}</span>
            <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} />
          </span>
        )}
      </div>
      <div id={`${id}-contenu`} hidden={!open} className="border-t border-border p-4 md:p-5">
        {children}
      </div>
    </section>
  );
}

export interface SettingsNavGroup {
  label: string;
  items: readonly { id: string; label: string }[];
}

const LINK =
  "flex min-h-8 items-center rounded-lg px-2.5 text-sm whitespace-nowrap text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11 aria-[current]:bg-accent aria-[current]:font-medium aria-[current]:text-foreground";

/** Sommaire : colonne fixe par groupes sur grand écran, rangée défilante ailleurs. La section à l'écran est signalée. */
export function SettingsNav({ groups }: { groups: readonly SettingsNavGroup[] }) {
  const [current, setCurrent] = useState<string | null>(null);
  const ids = groups.flatMap((g) => g.items.map((i) => i.id)).join(" ");

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const order = ids.split(" ");
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) visible.add(e.target.id);
          else visible.delete(e.target.id);
        }
        const first = order.find((id) => visible.has(id));
        if (first) setCurrent(first);
      },
      { rootMargin: "-64px 0px -60% 0px" },
    );
    for (const id of order) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [ids]);

  const link = (item: { id: string; label: string }, className?: string) => (
    <a href={`#${item.id}`} aria-current={current === item.id ? "location" : undefined} onClick={() => setCurrent(item.id)} className={cn(LINK, className)}>
      {item.label}
    </a>
  );

  return (
    <nav aria-label="Sections des paramètres" className="min-w-0 lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto">
      <ScrollRow className="lg:hidden" contentClassName="items-center gap-2">
        {groups.flatMap((g) => g.items).map((item) => (
          <span key={item.id}>{link(item, "border border-border")}</span>
        ))}
      </ScrollRow>
      <div className="hidden space-y-4 lg:block">
        {groups.map((g) => (
          <div key={g.label}>
            <p className="px-2.5 pb-1 text-xs font-semibold text-foreground">{g.label}</p>
            <ul>
              {g.items.map((item) => (
                <li key={item.id}>{link(item)}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}
