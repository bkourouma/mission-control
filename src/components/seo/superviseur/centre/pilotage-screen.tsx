"use client";

import { ArrowRight, Gauge, Loader2, RefreshCw, Search, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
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
  LIBELLES_FILTRE_COMPTEUR,
  RUBRIQUE_TOUTES,
  actionsOrdonnees,
  affichagePilotage,
  basculerFiltreCompteur,
  compterCellules,
  filtreCompteurActif,
  filtrerSites,
  filtresActifs,
  groupesAffiches,
  regrouperParRubrique,
  type CleCompteur,
  type FiltresPilotage,
} from "./pilotage-logic";
import { useCentreEtat } from "./use-centre-etat";
import { vueHref } from "./vues";

const CARTE =
  "flex min-w-0 flex-col items-start gap-0.5 rounded-xl border bg-card p-3 text-left shadow-xs outline-none transition-colors hover:bg-muted/40 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none";

/** Chiffre du haut : un clic n'affiche que les sites concernés. Il ne lance rien. */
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
  actif: boolean;
  onClick: () => void;
  aide: string;
}) {
  const couleur = valeur > 0 ? (ton === "danger" ? "text-destructive" : ton === "info" ? "text-info" : "") : "";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={actif}
      aria-label={`${label} : ${valeur}. ${aide} ${actif ? "Filtre actif : cliquer pour l'effacer." : "Cliquer pour n'afficher que les sites concernés."}`}
      className={cn(CARTE, actif ? "border-primary ring-2 ring-primary/40" : "border-border")}
    >
      <span className="flex w-full items-center justify-between gap-1 text-sm font-medium">
        {label}
        {actif ? <Badge variant="outline">Filtre actif</Badge> : null}
      </span>
      <span className={cn("type-metric", couleur)}>{valeur}</span>
      <span className="text-xs leading-snug text-muted-foreground">{aide}</span>
    </button>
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
  const [rubrique, setRubrique] = useState(RUBRIQUE_TOUTES);

  const groupes = useMemo(() => regrouperParRubrique(actions ?? []), [actions]);
  const groupesVus = useMemo(() => groupesAffiches(groupes, rubrique), [groupes, rubrique]);
  const listeActions = useMemo(() => actionsOrdonnees(groupesVus), [groupesVus]);
  const visibles = useMemo(() => filtrerSites(sites, filtres, listeActions, index), [sites, filtres, listeActions, index]);
  const compteurs = useMemo(() => compterCellules(sites, listeActions, index), [sites, listeActions, index]);
  const noms = useMemo(() => new Map(sites.map((s) => [s.id, s.name])), [sites]);
  const nomSite = useCallback((id: string) => noms.get(id) ?? id, [noms]);

  // La sélection ne garde que des sites encore présents dans la grille.
  const idsSelectionnes = useMemo(() => sites.filter((s) => selection.has(s.id)).map((s) => s.id), [sites, selection]);
  const selectionVisible = useMemo(() => new Set(visibles.filter((s) => selection.has(s.id)).map((s) => s.id)), [visibles, selection]);

  const { demander, occupe, enLancement, dialogues } = useLancement({ actions, index, nomSite, refreshEtat });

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
  const lancerSelection = useCallback(
    (actionId: CentreActionId) => demander(actionId, idsSelectionnes, idsSelectionnes.filter((id) => !selectionVisible.has(id))),
    [demander, idsSelectionnes, selectionVisible],
  );

  if (loading) return <Chargement />;

  if (error || actions === null) {
    return <ErrorState title="Le pilotage n'a pas pu être chargé" description={error ?? "Réessayez dans un instant."} onRetry={refresh} retrying={refreshing} />;
  }

  const href = vueHref("recommandations", new URLSearchParams());
  const aucunSite = sites.length === 0;
  const effacerFiltres = () => setFiltres(FILTRES_PAR_DEFAUT);
  const filtreActif = filtreCompteurActif(filtres);
  const basculer = (cle: CleCompteur) => setFiltres((f) => basculerFiltreCompteur(f, cle));
  const nbMasques = idsSelectionnes.length - selectionVisible.size;
  const rubriqueChoisie = groupesVus.length === 1 && groupes.length > 1 ? groupesVus[0].libelle : null;
  const affichage = affichagePilotage(listeActions.length);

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
              <Button variant="outline" size="sm" nativeButton={false} render={<Link href={href} />}>
                {enAttente > 0 ? `${enAttente} recommandation${enAttente > 1 ? "s" : ""} à décider` : "Recommandations"}
                <ArrowRight aria-hidden />
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={refresh} disabled={refreshing}>
              {refreshing ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <RefreshCw aria-hidden />}
              Tout rafraîchir
            </Button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Compteur label="En cours" valeur={compteurs.enCours} ton="info" aide="Actions en attente ou en train de tourner." actif={filtreActif === "enCours"} onClick={() => basculer("enCours")} />
          <Compteur label="En échec" valeur={compteurs.echecs} ton="danger" aide="La dernière exécution a échoué : à relancer ou vérifier." actif={filtreActif === "echecs"} onClick={() => basculer("echecs")} />
          <Compteur label="Jamais lancées" valeur={compteurs.jamais} aide="Aucune exécution connue pour ces actions." actif={filtreActif === "jamais"} onClick={() => basculer("jamais")} />
          <Compteur label="Indisponibles" valeur={compteurs.indisponibles} aide="Il manque un réglage sur le site pour les lancer." actif={filtreActif === "indisponibles"} onClick={() => basculer("indisponibles")} />
        </div>
        {pollError && (
          <Alert variant="warning">
            {pollError} Les dernières données connues restent affichées.
          </Alert>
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
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative w-full max-w-sm">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  type="search"
                  value={filtres.texte}
                  onChange={(e) => setFiltres((f) => ({ ...f, texte: e.target.value }))}
                  placeholder="Rechercher un site"
                  aria-label="Filtrer les sites (nom, domaine, dossier)"
                  className="pl-8"
                />
              </div>
              <p className="text-sm text-muted-foreground" aria-live="polite">
                {visibles.length} site{visibles.length > 1 ? "s" : ""} sur {sites.length}
                {filtreActif ? ` · filtre : ${LIBELLES_FILTRE_COMPTEUR[filtreActif]}` : ""}
                {rubriqueChoisie ? ` · rubrique : ${rubriqueChoisie}` : ""}
              </p>
              {filtresActifs(filtres) && (
                <Button type="button" variant="ghost" size="sm" onClick={effacerFiltres}>
                  <X aria-hidden /> Effacer le filtre
                </Button>
              )}
            </div>
            <div className="flex w-full max-w-sm items-center gap-2">
              <Label htmlFor="pilotage-rubrique">Rubrique</Label>
              <NativeSelect id="pilotage-rubrique" value={rubriqueChoisie ? groupesVus[0].id : RUBRIQUE_TOUTES} onChange={(e) => setRubrique(e.target.value)} className="min-w-0 flex-1">
                <option value={RUBRIQUE_TOUTES}>Toutes</option>
                {groupes.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.libelle}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <p className="text-xs text-muted-foreground">
              Touchez une case pour lancer l&apos;action ou ouvrir sa rubrique. Les actions marquées « payant » affichent un devis avant toute dépense.
            </p>
          </div>

          {visibles.length === 0 ? (
            <EmptyState
              title="Aucun site ne correspond"
              description={filtreActif ? "Aucun site n'est concerné par ce filtre. Effacez-le pour revoir tous les sites." : "Essayez un autre nom ou effacez le filtre."}
              action={
                <Button type="button" variant="outline" size="sm" onClick={effacerFiltres}>
                  Effacer les filtres
                </Button>
              }
            />
          ) : (
            // La grille n'apparaît que si toutes ses colonnes tiennent sans défilement horizontal ; sinon les cartes.
            <div className="@container min-w-0">
              <div className={cn("hidden", affichage.grille)}>
                <PilotageGrille
                  sites={visibles}
                  groupes={groupesVus}
                  index={index}
                  selection={selectionVisible}
                  occupe={occupe}
                  enLancement={enLancement}
                  onToggleSite={basculerSite}
                  onToggleTous={basculerTous}
                  onLancer={lancerCellule}
                  onLancerColonne={lancerColonne}
                  maintenant={lastUpdated?.getTime() ?? 0}
                />
              </div>
              <div className={affichage.cartes}>
                <PilotageCartes
                  sites={visibles}
                  groupes={groupesVus}
                  index={index}
                  selection={selectionVisible}
                  occupe={occupe}
                  enLancement={enLancement}
                  onToggleSite={basculerSite}
                  onToggleTous={basculerTous}
                  onLancer={lancerCellule}
                  onLancerColonne={lancerColonne}
                  maintenant={lastUpdated?.getTime() ?? 0}
                />
              </div>
            </div>
          )}
          <LancementBarre
            groupes={groupes}
            nbSites={idsSelectionnes.length}
            nbMasques={nbMasques}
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
