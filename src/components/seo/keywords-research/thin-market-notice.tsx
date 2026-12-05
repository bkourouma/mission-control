import { Globe2, Info } from "lucide-react";
import { isAbortError } from "@/components/seo/writing/service-error";
import { ServiceNotice } from "@/components/seo/writing/service-notice";
import { Button } from "@/components/ui/button";
import type { IdeasFetched } from "./api-types";
import { ideasCountLabel, resultOriginLabel, widenedVolumesLabel, type WideningOffer } from "./ideas-screen-logic";
import { IdeasTable } from "./ideas-table";

const NO_SELECTION: ReadonlySet<string> = new Set<string>();
const noop = () => undefined;

/**
 * Avertissement « peu de données » d'un résultat d'idées, avec la proposition d'élargir au marché de référence de la
 * même langue. Le devis est sur le bouton ; rien n'est appelé tant que l'utilisateur ne clique pas (`onWiden`).
 */
export function ThinMarketNotice({
  offer,
  onWiden,
  busy = false,
  error = null,
  siteId,
}: {
  offer: WideningOffer;
  onWiden: () => void;
  /** Vrai pendant la recherche élargie (bouton désactivé). */
  busy?: boolean;
  error?: unknown;
  siteId: string;
}) {
  return (
    <section aria-label="Peu de données de recherche" className="min-w-0 space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3">
      <p className="flex min-w-0 items-start gap-2 text-sm font-medium">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span className="min-w-0">{offer.title}</span>
      </p>
      <p className="max-w-prose text-sm text-muted-foreground">{offer.detail}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy} aria-busy={busy || undefined} onClick={onWiden}>
          <Globe2 aria-hidden />
          {offer.buttonLabel}
        </Button>
        {busy && (
          <span role="status" className="text-xs text-muted-foreground">
            Recherche élargie en cours…
          </span>
        )}
      </div>
      {error !== null && error !== undefined && !isAbortError(error) && <ServiceNotice error={error} service="labs" siteId={siteId} />}
    </section>
  );
}

/**
 * Idées élargies au marché de référence : étiquetées par marché, volumes annoncés comme ceux de ce marché. Table en
 * lecture seule (ni sélection, ni envoi vers le suivi ou une liste) : ces volumes ne décrivent pas le pays du site.
 */
export function WidenedIdeasPanel({ result, marketLabel }: { result: IdeasFetched; marketLabel: string }) {
  return (
    <section aria-label={`Idées élargies : ${marketLabel}`} className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
      <header className="min-w-0 space-y-1">
        <h3 className="text-sm font-semibold">Idées élargies · marché de référence : {marketLabel}</h3>
        <p className="text-xs text-muted-foreground">
          {widenedVolumesLabel(result)}, pas dans le pays du site : une indication de la demande dans la même langue, à vérifier avant d’en faire une page.
        </p>
        <p className="text-xs tabular-nums text-muted-foreground">
          {ideasCountLabel(result.ideas.length, result.ideas.length, result.total)} · {resultOriginLabel(result)}
        </p>
      </header>
      <IdeasTable ideas={result.ideas} selected={NO_SELECTION} onSelectionChange={noop} selectable={false} marketLabel={marketLabel} />
    </section>
  );
}
