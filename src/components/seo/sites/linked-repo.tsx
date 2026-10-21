import { ExternalLink, GitBranch } from "lucide-react";
import type { LinkedRepoDto } from "@/lib/seo/sites-types";

/** Dépôt GitHub qui contient le code du site : lecture seule (le lien se règle depuis l'onglet Agent SEO). */
export function LinkedRepo({ repo }: { repo: LinkedRepoDto | null }) {
  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
      <p className="flex items-center gap-2 text-sm font-medium">
        <GitBranch className="size-4 text-muted-foreground" aria-hidden />
        Dépôt GitHub lié
      </p>
      {repo ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <a
            href={repo.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-sm font-mono text-xs break-all text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:py-2"
          >
            {repo.fullName}
            <ExternalLink className="size-3" aria-hidden />
            <span className="sr-only">(s&apos;ouvre dans un nouvel onglet)</span>
          </a>
          <span className="text-xs text-muted-foreground">Projet : {repo.projectName}</span>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Aucun dépôt relié. Le lien se règle depuis l&apos;onglet Agent SEO.</p>
      )}
    </div>
  );
}
