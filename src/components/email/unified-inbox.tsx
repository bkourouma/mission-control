"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { CircleX, Inbox, Loader2, RefreshCw, Search, TriangleAlert, Users, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmailRow } from "@/components/email/email-row";
import { PRIORITY_LABEL } from "@/components/email/priority-badge";
import { ReadingPane } from "@/components/email/reading-pane";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import type { Priority } from "@/lib/email/types";
import { useEmailPatch, useStats, useSyncAccounts } from "@/lib/hooks";
import type { EmailPage, EmailSort, EmailStatusFilter } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUSES: { value: EmailStatusFilter; label: string }[] = [
  { value: "all", label: "Tous" },
  { value: "unread", label: "Non lus" },
  { value: "read", label: "Lus" },
  { value: "needs_action", label: "Nécessite action" },
  { value: "waiting", label: "En attente" },
];
const SORTS: { value: EmailSort; label: string }[] = [
  { value: "recent", label: "Récents" },
  { value: "urgency", label: "Urgents d'abord" },
];
const PRIORITIES: Priority[] = ["URGENT", "HIGH", "NORMAL", "LOW"];

export interface InboxInitial {
  status?: EmailStatusFilter;
  accountId?: string;
  open?: string;
}

/** Bouton-filtre (puce) : 26 px à la souris, 44 px au doigt. */
function Chip({ active, onClick, children, className, title }: { active: boolean; onClick: () => void; children: React.ReactNode; className?: string; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-2.5",
        active ? "border-primary/50 bg-primary/15 font-medium text-foreground" : "border-border text-muted-foreground hover:bg-accent/50 hover:text-foreground",
        className,
      )}
    >
      {children}
    </button>
  );
}

const isDesktop = () => typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches;

export function UnifiedInbox({ initial = {} }: { initial?: InboxInitial }) {
  const { data: stats } = useStats();
  const sync = useSyncAccounts();
  const patch = useEmailPatch();

  const [accountId, setAccountId] = useState<string | undefined>(initial.accountId);
  const [status, setStatus] = useState<EmailStatusFilter>(initial.status ?? "all");
  const [priorities, setPriorities] = useState<Priority[]>([]);
  const [sort, setSort] = useState<EmailSort>("recent");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(initial.open ?? null);

  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300); // anti-rebond de la recherche
    return () => clearTimeout(t);
  }, [search]);

  const list = useInfiniteQuery({
    queryKey: ["emails", { accountId, status, priority: priorities.join(","), sort, q }],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: "40", status, sort });
      if (accountId) p.set("accountId", accountId);
      if (priorities.length) p.set("priority", priorities.join(","));
      if (q) p.set("q", q);
      if (pageParam) p.set("cursor", pageParam);
      return api<EmailPage>(`/api/emails?${p}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 20_000,
  });

  const items = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const selected = items.find((e) => e.id === selectedId);

  // ── Position de la liste et focus (mobile : la liste est masquée pendant la lecture) ──
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const savedScroll = useRef(0);
  const openMessage = useCallback((id: string) => {
    savedScroll.current = listRef.current?.scrollTop ?? 0;
    setSelectedId(id);
    // Sur mobile la lecture remplace la liste : on y amène le focus (lecteurs d'écran, clavier).
    if (!isDesktop()) requestAnimationFrame(() => document.getElementById("reading-pane")?.focus());
  }, []);
  const closeMessage = useCallback(() => {
    const previous = selectedId;
    setSelectedId(null);
    // Une fois la liste de nouveau affichée : on retrouve sa place et on redonne le focus à la ligne d'origine.
    requestAnimationFrame(() => {
      if (listRef.current) listRef.current.scrollTop = savedScroll.current;
      if (previous) document.querySelector<HTMLElement>(`[data-email-id="${previous}"] button`)?.focus({ preventScroll: true });
    });
  }, [selectedId]);

  // La ligne sélectionnée (souris ou clavier j/k) reste visible.
  useEffect(() => {
    if (selectedId) document.querySelector(`[data-email-id="${selectedId}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  // Chargement automatique de la page suivante quand on arrive en bas de la liste.
  const sentinel = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries[0].isIntersecting && hasNextPage && !isFetchingNextPage && void fetchNextPage(), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, items.length]);

  // ── Raccourcis clavier : j/k naviguer, u lu/non lu, e archiver, Échap fermer ──
  const move = useCallback(
    (delta: 1 | -1) => {
      if (!items.length) return;
      const idx = items.findIndex((e) => e.id === selectedId);
      setSelectedId(items[Math.min(items.length - 1, Math.max(0, idx < 0 ? (delta > 0 ? 0 : items.length - 1) : idx + delta))].id);
    },
    [items, selectedId],
  );
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement;
      if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.defaultPrevented || t.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      if (ev.key === "/") {
        ev.preventDefault();
        searchRef.current?.focus();
      } else if (ev.key === "j") move(1);
      else if (ev.key === "k") move(-1);
      else if (ev.key === "Escape") closeMessage();
      else if (selected && ev.key === "u") patch.mutate({ id: selected.id, patch: { isRead: !selected.isRead } });
      else if (selected && ev.key === "e") {
        const idx = items.findIndex((e) => e.id === selected.id);
        patch.mutate({ id: selected.id, patch: { archived: true } });
        setSelectedId(items[idx + 1]?.id ?? items[idx - 1]?.id ?? null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [move, closeMessage, selected, items, patch]);

  const resetFilters = useCallback(() => {
    setAccountId(undefined);
    setStatus("all");
    setPriorities([]);
    setSearch("");
  }, []);

  const accounts = stats?.accounts ?? [];
  const activeAccounts = accounts.filter((a) => a.enabled);
  const noAccount = stats && accounts.length === 0;
  const hasFilters = !!accountId || status !== "all" || priorities.length > 0 || !!q;
  const showAccount = accounts.length > 1 && !accountId;
  const togglePriority = (p: Priority) => setPriorities((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] flex-col md:h-dvh">
      {/* ── Barre de filtres ── */}
      <header className="space-y-2.5 border-b border-border px-3 py-3 md:px-4">
        <div className="flex items-center gap-2">
          <h1 className="sr-only mr-1 text-base font-semibold sm:not-sr-only">Boîte globale</h1>
          <div className="relative min-w-0 flex-1 sm:max-w-md">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              ref={searchRef}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  if (search) setSearch("");
                  else e.currentTarget.blur();
                }
              }}
              placeholder="Rechercher expéditeur, objet, contenu…"
              className="h-8 pr-8 pl-8 pointer-coarse:h-10 [&::-webkit-search-cancel-button]:hidden"
              aria-label="Rechercher dans les emails (raccourci : /)"
              aria-keyshortcuts="/"
              autoComplete="off"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  searchRef.current?.focus();
                }}
                aria-label="Effacer la recherche"
                className="absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-9"
              >
                <CircleX className="size-4" aria-hidden />
              </button>
            )}
          </div>
          <Button
            variant="outline"
            size="sm"
            className="pointer-coarse:h-10 pointer-coarse:px-3"
            disabled={sync.isPending || activeAccounts.length === 0}
            onClick={() => sync.mutate(activeAccounts.map((a) => a.id))}
            aria-label="Synchroniser tous les comptes"
          >
            <RefreshCw className={cn(sync.isPending && "animate-spin")} data-icon="inline-start" aria-hidden />
            <span className="hidden sm:inline">Synchroniser</span>
          </Button>
        </div>

        <div className="no-scrollbar -mx-3 flex gap-1.5 overflow-x-auto px-3 pb-0.5 md:-mx-4 md:px-4" role="group" aria-label="Filtrer par compte">
          <Chip active={!accountId} onClick={() => setAccountId(undefined)}>
            <Users className="size-3.5" aria-hidden /> Tous les comptes
            {stats && <span className="tabular-nums text-muted-foreground">{stats.totalUnread}</span>}
          </Chip>
          {accounts.map((a) => (
            <Chip key={a.id} active={accountId === a.id} onClick={() => setAccountId(accountId === a.id ? undefined : a.id)} className={cn(!a.enabled && "opacity-70")}>
              <span className="size-2 rounded-full" style={{ backgroundColor: a.color }} aria-hidden />
              {a.label}
              {(a.status === "ERROR" || a.status === "NEEDS_REAUTH") && (
                <span role="img" aria-label={`Erreur de synchronisation : ${a.lastError ?? "cause inconnue"}`} title={a.lastError ?? undefined}>
                  <TriangleAlert className="size-3.5 text-urgent" aria-hidden />
                </span>
              )}
              {a.unreadCount > 0 && <span className="rounded-full bg-primary/20 px-1.5 text-xs font-semibold text-primary tabular-nums">{a.unreadCount}</span>}
            </Chip>
          ))}
        </div>

        {/* Tri · statut · priorité : une seule rangée défilante (économise ~50 px sur téléphone) */}
        <div className="no-scrollbar -mx-3 flex items-center gap-1.5 overflow-x-auto px-3 md:-mx-4 md:px-4">
          <div className="flex shrink-0 items-center gap-1.5" role="group" aria-label="Trier">
            <span className="text-xs text-muted-foreground">Tri</span>
            {SORTS.map((s) => (
              <Chip key={s.value} active={sort === s.value} onClick={() => setSort(s.value)}>
                {s.label}
              </Chip>
            ))}
          </div>
          <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden />
          <div className="flex shrink-0 items-center gap-1.5" role="group" aria-label="Filtrer par statut">
            {STATUSES.map((s) => (
              <Chip key={s.value} active={status === s.value} onClick={() => setStatus(s.value)}>
                {s.label}
                {s.value === "needs_action" && !!stats?.needsAction && <span className="tabular-nums text-high">{stats.needsAction}</span>}
              </Chip>
            ))}
          </div>
          <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden />
          <div className="flex shrink-0 items-center gap-1.5" role="group" aria-label="Filtrer par priorité">
            <span className="text-xs text-muted-foreground">Priorité</span>
            {PRIORITIES.map((p) => (
              <Chip key={p} active={priorities.includes(p)} onClick={() => togglePriority(p)} className="px-2.5">
                {PRIORITY_LABEL[p]}
              </Chip>
            ))}
          </div>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="ml-1 inline-flex shrink-0 items-center gap-1 rounded-md px-1 py-1 text-xs text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-2.5"
            >
              <X className="size-3" aria-hidden /> Réinitialiser les filtres
            </button>
          )}
        </div>
      </header>

      {/* ── Liste + volet de lecture ── */}
      <div className="flex min-h-0 flex-1">
        <section
          aria-label="Liste des emails"
          className={cn("flex w-full shrink-0 flex-col border-r border-border lg:w-[25rem] xl:w-[30rem]", selectedId && "hidden lg:flex")}
        >
          <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto" aria-busy={list.isLoading || undefined}>
            {list.isLoading ? (
              <div className="space-y-px" role="status" aria-label="Chargement des messages">
                {Array.from({ length: 7 }, (_, i) => (
                  <div key={i} className="space-y-2 border-b border-border/60 p-3 pl-4">
                    <Skeleton className="h-3.5 w-2/5" />
                    <Skeleton className="h-3.5 w-4/5" />
                    <Skeleton className="h-3 w-3/5" />
                  </div>
                ))}
              </div>
            ) : list.error ? (
              <div role="alert" className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
                <TriangleAlert className="size-6 text-urgent" aria-hidden />
                <p className="font-medium text-foreground">Impossible de charger les messages</p>
                <p>{list.error.message}</p>
                <Button variant="outline" size="sm" className="mt-1 pointer-coarse:h-10" onClick={() => void list.refetch()}>
                  Réessayer
                </Button>
              </div>
            ) : items.length === 0 ? (
              <EmptyState noAccount={!!noAccount} filtered={hasFilters} onReset={resetFilters} />
            ) : (
              <>
                {items.map((e) => (
                  <EmailRow key={e.id} email={e} selected={e.id === selectedId} onSelect={openMessage} showAccount={showAccount} />
                ))}
                <div ref={sentinel} role="status" className="flex h-12 items-center justify-center text-xs text-muted-foreground">
                  {isFetchingNextPage ? <Loader2 className="size-4 animate-spin" aria-label="Chargement de la suite" /> : hasNextPage ? "" : `${items.length} message${items.length > 1 ? "s" : ""}`}
                </div>
              </>
            )}
          </div>
        </section>

        <section id="reading-pane" tabIndex={-1} aria-label="Lecture" className={cn("min-w-0 flex-1 outline-none", !selectedId && "hidden lg:block")}>
          <ReadingPane id={selectedId} onClose={closeMessage} />
        </section>
      </div>
    </div>
  );
}

function EmptyState({ noAccount, filtered, onReset }: { noAccount: boolean; filtered: boolean; onReset: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Inbox className="size-6" aria-hidden />
      </span>
      {noAccount ? (
        <>
          <p className="font-medium">Aucun compte connecté</p>
          <p className="max-w-xs text-sm text-muted-foreground">Ajoute un compte Gmail ou IMAP pour voir tous tes emails au même endroit.</p>
          <Link href="/accounts" className={cn(buttonVariants({ size: "default" }), "pointer-coarse:h-10")}>
            Ajouter un compte
          </Link>
        </>
      ) : filtered ? (
        <>
          <p className="font-medium">Aucun message ne correspond</p>
          <p className="max-w-xs text-sm text-muted-foreground">Essaie d&apos;élargir les filtres ou de changer la recherche.</p>
          <Button variant="outline" onClick={onReset} className="pointer-coarse:h-10">
            Réinitialiser les filtres
          </Button>
        </>
      ) : (
        <>
          <p className="font-medium">Boîte de réception vide 🎉</p>
          <p className="max-w-xs text-sm text-muted-foreground">Rien à traiter pour le moment. Les nouveaux messages apparaîtront ici automatiquement.</p>
        </>
      )}
    </div>
  );
}
