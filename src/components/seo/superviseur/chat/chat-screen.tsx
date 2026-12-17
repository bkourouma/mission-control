"use client";

/**
 * Écran « Discussion » du centre de pilotage : liste des conversations à gauche (panneau repliable sur téléphone), fil, budget
 * et saisie à droite. Tout l'état vient de `useChatDiscussion` ; ici on ne fait que disposer les briques.
 *
 * Hauteur : le shell du module SEO (`src/app/seo/layout.tsx`) ne donne pas de hauteur fixe au contenu (la page défile avec la
 * fenêtre). L'écran prend donc une hauteur propre, `100dvh` moins l'en-tête et les onglets (environ 12 rem), au moins 32 rem :
 * le fil défile seul et la saisie reste visible en bas.
 */
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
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
      <div className="flex min-h-0 flex-1 items-center justify-center p-4">
        <div role="alert" className="flex max-w-md flex-col items-center gap-3 text-center">
          <p className="text-sm text-muted-foreground">{introuvable ? LIBELLES.conversationIntrouvable : LIBELLES.chargementErreur}</p>
          {introuvable ? (
            <Link
              href={hrefSansConversation(pathname, searchParams.toString())}
              replace
              scroll={false}
              className={cn(buttonVariants({ variant: "outline" }), "min-h-9")}
            >
              {LIBELLES.nouvelle}
            </Link>
          ) : (
            <Button type="button" variant="outline" onClick={() => void detailQuery.refetch()}>
              {LIBELLES.reessayer}
            </Button>
          )}
        </div>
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
    <div className="flex h-[calc(100dvh-12rem)] min-h-[32rem] flex-col gap-3 lg:flex-row">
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
        occupe={d.occupe}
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
