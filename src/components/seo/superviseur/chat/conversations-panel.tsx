"use client";

import { Archive, ArchiveRestore, ChevronDown, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { CentreSiteRef } from "../centre/centre-sites";
import { dateComplete, dateRelative, titreAffiche } from "./chat-formats";
import { LIBELLES } from "./chat-libelles";
import type { ChatConversationDto } from "./chat-types";
import { NouvelleConversationDialog, RenommerDialog, SupprimerDialog } from "./conversation-dialogs";
import { conversationsVisibles, dateReference, estSelectionnee, LIBELLES_CONVERSATIONS, libellePortee } from "./conversations-logic";

export interface ConversationsPanelProps {
  conversations: ChatConversationDto[];
  chargement: boolean;
  erreur: string | null;
  selectionId: string | null;
  /** Identifiants des conversations où une confirmation attend une réponse. */
  attentes: ReadonlySet<string>;
  /** Vrai : la liste montre les conversations archivées. */
  archivees: boolean;
  onToggleArchivees: () => void;
  onSelect: (id: string) => void;
  onCreate: (siteId: string | null) => Promise<void> | void;
  onRename: (id: string, titre: string) => Promise<void> | void;
  onArchive: (id: string, archivee: boolean) => void;
  onDelete: (id: string) => Promise<void> | void;
  onRetry: () => void;
  sites: CentreSiteRef[] | undefined;
  /** Une action est en cours : les boutons sont désactivés. */
  occupe: boolean;
}

type CibleDialogue = { type: "creer" } | { type: "renommer"; id: string; titre: string } | { type: "supprimer"; id: string } | null;

const MS_MINUTE = 60_000;

/** Date courante, rafraîchie chaque minute (état initial calculé une seule fois). */
function useMaintenant(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), MS_MINUTE);
    return () => clearInterval(id);
  }, []);
  return now;
}

export function ConversationsPanel(props: ConversationsPanelProps) {
  const { conversations, chargement, erreur, archivees, occupe, onToggleArchivees, onRetry } = props;
  const [deplie, setDeplie] = useState(false);
  const [cible, setCible] = useState<CibleDialogue>(null);
  const panneauId = useId();
  const visibles = conversationsVisibles(conversations, archivees);
  const fermerDialogue = (open: boolean) => {
    if (!open) setCible(null);
  };

  return (
    <aside className="flex flex-col gap-2 lg:h-full lg:w-[19rem] lg:shrink-0" aria-label={LIBELLES.listeTitre}>
      <Button
        type="button"
        variant="outline"
        className="min-h-9 justify-between lg:hidden"
        aria-expanded={deplie}
        aria-controls={panneauId}
        onClick={() => setDeplie((v) => !v)}
      >
        {deplie ? LIBELLES.masquerListe : LIBELLES.afficherListe}
        <ChevronDown className={cn("transition-transform motion-reduce:transition-none", deplie && "rotate-180")} aria-hidden />
      </Button>
      <div
        id={panneauId}
        className={cn("min-h-0 flex-col gap-2 rounded-xl border bg-card p-2 lg:flex lg:flex-1", deplie ? "flex" : "hidden")}
      >
        <div className="flex flex-col gap-1">
          <Button type="button" className="min-h-9 w-full" disabled={occupe} onClick={() => setCible({ type: "creer" })}>
            <Plus aria-hidden />
            {LIBELLES.nouvelle}
          </Button>
          <Button type="button" variant="ghost" size="sm" className="min-h-9 w-full justify-start text-muted-foreground" aria-pressed={archivees} onClick={onToggleArchivees}>
            {archivees ? LIBELLES.masquerArchivees : LIBELLES.voirArchivees}
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Liste {...props} visibles={visibles} onChoisir={(id) => { props.onSelect(id); setDeplie(false); }} onRenommer={(c) => setCible({ type: "renommer", id: c.id, titre: c.title })} onSupprimer={(c) => setCible({ type: "supprimer", id: c.id })} chargement={chargement} erreur={erreur} onRetry={onRetry} />
        </div>
      </div>

      <NouvelleConversationDialog open={cible?.type === "creer"} onOpenChange={fermerDialogue} sites={props.sites} onSubmit={props.onCreate} />
      <RenommerDialog
        open={cible?.type === "renommer"}
        onOpenChange={fermerDialogue}
        titreActuel={cible?.type === "renommer" ? cible.titre : ""}
        onSubmit={(titre) => (cible?.type === "renommer" ? props.onRename(cible.id, titre) : undefined)}
      />
      <SupprimerDialog open={cible?.type === "supprimer"} onOpenChange={fermerDialogue} onConfirm={() => (cible?.type === "supprimer" ? props.onDelete(cible.id) : undefined)} />
    </aside>
  );
}

function Liste({
  visibles,
  chargement,
  erreur,
  archivees,
  selectionId,
  attentes,
  sites,
  occupe,
  onChoisir,
  onRenommer,
  onSupprimer,
  onArchive,
  onRetry,
}: ConversationsPanelProps & {
  visibles: ChatConversationDto[];
  onChoisir: (id: string) => void;
  onRenommer: (c: ChatConversationDto) => void;
  onSupprimer: (c: ChatConversationDto) => void;
}) {
  const now = useMaintenant();

  if (erreur) {
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-2 text-sm">
        <p className="text-destructive">{LIBELLES.listeErreur}</p>
        <Button type="button" variant="outline" size="sm" className="min-h-9" onClick={onRetry}>
          {LIBELLES.reessayer}
        </Button>
      </div>
    );
  }
  if (chargement) {
    return (
      <div className="flex flex-col gap-2 p-1" role="status" aria-busy="true">
        <span className="sr-only">{LIBELLES_CONVERSATIONS.chargementListe}</span>
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-12 w-full" aria-hidden />
        ))}
      </div>
    );
  }
  if (visibles.length === 0) {
    return <p className="p-3 text-sm text-muted-foreground">{archivees ? LIBELLES.listeVideArchivees : LIBELLES.listeVide}</p>;
  }
  return (
    <ul className="flex flex-col gap-0.5" aria-label={archivees ? LIBELLES_CONVERSATIONS.listeAriaArchivees : LIBELLES.listeAria}>
      {visibles.map((c) => {
        const selectionnee = estSelectionnee(c.id, selectionId);
        const ref = dateReference(c);
        const portee = c.siteId !== null ? libellePortee(c, sites) : null;
        const archivee = c.archivedAt !== null;
        return (
          <li key={c.id} className={cn("group/conv relative flex items-center rounded-lg", selectionnee ? "bg-muted" : "hover:bg-muted/60")}>
            <button
              type="button"
              aria-current={selectionnee ? "true" : undefined}
              onClick={() => onChoisir(c.id)}
              className="flex min-h-12 min-w-0 flex-1 flex-col items-start gap-0.5 rounded-lg px-2.5 py-1.5 pr-10 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="flex w-full min-w-0 items-center gap-1.5">
                {attentes.has(c.id) && (
                  <span title={LIBELLES.confirmationAttend} className="inline-flex shrink-0 items-center">
                    <span aria-hidden className="size-2 rounded-full bg-amber-500 ring-2 ring-amber-500/30" />
                    <span className="sr-only">{LIBELLES.confirmationAttend}</span>
                  </span>
                )}
                <span className={cn("truncate text-sm", selectionnee ? "font-semibold" : "font-medium")}>{titreAffiche(c.title)}</span>
              </span>
              <span className="flex w-full min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                <span title={dateComplete(ref)} suppressHydrationWarning className="shrink-0">
                  {dateRelative(ref, now)}
                </span>
                {archivee && <span className="shrink-0">· {LIBELLES.archivee}</span>}
                {portee !== null && (
                  <span className="min-w-0 truncate" title={`${LIBELLES_CONVERSATIONS.portee}${portee}`}>
                    · {portee}
                  </span>
                )}
              </span>
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={occupe}
                aria-label={`${LIBELLES.menuActions}${"\u00a0"}: ${titreAffiche(c.title)}`}
                className="absolute top-1/2 right-1 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-background hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 pointer-coarse:size-10"
              >
                <MoreHorizontal className="size-4" aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                <DropdownMenuItem onClick={() => onRenommer(c)}>
                  <Pencil aria-hidden />
                  {LIBELLES.renommer}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onArchive(c.id, !archivee)}>
                  {archivee ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
                  {archivee ? LIBELLES.desarchiver : LIBELLES.archiver}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onClick={() => onSupprimer(c)}>
                  <Trash2 aria-hidden />
                  {LIBELLES.supprimer}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        );
      })}
    </ul>
  );
}
