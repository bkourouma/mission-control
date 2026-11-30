"use client";

/**
 * Écran « Automatisations » du centre de pilotage.
 * Source des actions : le registre `CENTRE_ACTIONS_LISTE` (pur, importé directement côté client, sans appel réseau).
 * Source des règles : `GET /api/seo/superviseur/centre/regles`.
 */
import { useQuery } from "@tanstack/react-query";
import { Workflow } from "lucide-react";
import { EmptyState } from "@/components/seo/ui/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CENTRE_ACTIONS_LISTE } from "@/lib/seo/superviseur/centre/registre";
import { fetchCentreRegles } from "./api";
import { ExceptionsSection } from "./automatisations-exceptions";
import {
  explicationNonAutomatisable,
  fusionnerRegle,
  libelleCout,
  regleGlobaleDe,
  REGLES_QUERY_KEY,
  varianteBadgeCout,
} from "./automatisations-logic";
import { RegleLigne, RetourAuDefautBouton } from "./automatisations-regle-ligne";
import { estNonLivre } from "./centre-erreurs";
import { useCentreSites } from "./centre-sites";

function Explication() {
  return (
    <aside className="space-y-2 rounded-lg border bg-muted/40 p-4 text-sm" aria-label="Comment fonctionnent les automatisations">
      <p className="font-medium">Comment ça marche</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Les actions gratuites sont actives par défaut pour tous vos sites. Vous pouvez les désactiver partout ou site par site.</li>
        <li>
          Les actions payantes (DataForSEO, IA, Claude) ne tournent seules que si vous les activez ET que vous fixez un plafond en dollars
          par lancement. Sans plafond, elles restent à l&apos;arrêt.
        </li>
        <li>
          Après un échec, l&apos;action est relancée automatiquement (2 fois par défaut, de 0 à 5). Pour les actions payantes, les relances
          restent dans le même plafond.
        </li>
        <li>Une règle propre à un site remplace la règle globale pour ce site.</li>
      </ul>
    </aside>
  );
}

function Chargement() {
  return (
    <div role="status" aria-busy="true" aria-label="Chargement des automatisations" className="space-y-3">
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

export function AutomatisationsScreen() {
  const regles = useQuery({ queryKey: REGLES_QUERY_KEY, queryFn: fetchCentreRegles, retry: false, refetchOnWindowFocus: false });
  const sites = useCentreSites();
  const automatisables = CENTRE_ACTIONS_LISTE.filter((d) => d.automatisable);
  const ailleurs = CENTRE_ACTIONS_LISTE.filter((d) => !d.automatisable);

  if (regles.isPending) return <Chargement />;

  if (regles.isError) {
    const err = regles.error;
    const nonLivre = estNonLivre(err);
    return (
      <EmptyState
        icon={Workflow}
        tone="error"
        title={nonLivre ? "Les automatisations ne sont pas encore en service" : "Impossible de charger les automatisations"}
        description={nonLivre ? "Cette fonction n'est pas encore disponible sur le serveur. Réessayez plus tard." : err instanceof Error ? err.message : "Une erreur est survenue."}
        action={
          <Button type="button" variant="outline" onClick={() => void regles.refetch()}>
            Réessayer
          </Button>
        }
      />
    );
  }

  const liste = regles.data.regles;

  return (
    <div className="space-y-8">
      <Explication />

      <section aria-labelledby="auto-globales" className="space-y-3">
        <h2 id="auto-globales" className="text-base font-semibold">
          Règles pour tous les sites
        </h2>
        <ul className="space-y-3">
          {automatisables.map((def) => {
            const enregistree = regleGlobaleDe(liste, def.id);
            const { regle, origine } = fusionnerRegle(enregistree, undefined, def);
            return (
              <RegleLigne
                key={`${def.id}:${JSON.stringify(enregistree ?? null)}`}
                def={def}
                siteId={null}
                actionsSupplementaires={enregistree ? <RetourAuDefautBouton actionId={def.id} siteId={null} libelle={def.libelle} /> : undefined}
                initiale={regle}
                origine={origine}
                titre={
                  <>
                    {def.libelle}
                    <span className="block text-sm font-normal text-muted-foreground">{def.description}</span>
                  </>
                }
              />
            );
          })}
        </ul>
      </section>

      <ExceptionsSection regles={liste} defs={automatisables} sites={sites.data} />

      <section aria-labelledby="auto-ailleurs" className="space-y-3">
        <h2 id="auto-ailleurs" className="text-base font-semibold">
          Gérées ailleurs
        </h2>
        <p className="text-sm text-muted-foreground">Ces actions ont déjà leur propre planification : il n&apos;y a rien à régler ici.</p>
        <ul className="space-y-2">
          {ailleurs.map((def) => (
            <li key={def.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border p-3">
              <div className="min-w-0">
                <p className="font-medium">{def.libelle}</p>
                <p className="text-sm text-muted-foreground">{explicationNonAutomatisable(def.id)}</p>
              </div>
              <Badge variant={varianteBadgeCout(def.cout)}>{libelleCout(def.cout)}</Badge>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
