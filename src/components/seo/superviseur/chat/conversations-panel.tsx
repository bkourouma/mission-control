"use client";

import { Archive, ArchiveRestore, MessagesSquare, MoreHorizontal, Pencil, Plus, ShieldQuestion, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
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
  const { conversations, chargement, erreur, archivees, attentes, onToggleArchivees, onRetry } = props;
  const [tiroirOuvert, setTiroirOuvert] = useState(false);
  const [cible, setCible] = useState<CibleDialogue>(null);
  const visibles = conversationsVisibles(conversations, archivees);
  const fermerDialogue = (open: boolean) => {
    if (!open) setCible(null);
  };
  // Un dialogue ouvert depuis le tiroir le referme : jamais deux panneaux superposés.
  const ouvrirDialogue = (suivante: CibleDialogue) => {
    setTiroirOuvert(false);
    setCible(suivante);
  };
  const boutonNouvelle = (className: string) => (
    <Button type="button" className={className} onClick={() => ouvrirDialogue({ type: "creer" })}>
      <Plus aria-hidden />
      {LIBELLES.nouvelle}
    </Button>
  );

  const contenu = (
    <>
      <Button type="button" variant="ghost" className="w-full justify-start text-muted-foreground" aria-pressed={archivees} onClick={onToggleArchivees}>
        {archivees ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
        {archivees ? LIBELLES.masquerArchivees : LIBELLES.voirArchivees}
      </Button>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Liste
          {...props}
          visibles={visibles}
          onChoisir={(id) => {
            props.onSelect(id);
            setTiroirOuvert(false);
          }}
          onRenommer={(c) => ouvrirDialogue({ type: "renommer", id: c.id, titre: c.title })}
          onSupprimer={(c) => ouvrirDialogue({ type: "supprimer", id: c.id })}
          chargement={chargement}
          erreur={erreur}
          onRetry={onRetry}
        />
      </div>
    </>
  );

  return (
    <aside className="flex shrink-0 gap-2 xl:h-full xl:w-72 xl:flex-col" aria-label={LIBELLES.listeTitre}>
      <div className="flex w-full min-w-0 gap-2 xl:hidden">
        <Sheet open={tiroirOuvert} onOpenChange={setTiroirOuvert}>
          <SheetTrigger render={<Button type="button" variant="outline" className="min-w-0 flex-1 justify-start" />}>
            <MessagesSquare aria-hidden />
            <span className="truncate">{LIBELLES.afficherListe}</span>
            {attentes.size > 0 ? (
              <Badge variant="warning" className="ml-auto">
                <ShieldQuestion aria-hidden />
                {LIBELLES.attenteCourte}
              </Badge>
            ) : null}
          </SheetTrigger>
          <SheetContent side="left" responsive>
            <SheetHeader>
              <SheetTitle>{LIBELLES.listeTitre}</SheetTitle>
            </SheetHeader>
            <SheetBody className="flex flex-col gap-2">{contenu}</SheetBody>
          </SheetContent>
        </Sheet>
        {boutonNouvelle("shrink-0")}
      </div>
      <div className="hidden min-h-0 flex-1 flex-col gap-2 rounded-xl border bg-card p-2 xl:flex">
        {boutonNouvelle("w-full")}
        {contenu}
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
        <Button type="button" variant="outline" onClick={onRetry}>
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
              className="flex min-h-12 min-w-0 flex-1 flex-col items-start gap-0.5 rounded-lg px-2.5 py-1.5 pr-10 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:pr-12"
            >
              <span className="flex w-full min-w-0 items-center gap-1.5">
                {attentes.has(c.id) && (
                  <span title={LIBELLES.confirmationAttend} className="inline-flex shrink-0 items-center">
                    <ShieldQuestion aria-hidden className="size-4 text-warning" />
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
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`${LIBELLES.menuActions}${"\u00a0"}: ${titreAffiche(c.title)}`}
                    className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground"
                  />
                }
              >
                <MoreHorizontal aria-hidden />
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
