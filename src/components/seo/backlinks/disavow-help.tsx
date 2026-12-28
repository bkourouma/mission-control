import { ExternalLink } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { DISAVOW_WARNING, GOOGLE_DISAVOW_TOOL_URL } from "@/lib/seo/backlinks/disavow";

/** Encadré « Où déposer ce fichier » et rappel de prudence. */
export function DisavowHelp() {
  return (
    <div className="space-y-3">
      <Alert variant="warning" role="none" title="À utiliser avec prudence">
        <p>{DISAVOW_WARNING}</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Désavouer, c&apos;est demander à Google de ne plus tenir compte d&apos;un lien. Le lien lui-même reste sur l&apos;autre site.</li>
          <li>En cas de doute, ne désavouez rien : un mauvais choix peut faire reculer votre site dans les résultats.</li>
          <li>Pour revenir en arrière, retirez l&apos;entrée, puis déposez le nouveau fichier chez Google.</li>
        </ul>
      </Alert>
      <section aria-labelledby="disavow-where" className="rounded-xl border border-border bg-card px-4 py-3 text-sm">
        <h3 id="disavow-where" className="type-card-title">
          Où déposer ce fichier
        </h3>
        <ol className="mt-1 list-decimal space-y-1 pl-5 text-muted-foreground">
          <li>L&apos;application n&apos;envoie rien à Google : elle tient la liste et prépare le fichier.</li>
          <li>
            Téléchargez le fichier, puis déposez-le dans{" "}
            <a href={GOOGLE_DISAVOW_TOOL_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline underline-offset-2">
              l&apos;outil de désaveu de Google Search Console
              <ExternalLink className="ml-1 inline size-3" aria-hidden />
              <span className="sr-only"> (s&apos;ouvre dans un nouvel onglet)</span>
            </a>
            , en choisissant la propriété de votre site.
          </li>
          <li>Un nouveau fichier remplace le précédent chez Google : envoyez donc toujours la liste complète, jamais seulement les nouveautés.</li>
        </ol>
      </section>
    </div>
  );
}
