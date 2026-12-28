"use client";

/**
 * Écran « Automatisations » du centre de pilotage.
 * Source des actions : le registre `CENTRE_ACTIONS_LISTE` (pur, importé directement côté client, sans appel réseau).
 * Source des règles : `GET /api/seo/superviseur/centre/regles`.
 */
import { useQuery } from "@tanstack/react-query";
import { useState, useSyncExternalStore } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { CENTRE_ACTIONS_LISTE } from "@/lib/seo/superviseur/centre/registre";
import { fetchCentreRegles } from "./api";
import { ExceptionsSection } from "./automatisations-exceptions";
import {
  exceptionsDeSite,
  explicationNonAutomatisable,
  fusionnerRegle,
  libelleCout,
  regleGlobaleDe,
  REGLES_QUERY_KEY,
  varianteBadgeCout,
} from "./automatisations-logic";
import { RegleLigne, RetourAuDefautBouton } from "./automatisations-regle-ligne";
import { estNonLivre, messageErreur } from "./centre-erreurs";
import { useCentreSites } from "./centre-sites";

const GRAND_ECRAN = "(min-width: 40rem)";

function suivreLargeur(notifier: () => void) {
  const media = window.matchMedia(GRAND_ECRAN);
  media.addEventListener("change", notifier);
  return () => media.removeEventListener("change", notifier);
}

function Explication() {
  const large = useSyncExternalStore(suivreLargeur, () => window.matchMedia(GRAND_ECRAN).matches, () => false);
  const [ouvert, setOuvert] = useState(false);
  return (
    <Alert variant="info" role="none" title="Comment ça marche">
      {/* Toujours visible, même quand le détail est replié. */}
      <p className="font-medium">Un changement ne prend effet qu&apos;après « Enregistrer ».</p>
      {/* Replié sur téléphone, ouvert d'emblée sur grand écran. */}
      {!large && (
        <Button type="button" variant="link" size="sm" className="px-0" aria-expanded={ouvert} onClick={() => setOuvert((o) => !o)}>
          {ouvert ? "Masquer le détail" : "Voir le détail"}
        </Button>
      )}
      <ul hidden={!large && !ouvert} className="list-disc space-y-1 pl-5">
        <li>Les actions gratuites sont actives par défaut pour tous vos sites. Vous pouvez les désactiver partout ou site par site.</li>
        <li>
          Les actions payantes (relevés de données, intelligence artificielle) ne tournent seules que si vous les activez ET que vous fixez un plafond en
          dollars par lancement. Sans plafond, elles restent à l&apos;arrêt.
        </li>
        <li>
          Après un échec, l&apos;action est relancée automatiquement (2 fois par défaut, de 0 à 5). Pour les actions payantes, les relances restent dans le
          même plafond.
        </li>
        <li>Une règle propre à un site remplace la règle globale pour ce site.</li>
      </ul>
    </Alert>
  );
}

function Chargement() {
  return (
    <div role="status" aria-busy="true" aria-label="Chargement des automatisations" className="space-y-3">
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-6 w-56" />
      <Skeleton className="h-56 w-full rounded-xl" />
      <Skeleton className="h-56 w-full rounded-xl" />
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
      <ErrorState
        title={nonLivre ? "Les automatisations ne sont pas encore en service" : "Impossible de charger les automatisations"}
        description={nonLivre ? "Cette fonction n'est pas encore disponible sur le serveur. Réessayez plus tard." : messageErreur(err)}
        onRetry={() => void regles.refetch()}
        retrying={regles.isFetching}
      />
    );
  }

  const liste = regles.data.regles;

  return (
    <div className="space-y-8">
      <Explication />

      <section aria-labelledby="auto-globales" className="space-y-3">
        <h2 id="auto-globales" className="type-section-title">
          Règles pour tous les sites
        </h2>
        <ul className="space-y-3">
          {automatisables.map((def) => {
            const enregistree = regleGlobaleDe(liste, def.id);
            const { regle, origine } = fusionnerRegle(enregistree, undefined, def);
            const nbExceptions = exceptionsDeSite(liste).filter((r) => r.actionId === def.id).length;
            return (
              <RegleLigne
                key={`${def.id}:${JSON.stringify(enregistree ?? null)}`}
                def={def}
                siteId={null}
                actionsSupplementaires={enregistree ? <RetourAuDefautBouton actionId={def.id} siteId={null} libelle={def.libelle} /> : undefined}
                initiale={regle}
                origine={origine}
                portee={nbExceptions > 0 ? `sur tous vos sites (sauf ${nbExceptions} avec une exception, plus bas)` : "sur tous vos sites"}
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
        <h2 id="auto-ailleurs" className="type-section-title">
          Gérées ailleurs
        </h2>
        <p className="text-sm text-muted-foreground">Ces actions ont déjà leur propre planification : il n&apos;y a rien à régler ici.</p>
        <ul className="space-y-2">
          {ailleurs.map((def) => (
            <li key={def.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border bg-card p-3">
              <div className="min-w-0">
                <p className="font-medium">{def.libelle}</p>
                <p className="text-sm text-muted-foreground">{explicationNonAutomatisable(def.id)}</p>
              </div>
              <Badge variant={def.cout === "GRATUIT" ? varianteBadgeCout(def.cout) : "warning"}>{def.cout === "GRATUIT" ? libelleCout(def.cout) : `Payant · ${libelleCout(def.cout)}`}</Badge>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
