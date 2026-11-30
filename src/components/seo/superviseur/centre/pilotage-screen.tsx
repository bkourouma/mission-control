"use client";

import { AlertTriangle, ArrowRight, Gauge, Loader2, RefreshCw, Search } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/seo/ui/empty-state";
import { cn } from "@/lib/utils";
import type { CentreActionId } from "@/lib/seo/superviseur/centre/types";
import { ageLabel } from "../logic";
import { LancementBarre } from "./lancement-barre";
import { useLancement } from "./lancement-controleur";
import { PilotageCartes } from "./pilotage-cartes";
import { PilotageGrille } from "./pilotage-grille";
import {
  FILTRES_PAR_DEFAUT,
  actionsOrdonnees,
  compterCellules,
  filtrerSites,
  filtresActifs,
  regrouperParRubrique,
  type FiltresPilotage,
} from "./pilotage-logic";
import { useCentreEtat } from "./use-centre-etat";
import { vueHref } from "./vues";

const CARTE =
  "flex min-w-0 flex-col gap-1 rounded-xl border bg-card p-3 text-left outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10";

function Compteur({
  label,
  valeur,
  ton,
  actif,
  onClick,
  aide,
}: {
  label: string;
  valeur: number;
  ton?: "danger" | "info";
  actif?: boolean;
  onClick?: () => void;
  aide: string;
}) {
  const couleur = valeur > 0 ? (ton === "danger" ? "text-destructive" : ton === "info" ? "text-info" : "") : "";
  const contenu = (
    <>
      <span className="text-xs leading-snug text-muted-foreground">{label}</span>
      <span className={cn("text-2xl font-semibold tracking-tight tabular-nums", couleur)}>{valeur}</span>
      <span className="text-xs leading-snug text-muted-foreground">{aide}</span>
    </>
  );
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={actif}
      aria-label={`${label} : ${valeur}. ${aide}`}
      className={cn(CARTE, "w-full hover:bg-muted/40", actif ? "border-primary ring-2 ring-primary/40" : "border-border")}
    >
      {contenu}
    </button>
  ) : (
    <div className={cn(CARTE, "border-border")} role="group" aria-label={`${label} : ${valeur}`}>
      {contenu}
    </div>
  );
}

function Chargement() {
  return (
    <div className="space-y-4" role="status" aria-busy="true" aria-label="Chargement du pilotage">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-24 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-9 w-full max-w-sm" />
      <Skeleton className="h-72 w-full rounded-xl" />
    </div>
  );
}

/** Cockpit du centre : grille sites × actions SEO, lancement et relance en un clic, lancement en lot avec devis pour les actions payantes. */
export function PilotageScreen() {
  const centre = useCentreEtat();
  const { actions, sites, index, loading, error, sitesError, pollError, refreshing, lastUpdated, enAttente, refresh, refreshEtat } = centre;
  const [filtres, setFiltres] = useState<FiltresPilotage>(FILTRES_PAR_DEFAUT);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());

  const groupes = useMemo(() => regrouperParRubrique(actions ?? []), [actions]);
  const listeActions = useMemo(() => actionsOrdonnees(groupes), [groupes]);
  const visibles = useMemo(() => filtrerSites(sites, filtres, listeActions, index), [sites, filtres, listeActions, index]);
  const compteurs = useMemo(() => compterCellules(sites, listeActions, index), [sites, listeActions, index]);
  const noms = useMemo(() => new Map(sites.map((s) => [s.id, s.name])), [sites]);
  const nomSite = useCallback((id: string) => noms.get(id) ?? id, [noms]);

  // La sélection ne garde que des sites encore présents dans la grille.
  const idsSelectionnes = useMemo(() => sites.filter((s) => selection.has(s.id)).map((s) => s.id), [sites, selection]);
  const selectionVisible = useMemo(() => new Set(visibles.filter((s) => selection.has(s.id)).map((s) => s.id)), [visibles, selection]);

  const { demander, occupe, dialogues } = useLancement({ actions, index, nomSite, refreshEtat });

  const basculerSite = useCallback((id: string) => {
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const basculerTous = useCallback(() => {
    setSelection((prev) => {
      const next = new Set(prev);
      const toutes = visibles.length > 0 && visibles.every((s) => next.has(s.id));
      for (const s of visibles) {
        if (toutes) next.delete(s.id);
        else next.add(s.id);
      }
      return next;
    });
  }, [visibles]);

  const lancerCellule = useCallback((actionId: CentreActionId, siteId: string) => demander(actionId, [siteId]), [demander]);
  const lancerColonne = useCallback((actionId: CentreActionId) => demander(actionId, visibles.map((s) => s.id)), [demander, visibles]);
  const lancerSelection = useCallback((actionId: CentreActionId) => demander(actionId, idsSelectionnes), [demander, idsSelectionnes]);

  if (loading) return <Chargement />;

  if (error || actions === null) {
    return (
      <EmptyState
        tone="error"
        title="Le pilotage n'a pas pu être chargé"
        description={error ?? "Réessayez dans un instant."}
        action={
          <Button type="button" variant="outline" size="sm" onClick={refresh}>
            <RefreshCw aria-hidden /> Réessayer
          </Button>
        }
      />
    );
  }

  const href = vueHref("recommandations", new URLSearchParams());
  const aucunSite = sites.length === 0;
  const effacerFiltres = () => setFiltres(FILTRES_PAR_DEFAUT);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section aria-label="Synthèse du pilotage" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {lastUpdated ? `Mis à jour ${ageLabel(lastUpdated.toISOString())}` : "Pas encore mis à jour"}
            {pollError ? " · dernière actualisation en échec" : ""}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {enAttente !== null && (
              <Button variant="outline" size="sm" nativeButton={false} render={<Link href={href} />} className="pointer-coarse:min-h-10">
                {enAttente > 0 ? `${enAttente} recommandation${enAttente > 1 ? "s" : ""} à décider` : "Recommandations"}
                <ArrowRight aria-hidden />
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={refresh} disabled={refreshing} className="pointer-coarse:min-h-10">
              {refreshing ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <RefreshCw aria-hidden />}
              Tout rafraîchir
            </Button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Compteur label="En cours" valeur={compteurs.enCours} ton="info" aide="En file ou en train de tourner" />
          <Compteur
            label="En échec"
            valeur={compteurs.echecs}
            ton="danger"
            aide={filtres.problemesSeulement ? "Afficher tous les sites" : "Afficher les sites à problème"}
            actif={filtres.problemesSeulement}
            onClick={() => setFiltres((f) => ({ ...f, problemesSeulement: !f.problemesSeulement }))}
          />
          <Compteur label="Jamais lancées" valeur={compteurs.jamais} aide="Aucune exécution connue" />
          <Compteur label="Indisponibles" valeur={compteurs.indisponibles} aide="Prérequis manquant pour le site" />
        </div>
        {pollError && (
          <p role="alert" className="flex items-start gap-2 rounded-lg border border-urgent/40 bg-urgent/5 px-3 py-2 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-urgent" aria-hidden />
            <span>{pollError} Les dernières données connues restent affichées.</span>
          </p>
        )}
        {sitesError && (
          <p role="status" className="text-xs text-muted-foreground">
            {sitesError} Les sites sont affichés par identifiant.
          </p>
        )}
      </section>

      {aucunSite ? (
        <EmptyState
          icon={Gauge}
          title="Aucun site à piloter pour l'instant"
          description="Ajoutez un site dans la rubrique SEO : il apparaîtra ici avec toutes ses actions."
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-full max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                type="search"
                value={filtres.texte}
                onChange={(e) => setFiltres((f) => ({ ...f, texte: e.target.value }))}
                placeholder="Filtrer les sites (nom, domaine, dossier)"
                aria-label="Filtrer les sites"
                className="pl-8"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-10">
              <Checkbox
                checked={filtres.problemesSeulement}
                onCheckedChange={(v) => setFiltres((f) => ({ ...f, problemesSeulement: v === true }))}
              />
              Seulement les problèmes
            </label>
            {filtresActifs(filtres) && (
              <Button type="button" variant="ghost" size="sm" onClick={effacerFiltres}>
                Effacer les filtres
              </Button>
            )}
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {visibles.length} site{visibles.length > 1 ? "s" : ""} sur {sites.length}
            </p>
          </div>

          {visibles.length === 0 ? (
            <EmptyState
              title="Aucun site ne correspond"
              description={filtres.problemesSeulement ? "Aucun site n'a d'échec à signaler avec ces filtres." : "Essayez un autre nom ou effacez le filtre."}
              action={
                <Button type="button" variant="outline" size="sm" onClick={effacerFiltres}>
                  Effacer les filtres
                </Button>
              }
            />
          ) : (
            <>
              <div className="hidden lg:block">
                <PilotageGrille
                  sites={visibles}
                  groupes={groupes}
                  index={index}
                  selection={selectionVisible}
                  occupe={occupe}
                  onToggleSite={basculerSite}
                  onToggleTous={basculerTous}
                  onLancer={lancerCellule}
                  onLancerColonne={lancerColonne}
                  maintenant={lastUpdated?.getTime() ?? 0}
                />
              </div>
              <div className="lg:hidden">
                <PilotageCartes
                  sites={visibles}
                  groupes={groupes}
                  index={index}
                  selection={selectionVisible}
                  occupe={occupe}
                  onToggleSite={basculerSite}
                  onToggleTous={basculerTous}
                  onLancer={lancerCellule}
                  onLancerColonne={lancerColonne}
                  maintenant={lastUpdated?.getTime() ?? 0}
                />
              </div>
            </>
          )}
          <LancementBarre
            groupes={groupes}
            nbSites={idsSelectionnes.length}
            occupe={occupe}
            onLancer={lancerSelection}
            onEffacer={() => setSelection(new Set())}
          />
        </>
      )}
      {dialogues}
    </div>
  );
}
