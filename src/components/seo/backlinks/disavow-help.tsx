import { ExternalLink } from "lucide-react";
import { DISAVOW_WARNING, GOOGLE_DISAVOW_TOOL_URL } from "@/lib/seo/backlinks/disavow";

/** Encadré « Où déposer ce fichier » et rappel de prudence. */
export function DisavowHelp() {
  return (
    <div className="space-y-3">
      <section aria-labelledby="disavow-warning" className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm">
        <h3 id="disavow-warning" className="font-medium">
          À utiliser avec prudence
        </h3>
        <p className="mt-1 text-muted-foreground">{DISAVOW_WARNING}</p>
      </section>
      <section aria-labelledby="disavow-where" className="rounded-xl border border-border bg-card px-4 py-3 text-sm">
        <h3 id="disavow-where" className="font-medium">
          Où déposer ce fichier
        </h3>
        <ol className="mt-1 list-decimal space-y-1 pl-5 text-muted-foreground">
          <li>L&apos;application n&apos;envoie rien à Google : elle tient la liste et prépare le fichier.</li>
          <li>
            Téléchargez le fichier, puis déposez-le dans{" "}
            <a href={GOOGLE_DISAVOW_TOOL_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2">
              l&apos;outil de désaveu de Google Search Console
              <ExternalLink className="size-3" aria-hidden />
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
