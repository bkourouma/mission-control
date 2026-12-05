import { ExternalLink } from "lucide-react";
import { pagePath, safeExternalUrl } from "../logic";

export function PageCell({ url }: { url: string | null }) {
  if (!url) return <span className="text-muted-foreground">—</span>;
  const href = safeExternalUrl(url);
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="block min-w-0 truncate" title={url}>
        {pagePath(url)}
      </span>
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Ouvrir ${url} dans un nouvel onglet`}
          className="shrink-0 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <ExternalLink className="size-3.5" aria-hidden />
        </a>
      ) : null}
    </span>
  );
}
