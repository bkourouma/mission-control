"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronDown, CircleX, Inbox, Loader2, RefreshCw, Search, TriangleAlert, Users, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmailRow } from "@/components/email/email-row";
import { canLoadMore, countActiveFilters, movedSelection, priorityButtonLabel, rememberFailure, selectionAfterArchive, shortcutBlocked, type FailureMemory } from "@/components/email/inbox-filters";
import { ShortcutHelp } from "@/components/email/keyboard-shortcuts";
import { PRIORITY_LABEL } from "@/components/email/priority-badge";
import { ArchiveConfirm } from "@/components/email/quick-actions";
import { ReadingPane } from "@/components/email/reading-pane";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { PageHeader } from "@/components/ui/page-header";
import { ScrollRow } from "@/components/ui/scroll-row";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { FilterBar } from "@/components/ui/toolbar";
import { api } from "@/lib/api-client";
import type { Priority } from "@/lib/email/types";
import { useEmailPatch, useStats, useSyncAccounts } from "@/lib/hooks";
import type { EmailPage, EmailSort, EmailStatusFilter } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUSES: { value: EmailStatusFilter; label: string }[] = [
  { value: "all", label: "Tous les messages" },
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

const COUNTER = "rounded-full bg-primary/12 px-1.5 text-xs font-semibold tabular-nums text-primary";

/** Puce de compte : 32 px à la souris, 44 px au doigt. `data-active` la ramène dans la vue de la rangée. */
function AccountChip({ active, onClick, children, className }: { active: boolean; onClick: () => void; children: React.ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      data-active={active || undefined}
      className={cn(
        "relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11",
        active ? "border-primary/60 bg-primary/12 font-semibold text-foreground" : "border-border text-muted-foreground hover:bg-accent/50 hover:text-foreground",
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

  const queryKey = ["emails", { accountId, status, priority: priorities.join(","), sort, q }];
  const list = useInfiniteQuery({
    queryKey,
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
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = list;
  // Échec de la page suivante, retenu jusqu'à ce qu'elle arrive : l'actualisation périodique efface
  // l'erreur de react-query et relancerait sinon le chargement toute seule.
  const listKey = JSON.stringify(queryKey);
  const pageCount = list.data?.pages.length ?? 0;
  const [failedMore, setFailedMore] = useState<FailureMemory>(null);
  const moreFailure = rememberFailure(failedMore, listKey, pageCount, isFetchNextPageError ? "" : null);
  if (moreFailure !== failedMore) setFailedMore(moreFailure);
  const loadMoreFailed = moreFailure !== null;
  // Même chose pour le premier chargement : sans données, chaque nouvelle tentative remet react-query « en attente »
  // et le squelette remplacerait l'erreur toutes les 20 s.
  const [failedFirst, setFailedFirst] = useState<FailureMemory>(null);
  const firstFailure = rememberFailure(failedFirst, listKey, pageCount, list.error && !items.length ? list.error.message : null);
  if (firstFailure !== failedFirst) setFailedFirst(firstFailure);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries[0].isIntersecting && canLoadMore(hasNextPage, isFetchingNextPage, loadMoreFailed) && void fetchNextPage(), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, loadMoreFailed, fetchNextPage, items.length]);

  // ── Raccourcis clavier : j/k naviguer, u lu/non lu, e archiver, Échap fermer ──
  const [archiveId, setArchiveId] = useState<string | null>(null);
  const move = useCallback(
    (delta: 1 | -1) => {
      const next = movedSelection(items.map((e) => e.id), selectedId, delta);
      if (next) setSelectedId(next);
    },
    [items, selectedId],
  );
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement;
      if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.defaultPrevented || shortcutBlocked(t, document)) return;
      if (ev.key === "/") {
        ev.preventDefault();
        searchRef.current?.focus();
      } else if (ev.key === "j") move(1);
      else if (ev.key === "k") move(-1);
      else if (ev.key === "Escape") closeMessage();
      else if (selected && ev.key === "u") patch.mutate({ id: selected.id, patch: { isRead: !selected.isRead } });
      else if (selected && ev.key === "e") setArchiveId(selected.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [move, closeMessage, selected, patch]);

  const confirmArchive = () => {
    if (!archiveId) return;
    const next = selectionAfterArchive(items.map((e) => e.id), archiveId);
    patch.mutate({ id: archiveId, patch: { archived: true } });
    setSelectedId(next);
  };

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

  const searchField = (
    <div className="relative">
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
        placeholder="Rechercher…"
        className="pr-9 pl-8 [&::-webkit-search-cancel-button]:hidden"
        aria-label="Rechercher un expéditeur, un objet ou un contenu (raccourci : /)"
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
          className="absolute top-1/2 right-0.5 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11"
        >
          <CircleX className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );

  const filters = (
    <>
      <NativeSelect aria-label="Filtrer par statut" value={status} onChange={(e) => setStatus(e.target.value as EmailStatusFilter)} className="w-auto max-lg:w-full">
        {STATUSES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
            {s.value === "needs_action" && stats?.needsAction ? ` (${stats.needsAction.toLocaleString("fr-FR")})` : ""}
          </option>
        ))}
      </NativeSelect>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" className="justify-between" />}>
          {priorityButtonLabel(priorities)}
          <ChevronDown data-icon="inline-end" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-52">
          {PRIORITIES.map((p) => (
            <DropdownMenuCheckboxItem key={p} checked={priorities.includes(p)} onCheckedChange={() => togglePriority(p)}>
              {PRIORITY_LABEL[p]}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <SegmentedControl label="Trier" value={sort} onValueChange={setSort} options={SORTS} />
    </>
  );

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] flex-col md:h-dvh">
      {/* ── En-tête, recherche, filtres et comptes (masqués sur téléphone pendant la lecture) ── */}
      <div className={cn("space-y-3 border-b border-border px-3 py-3 md:px-4", selectedId && "max-lg:hidden")}>
        <PageHeader
          title="Boîte globale"
          description={<span className="max-sm:sr-only">Tous vos emails, tous comptes confondus.</span>}
          className="[&>div>div:first-child]:basis-0"
          actions={
            <>
              <ShortcutHelp />
              <Button
                variant="outline"
                loading={sync.isPending}
                disabled={activeAccounts.length === 0}
                onClick={() => sync.mutate(activeAccounts.map((a) => a.id))}
                aria-label="Synchroniser tous les comptes"
              >
                <RefreshCw data-icon="inline-start" aria-hidden />
                <span className="max-sm:hidden">Synchroniser</span>
              </Button>
            </>
          }
        />

        <FilterBar
          search={searchField}
          filters={filters}
          collapsible
          activeCount={countActiveFilters(status, priorities)}
          actions={
            hasFilters ? (
              <Button variant="ghost" onClick={resetFilters}>
                <X data-icon="inline-start" aria-hidden /> Effacer les filtres
              </Button>
            ) : undefined
          }
        />

        <ScrollRow role="group" aria-label="Filtrer par compte" contentClassName="gap-2 items-center">
          <AccountChip active={!accountId} onClick={() => setAccountId(undefined)}>
            <Users className="size-3.5" aria-hidden /> Tous les comptes
            {stats && stats.totalUnread > 0 && (
              <span className={COUNTER}>
                {stats.totalUnread.toLocaleString("fr-FR")}
                <span className="sr-only"> non lus</span>
              </span>
            )}
          </AccountChip>
          {!stats && Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-8 w-36 shrink-0 rounded-full pointer-coarse:h-11" />)}
          {accounts.map((a) => (
            <AccountChip key={a.id} active={accountId === a.id} onClick={() => setAccountId(accountId === a.id ? undefined : a.id)} className={cn(!a.enabled && "border-dashed")}>
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: a.color }} aria-hidden />
              <span className="max-w-56 truncate">{a.label}</span>
              {!a.enabled && <span className="text-muted-foreground">(désactivé)</span>}
              {(a.status === "ERROR" || a.status === "NEEDS_REAUTH") && (
                <span role="img" aria-label={`Erreur de synchronisation : ${a.lastError ?? "cause inconnue"}`} title={a.lastError ?? undefined}>
                  <TriangleAlert className="size-3.5 text-urgent" aria-hidden />
                </span>
              )}
              {a.unreadCount > 0 && (
                <span className={COUNTER}>
                  {a.unreadCount.toLocaleString("fr-FR")}
                  <span className="sr-only"> non lus</span>
                </span>
              )}
            </AccountChip>
          ))}
        </ScrollRow>
      </div>

      {/* ── Liste + volet de lecture ── */}
      <div className="flex min-h-0 flex-1">
        <section
          aria-label="Liste des emails"
          className={cn("flex w-full shrink-0 flex-col border-r border-border lg:w-[24rem] xl:w-[28rem]", selectedId && "hidden lg:flex")}
        >
          <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto" aria-busy={list.isLoading || undefined}>
            {list.isLoading && !firstFailure ? (
              <div role="status" aria-label="Chargement des messages">
                {Array.from({ length: 7 }, (_, i) => (
                  <div key={i} className="space-y-2 border-b border-border/60 py-2.5 pr-3 pl-8">
                    <div className="flex justify-between gap-3">
                      <Skeleton className="h-4 w-2/5" />
                      <Skeleton className="h-3 w-10" />
                    </div>
                    <Skeleton className="h-4 w-4/5" />
                    <Skeleton className="h-3 w-3/5" />
                  </div>
                ))}
              </div>
            ) : firstFailure ? (
              <ErrorState
                className="m-3"
                title="Impossible de charger les messages"
                description={firstFailure.message || "Vérifiez votre connexion, puis réessayez."}
                onRetry={() => void list.refetch()}
                retrying={list.isFetching}
              />
            ) : items.length === 0 ? (
              noAccount ? (
                <EmptyState
                  className="py-16"
                  icon={<Inbox />}
                  title="Aucun compte connecté"
                  description="Ajoutez un compte Gmail ou IMAP pour voir tous vos emails au même endroit."
                  action={
                    <Link href="/accounts" className={buttonVariants()}>
                      Ajouter un compte
                    </Link>
                  }
                />
              ) : hasFilters ? (
                <EmptyState
                  className="py-16"
                  icon={<Search />}
                  title="Aucun message ne correspond"
                  description="Élargissez les filtres ou changez votre recherche."
                  action={
                    <Button variant="outline" onClick={resetFilters}>
                      Effacer les filtres
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  className="py-16"
                  icon={<Inbox />}
                  title="Boîte de réception vide"
                  description="Rien à traiter pour le moment. Les nouveaux messages apparaîtront ici automatiquement."
                />
              )
            ) : (
              <>
                {items.map((e) => (
                  <EmailRow key={e.id} email={e} selected={e.id === selectedId} onSelect={openMessage} showAccount={showAccount} />
                ))}
                <div ref={sentinel} role="status" className="flex min-h-12 flex-wrap items-center justify-center gap-x-3 gap-y-1 px-3 py-1 text-xs text-muted-foreground">
                  {isFetchingNextPage ? (
                    <Loader2 className="size-4 animate-spin" aria-label="Chargement de la suite" />
                  ) : loadMoreFailed && hasNextPage ? (
                    <>
                      <span className="text-destructive">Impossible de charger la suite des messages.</span>
                      <Button variant="outline" size="sm" className="pointer-coarse:h-11" onClick={() => void fetchNextPage()}>
                        Réessayer
                      </Button>
                    </>
                  ) : hasNextPage ? (
                    ""
                  ) : (
                    `${items.length} message${items.length > 1 ? "s" : ""}`
                  )}
                </div>
              </>
            )}
          </div>
        </section>

        <section id="reading-pane" tabIndex={-1} aria-label="Lecture" className={cn("min-w-0 flex-1 outline-none", !selectedId && "hidden lg:block")}>
          <ReadingPane id={selectedId} onClose={closeMessage} />
        </section>
      </div>

      <ArchiveConfirm open={archiveId !== null} onOpenChange={(open) => !open && setArchiveId(null)} onConfirm={confirmArchive} />
    </div>
  );
}
