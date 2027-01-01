"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import type { CentreActionDto, CentreDevis } from "@/lib/seo/superviseur/centre/types";
import { messageLisible, texteSansReglage } from "../messages-lisibles";
import { fetchCentreDevis } from "./api";
import { SITE_MASQUE } from "./liste-sites-lances";
import { agregerDevis, depenseMaximale, formatUsd, lirePlafond, noteDevisAction, plafondSuggere, texteErreurCentre, validerPlafond } from "./pilotage-logic";

interface Props {
  open: boolean;
  action: CentreActionDto | null;
  siteIds: string[];
  /** Sites de `siteIds` que le filtre de la grille cache : signalés, pour qu'aucun ne parte par surprise. */
  masques: readonly string[];
  nomSite: (siteId: string) => string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (siteIds: string[], maxCostUsd: number | undefined) => void;
}

type Ligne = { etat: "charge" } | { etat: "ok"; devis: CentreDevis } | { etat: "erreur"; texte: string };

const CONCURRENCE = 4;
const EN_CHARGE: Ligne = { etat: "charge" };

/** Contenu monté seulement à l'ouverture : l'état (devis, plafond) repart donc de zéro à chaque ouverture. */
function Contenu({ action, siteIds, masques, nomSite, busy, onCancel, onConfirm }: Omit<Props, "open"> & { action: CentreActionDto }) {
  const [lignes, setLignes] = useState<Record<string, Ligne>>(() => Object.fromEntries(siteIds.map((id) => [id, EN_CHARGE])));
  const [saisie, setSaisie] = useState<string | null>(null);
  const vivant = useRef(true);
  const actionId = action.id;

  const charger = async (siteId: string): Promise<void> => {
    try {
      const devis = await fetchCentreDevis(actionId, siteId);
      if (vivant.current) setLignes((l) => ({ ...l, [siteId]: { etat: "ok", devis } }));
    } catch (err) {
      if (vivant.current) setLignes((l) => ({ ...l, [siteId]: { etat: "erreur", texte: texteErreurCentre(err, "Le devis n'a pas pu être obtenu.") } }));
    }
  };

  useEffect(() => {
    vivant.current = true;
    const file = [...siteIds];
    const worker = async () => {
      while (vivant.current) {
        const id = file.shift();
        if (id === undefined) return;
        await charger(id);
      }
    };
    void Promise.all(Array.from({ length: Math.min(CONCURRENCE, file.length) }, worker));
    return () => {
      vivant.current = false; // annulation : la file s'arrête, les réponses tardives sont ignorées
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chargement unique à l'ouverture
  }, []);

  const relancer = (siteId: string) => {
    setLignes((l) => ({ ...l, [siteId]: EN_CHARGE }));
    void charger(siteId);
  };

  const toutes = siteIds.map((id) => ({ id, ligne: lignes[id] ?? EN_CHARGE }));
  const enCharge = toutes.some((t) => t.ligne.etat === "charge");
  const enErreur = toutes.filter((t) => t.ligne.etat === "erreur").length;
  const devis = toutes.flatMap((t) => (t.ligne.etat === "ok" ? [t.ligne.devis] : []));
  const total = agregerDevis(devis);
  const pret = !enCharge && enErreur === 0;
  const suggere = plafondSuggere(total.maxParSiteUsd);
  const valeur = saisie ?? (pret && suggere > 0 ? suggere.toFixed(2).replace(".", ",") : "");
  const validation = validerPlafond(total, valeur);
  const erreurPlafond = pret && !validation.ok && (saisie !== null || total.siteIdsLancables.length > 0) ? validation.raison : null;
  const n = total.siteIdsLancables.length;
  const plafondSaisi = lirePlafond(valeur);
  const peutLancer = pret && validation.ok && !busy;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Devis : {action.libelle}</DialogTitle>
        <DialogDescription>Aucune dépense ne part avant votre clic sur « Lancer ».</DialogDescription>
      </DialogHeader>

      <ul className="space-y-1.5" aria-busy={enCharge}>
        {toutes.map(({ id, ligne }) => (
          <li key={id} className="rounded-lg border px-3 py-2 text-sm">
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0 break-words font-medium">{nomSite(id)}</span>
              {ligne.etat === "charge" && <Skeleton className="h-4 w-16 shrink-0" />}
              {ligne.etat === "ok" && ligne.devis.disponible && <span className="shrink-0 tabular-nums">{formatUsd(ligne.devis.coutUsd)}</span>}
              {ligne.etat === "ok" && !ligne.devis.disponible && <span className="shrink-0 text-muted-foreground">Indisponible</span>}
            </div>
            {masques.includes(id) && <p className="text-xs text-muted-foreground">{SITE_MASQUE}</p>}
            {ligne.etat === "ok" && ligne.devis.disponible && ligne.devis.detail && (
              <p className="break-words text-xs text-muted-foreground">{texteSansReglage(ligne.devis.detail)}</p>
            )}
            {ligne.etat === "ok" && !ligne.devis.disponible && (
              <p className="break-words text-xs text-muted-foreground">{ligne.devis.raison ? messageLisible(ligne.devis.raison) : "Cette action ne peut pas partir pour ce site."} Ce site sera exclu.</p>
            )}
            {ligne.etat === "erreur" && (
              <div role="alert" className="mt-1 flex flex-wrap items-center gap-2 text-xs text-destructive">
                <span className="min-w-0 break-words">{ligne.texte}</span>
                <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => relancer(id)}>
                  Réessayer
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>

      <div aria-live="polite" className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
        {enCharge ? (
          <span>Calcul du devis en cours…</span>
        ) : (
          <>
            <p>
              Total estimé : <span className="font-semibold tabular-nums">{formatUsd(total.totalUsd)}</span> pour {n} site{n > 1 ? "s" : ""}
              {total.estimes > 1 && <> (plus gros devis : {formatUsd(total.maxParSiteUsd)} par site)</>}.
            </p>
            {validation.ok && plafondSaisi !== null && n > 0 && (
              <p className="text-xs text-muted-foreground">
                Dépense maximale avec ce plafond : <span className="tabular-nums">{formatUsd(depenseMaximale(plafondSaisi, n))}</span> ({formatUsd(plafondSaisi)} × {n} site{n > 1 ? "s" : ""}).
              </p>
            )}
            {noteDevisAction(actionId) && <p className="text-xs text-muted-foreground">{noteDevisAction(actionId)}</p>}
            {total.nonEstimes > 0 && (
              <p className="text-xs text-muted-foreground">
                {total.nonEstimes} site{total.nonEstimes > 1 ? "s" : ""} sans estimation (non inclus dans le total).
              </p>
            )}
            {total.indisponibles > 0 && (
              <p className="text-xs text-muted-foreground">
                {total.indisponibles} site{total.indisponibles > 1 ? "s" : ""} exclu{total.indisponibles > 1 ? "s" : ""} (indisponible{total.indisponibles > 1 ? "s" : ""}).
              </p>
            )}
            {enErreur > 0 && <p className="text-xs text-destructive">Réessayez les devis en erreur pour continuer.</p>}
          </>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="centre-plafond">Plafond par site ($){pret && !total.plafondRequis ? " — facultatif" : ""}</Label>
        <Input
          id="centre-plafond"
          inputMode="decimal"
          autoComplete="off"
          value={valeur}
          disabled={busy || !pret}
          aria-invalid={erreurPlafond ? true : undefined}
          aria-describedby="centre-plafond-aide centre-plafond-erreur"
          onChange={(e) => setSaisie(e.target.value)}
        />
        <p id="centre-plafond-aide" className="text-xs text-muted-foreground">
          Le plafond s&apos;applique à chaque site : si le devis d&apos;un site dépasse ce montant au moment du lancement, ce site est refusé et rien n&apos;est dépensé pour lui.
          {pret && total.siteIdsLancables.length > 0 && !total.plafondRequis && " Ici, aucun coût facturé n'est attendu (par exemple une action couverte par l'abonnement Claude) : vous pouvez laisser le champ vide."}
        </p>
        <p id="centre-plafond-erreur" role={erreurPlafond ? "alert" : undefined} className="text-xs text-destructive">
          {erreurPlafond}
        </p>
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Annuler
        </Button>
        <Button type="button" disabled={!peutLancer} onClick={() => validation.ok && onConfirm(total.siteIdsLancables, validation.maxCostUsd)}>
          {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
          Lancer sur {n} site{n > 1 ? "s" : ""}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Devis et plafond avant le lancement d'une action payante. */
export function DevisDialog(props: Props) {
  const { open, action, onCancel } = props;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">{open && action && <Contenu {...props} action={action} />}</DialogContent>
    </Dialog>
  );
}
