"use client";

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { CentreActionDto, CentreActionId, CentreLancementResultat } from "@/lib/seo/superviseur/centre/types";
import { lancerCentreAction } from "./api";
import { DevisDialog } from "./devis-dialog";
import { LancementResultats } from "./lancement-resultats";
import { bilanLancement, estPayante, planifierLancement, resumeLancement, texteErreurCentre, type EtatIndex } from "./pilotage-logic";

interface Options {
  actions: CentreActionDto[] | null;
  index: EtatIndex;
  nomSite: (siteId: string) => string;
  refreshEtat: () => Promise<void> | void;
}

/** Gère les lancements du centre : devis pour les actions payantes, appels séquentiels, toasts et résultats. */
export function useLancement({ actions, index, nomSite, refreshEtat }: Options): {
  demander: (actionId: CentreActionId, siteIds: string[]) => void;
  occupe: boolean;
  dialogues: ReactNode;
} {
  const [occupe, setOccupe] = useState(false);
  const [devisCible, setDevisCible] = useState<{ action: CentreActionDto; siteIds: string[] } | null>(null);
  const [resultats, setResultats] = useState<{ action: CentreActionDto; liste: CentreLancementResultat[] } | null>(null);
  const [resultatsOuverts, setResultatsOuverts] = useState(false);

  /** Exécute le plan (appels séquentiels, résultats fusionnés), puis rafraîchit l'état. */
  const executer = useCallback(
    async (action: CentreActionDto, siteIds: string[], maxCostUsd: number | undefined): Promise<void> => {
      const plan = planifierLancement(action.id, siteIds, index);
      if (plan.appels.length === 0) {
        toast.info("Aucun site à lancer : tous sont déjà en cours ou indisponibles.");
        return;
      }
      setOccupe(true);
      const fusion: CentreLancementResultat[] = [];
      try {
        for (const appel of plan.appels) {
          try {
            const rep = await lancerCentreAction({
              actionId: action.id,
              siteIds: appel.siteIds,
              declencheur: appel.declencheur,
              ...(maxCostUsd !== undefined ? { maxCostUsd } : {}),
            });
            fusion.push(...rep.resultats);
          } catch (err) {
            toast.error(`« ${action.libelle} » : ${texteErreurCentre(err, "Le lancement a échoué.")}`);
          }
        }
        if (fusion.length > 0) {
          const bilan = bilanLancement(fusion);
          const texte = resumeLancement(fusion, action.libelle);
          if (bilan.refuses === 0) toast.success(texte);
          else toast.warning(texte);
          if (fusion.length > 1 || bilan.refuses > 0) {
            setResultats({ action, liste: fusion });
            setResultatsOuverts(true);
          }
        }
        await refreshEtat();
      } finally {
        setOccupe(false);
      }
    },
    [index, refreshEtat],
  );

  // `demander` reste stable (les cellules mémoïsées ne se redessinent pas) : il lit les dernières valeurs par une référence.
  const dernier = useRef({ actions, index, executer });
  useLayoutEffect(() => {
    dernier.current = { actions, index, executer };
  }, [actions, index, executer]);

  const demander = useCallback(
    (actionId: CentreActionId, siteIds: string[]) => {
      const { actions, index, executer } = dernier.current;
      const action = actions?.find((a) => a.id === actionId);
      if (!action) {
        toast.error("Cette action n'est pas disponible pour le moment.");
        return;
      }
      const plan = planifierLancement(actionId, siteIds, index);
      const aLancer = plan.appels.flatMap((a) => a.siteIds);
      if (plan.ignores.length > 0) {
        const enCours = plan.ignores.filter((i) => i.raison === "EN_COURS").length;
        const indispo = plan.ignores.length - enCours;
        const details = [enCours > 0 ? `${enCours} déjà en cours` : "", indispo > 0 ? `${indispo} indisponible${indispo > 1 ? "s" : ""}` : ""]
          .filter(Boolean)
          .join(", ");
        toast.info(`${plan.ignores.length} site${plan.ignores.length > 1 ? "s ignorés" : " ignoré"} (${details}).`);
      }
      if (aLancer.length === 0) {
        toast.info("Aucun site à lancer pour cette action.");
        return;
      }
      if (estPayante(action)) {
        setDevisCible({ action, siteIds: aLancer });
        return;
      }
      void executer(action, aLancer, undefined);
    },
    [],
  );

  const confirmerDevis = async (siteIds: string[], maxCostUsd: number | undefined) => {
    if (!devisCible) return;
    await executer(devisCible.action, siteIds, maxCostUsd);
    setDevisCible(null);
  };

  const dialogues = (
    <>
      <DevisDialog
        open={devisCible !== null}
        action={devisCible?.action ?? null}
        siteIds={devisCible?.siteIds ?? []}
        nomSite={nomSite}
        busy={occupe}
        onCancel={() => setDevisCible(null)}
        onConfirm={(ids, max) => void confirmerDevis(ids, max)}
      />
      <LancementResultats
        open={resultatsOuverts}
        action={resultats?.action ?? null}
        resultats={resultats?.liste ?? []}
        nomSite={nomSite}
        onClose={() => setResultatsOuverts(false)}
      />
    </>
  );

  return { demander, occupe, dialogues };
}
