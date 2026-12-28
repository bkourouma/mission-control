"use client";

/** Messages de l'écran Backlinks : un bloc par situation, texte en français, jamais la couleur seule. */
import { Ban, KeyRound, Link2, RefreshCw, Archive } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState as UiEmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { SUBSCRIPTION_MISSING_MESSAGE } from "@/lib/seo/backlinks/types";
import type { NoticeKind } from "./screen-logic";

/** Message d'un échec de lancement. `onReread` relit le devis (cas « devis modifié »). */
export function LaunchNotice({ kind, message, onReread, rereading }: { kind: NoticeKind; message: string; onReread: () => void; rereading?: boolean }) {
  switch (kind) {
    case "subscription_missing":
      return (
        <Alert variant="warning" icon={<KeyRound />} title="Souscription Backlinks absente">
          <p>{SUBSCRIPTION_MISSING_MESSAGE}</p>
        </Alert>
      );
    case "not_configured":
      return (
        <Alert variant="warning" icon={<KeyRound />} title="Le service de mesure DataForSEO n’est pas connecté">
          <p>Demandez à la personne qui administre l’application de le connecter pour lancer un relevé. Les données déjà enregistrées restent consultables.</p>
        </Alert>
      );
    case "cap_reached":
      return (
        <Alert variant="warning" icon={<Ban />} title="Plafond mensuel atteint">
          <p>{message}</p>
          <p>Le relevé n’a pas été lancé et rien n’a été facturé. Les données de moins de 30 jours restent utilisables sans coût.</p>
        </Alert>
      );
    case "cost_changed":
      return (
        <Alert
          variant="warning"
          icon={<RefreshCw />}
          title="Le devis a changé"
          action={
            <Button type="button" variant="outline" size="sm" onClick={onReread} loading={rereading}>
              <RefreshCw aria-hidden /> Relire le devis
            </Button>
          }
        >
          <p>Le coût du relevé n’est plus celui que vous avez validé. Rien n’a été facturé. Relisez le devis avant de confirmer à nouveau.</p>
        </Alert>
      );
    case "site_archived":
      return (
        <Alert variant="warning" icon={<Archive />} title="Site archivé">
          <p>Ce site est archivé : aucun relevé ne peut être lancé. Désarchivez-le pour reprendre le suivi.</p>
        </Alert>
      );
    default:
      return (
        <Alert variant="warning" title="Le relevé a échoué">
          <p>{message}</p>
          <p>Si un montant a été engagé, il apparaîtra dans la dépense du mois. Vous pouvez réessayer.</p>
        </Alert>
      );
  }
}

/** Succès d'un relevé. */
export function SuccessNotice({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <Alert
      variant="success"
      title="Relevé terminé"
      action={
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Fermer
        </Button>
      }
    >
      <p>{message}</p>
    </Alert>
  );
}

/** État vide : aucun relevé encore. */
export function EmptyState({ domain }: { domain: string }) {
  return (
    <UiEmptyState
      bordered
      headingLevel={2}
      icon={<Link2 />}
      title="Aucun relevé de backlinks pour le moment"
      description={`Cet écran montre quels autres sites font un lien vers ${domain || "votre site"}. Pour le remplir, lancez un premier relevé avec le panneau ci-dessus : le coût vous est présenté avant tout envoi.`}
    />
  );
}

/** Erreur de lecture avec « Réessayer ». */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <ErrorState title="Impossible de charger les backlinks" description={message} onRetry={onRetry} />;
}

/** Note de méthode permanente. */
export function MethodNote() {
  return (
    <p className="type-caption text-muted-foreground">
      Les données viennent de DataForSEO. Un relevé n’est jamais lancé automatiquement : il est payant et se lance uniquement sur votre demande, après confirmation du coût. L’autorité du domaine est une estimation de DataForSEO, pas une mesure officielle de Google.
    </p>
  );
}
