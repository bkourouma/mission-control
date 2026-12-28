"use client";

/**
 * Écran « Discussion » du centre de pilotage : liste des conversations à gauche (tiroir en dessous de « xl »), fil, budget
 * et saisie à droite. Tout l'état vient de `useChatDiscussion` ; ici on ne fait que disposer les briques.
 *
 * Hauteur : la page défile avec la fenêtre ; `useHauteurEcran` donne à l'écran la place restante sous les titres et onglets,
 * pour que le fil défile seul et que la saisie reste visible.
 */
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { ApiError } from "@/lib/api-client";
import { BudgetBandeau } from "./budget-bandeau";
import { BudgetDialog } from "./budget-dialog";
import { afficherSquelette } from "./chat-etat-logic";
import { titreAffiche } from "./chat-formats";
import { LIBELLES } from "./chat-libelles";
import { ConversationsPanel } from "./conversations-panel";
import { LIBELLES_CONVERSATIONS, libellePortee } from "./conversations-logic";
import { EtatVide } from "./etat-vide";
import { FilDiscussion } from "./fil-discussion";
import { Saisie } from "./saisie";
import { useHauteurEcran } from "./use-hauteur-ecran";
import { usePiecesJointes } from "./use-pieces-jointes";
import { hrefSansConversation, useChatDiscussion } from "./use-chat-discussion";

export function ChatScreen() {
  const d = useChatDiscussion();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [texte, setTexte] = useState("");
  const [budgetOuvert, setBudgetOuvert] = useState(false);
  const saisieRef = useRef<HTMLTextAreaElement | null>(null);
  const pj = usePiecesJointes(d.conversationId);
  const ecranRef = useHauteurEcran();

  const { state, detailQuery, conversationId } = d;
  const detail = detailQuery.data;
  const erreurDetail = conversationId !== null && detailQuery.isError ? detailQuery.error : null;
  const introuvable = erreurDetail instanceof ApiError && erreurDetail.status === 404;
  // Le détail est arrivé mais pas encore posé dans le fil (un rendu) : évite un éclair d'écran d'accueil.
  const chargement = afficherSquelette({
    conversationId,
    enAttenteAdresse: d.enAttenteAdresse,
    detailEnAttente: detailQuery.isPending,
    detailArrive: detail !== undefined,
    detailAMessages: (detail?.messages.length ?? 0) > 0,
    state,
  });

  const choisirExemple = (exemple: string) => {
    setTexte(exemple);
    saisieRef.current?.focus();
  };

  const envoyer = () => {
    const contenu = texte;
    const jointes = pj.instantane();
    setTexte("");
    pj.vider();
    void d.envoyer(contenu, jointes).then((parti) => {
      if (!parti) setTexte((actuel) => (actuel === "" ? contenu : actuel));
    });
  };

  const titre = titreAffiche(detail?.conversation.title);
  const portee = detail ? libellePortee(detail.conversation, d.sites) : null;

  let zoneFil;
  if (erreurDetail) {
    zoneFil = (
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {introuvable ? (
          <ErrorState
            title={LIBELLES.conversationIntrouvable}
            description="Elle a peut-être été supprimée."
            action={
              <Link href={hrefSansConversation(pathname, searchParams.toString())} replace scroll={false} className={buttonVariants({ variant: "outline" })}>
                {LIBELLES.nouvelle}
              </Link>
            }
          />
        ) : (
          <ErrorState title={LIBELLES.chargementErreur} onRetry={() => void detailQuery.refetch()} retrying={detailQuery.isFetching} />
        )}
      </div>
    );
  } else {
    zoneFil = (
      <FilDiscussion
        messages={state.messages}
        phase={state.phase}
        erreur={state.erreur}
        sites={d.sites ?? []}
        maintenant={d.maintenant}
        peutRenvoyer={d.peutRenvoyer}
        onConfirmer={d.confirmer}
        onRefuser={d.refuser}
        onRenvoyer={d.renvoyer}
        onEffacerErreur={d.effacerErreur}
        onActualiser={d.actualiser}
        chargement={chargement}
        vide={<EtatVide onChoisir={choisirExemple} desactive={d.blocage !== null} />}
      />
    );
  }

  return (
    <div
      ref={ecranRef}
      className="flex h-[var(--chat-hauteur,calc(100dvh-20rem))] min-h-[20rem] min-w-0 flex-col gap-3 lg:h-[var(--chat-hauteur,calc(100dvh-14rem))] lg:min-h-[28rem] xl:flex-row"
    >
      <ConversationsPanel
        conversations={d.conversationsQuery.data ?? []}
        chargement={d.conversationsQuery.isPending}
        erreur={d.conversationsQuery.isError ? LIBELLES.listeErreur : null}
        selectionId={conversationId}
        attentes={d.attentes}
        archivees={d.archivees}
        onToggleArchivees={d.basculerArchivees}
        onSelect={d.selectionner}
        onCreate={d.creerConversation}
        onRename={d.renommer}
        onArchive={d.archiver}
        onDelete={d.supprimer}
        onRetry={() => void d.conversationsQuery.refetch()}
        sites={d.sites}
      />
      <section aria-label={LIBELLES.titreFil} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card">
        <header className="flex flex-col gap-0.5 border-b px-3 py-2 sm:px-4">
          <h2 className="truncate font-heading text-base font-medium">{conversationId ? titre : LIBELLES.nouvelleTitre}</h2>
          {portee ? (
            <p className="truncate text-xs text-muted-foreground">
              {LIBELLES_CONVERSATIONS.portee}
              {portee}
            </p>
          ) : null}
        </header>
        <BudgetBandeau
          etat={d.etat}
          chargement={d.etatQuery.isPending}
          erreur={d.etatQuery.isError}
          onModifier={() => setBudgetOuvert(true)}
          onReessayer={() => void d.etatQuery.refetch()}
        />
        {zoneFil}
        <Saisie
          valeur={texte}
          onChange={setTexte}
          onEnvoyer={envoyer}
          onArreter={d.arreter}
          enFlux={state.phase === "flux"}
          blocage={d.blocage}
          inputRef={saisieRef}
          pieces={pj.pieces}
          onAjouterPieces={(f) => void pj.ajouter(f)}
          onRetirerPiece={pj.retirer}
          joindrePossible={d.conversationId !== null}
          depotEnCours={pj.depotEnCours}
        />
      </section>
      <BudgetDialog open={budgetOuvert} onOpenChange={setBudgetOuvert} etat={d.etat} onEnregistrer={d.enregistrerPlafond} />
    </div>
  );
}
