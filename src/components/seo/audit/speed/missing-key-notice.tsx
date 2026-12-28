import { Alert } from "@/components/ui/alert";

/** Message affiché quand la clé PageSpeed Insights est absente. N'affiche et ne lit jamais aucune valeur d'environnement. */
export function MissingKeyNotice({ className }: { className?: string }) {
  return (
    <Alert variant="info" title="La clé PageSpeed Insights n'est pas configurée : le nombre de mesures est limité." className={className}>
      <p className="text-muted-foreground">
        Les mesures fonctionnent quand même, mais Google peut en refuser une quand la limite est atteinte. Votre prestataire technique (ou
        l&apos;administrateur) peut ajouter la clé pour lever cette limite.
      </p>
    </Alert>
  );
}
