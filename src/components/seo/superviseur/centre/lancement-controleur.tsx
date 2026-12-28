"use client";

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { CentreActionDto, CentreActionId, CentreLancementResultat } from "@/lib/seo/superviseur/centre/types";
import { creerVerrou } from "../verrou";
import { lancerCentreAction } from "./api";
import { DevisDialog } from "./devis-dialog";
import { LancementResultats } from "./lancement-resultats";
import { ListeSitesLances } from "./liste-sites-lances";
import { bilanLancement, estPayante, planifierLancement, resumeLancement, texteErreurCentre, type EtatIndex } from "./pilotage-logic";

/** Lancement en attente d'un accord : les sites réellement concernés, dont ceux que le filtre cache. */
interface Cible {
  action: CentreActionDto;
  siteIds: string[];
  masques: readonly string[];
}

/** Lancement parti et sans réponse. */
export interface EnLancement {
  actionId: CentreActionId;
  siteIds: ReadonlySet<string>;
}

interface Options {
  actions: CentreActionDto[] | null;
  index: EtatIndex;
  nomSite: (siteId: string) => string;
  refreshEtat: () => Promise<void> | void;
}

/**
 * Gère les lancements du centre : devis pour les actions payantes, appels séquentiels, toasts et résultats.
 * Une action gratuite part tout de suite, sauf si des sites masqués par le filtre en font partie : la liste exacte des sites
 * est alors montrée avant l'envoi (l'envoi lui-même est identique).
 */
export function useLancement({ actions, index, nomSite, refreshEtat }: Options): {
  demander: (actionId: CentreActionId, siteIds: string[], masques?: readonly string[]) => void;
  occupe: boolean;
  /** Lancement sans réponse : l'action et les sites demandés, pour montrer l'attente sur la case ou la colonne d'origine. */
  enLancement: EnLancement | null;
  dialogues: ReactNode;
} {
  const [enLancement, setEnLancement] = useState<EnLancement | null>(null);
  const occupe = enLancement !== null;
  const [verrou] = useState(creerVerrou);
  const [devisCible, setDevisCible] = useState<Cible | null>(null);
  const [aConfirmer, setAConfirmer] = useState<Cible | null>(null);
  // Garde la dernière liste : la boîte ne se vide pas pendant son animation de fermeture.
  const [derniere, setDerniere] = useState<Cible | null>(null);
  if (aConfirmer && aConfirmer !== derniere) setDerniere(aConfirmer);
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
      if (!verrou.prendre()) {
        toast.info("Un lancement est déjà en cours : attendez sa fin, puis recommencez.");
        return;
      }
      setEnLancement({ actionId: action.id, siteIds: new Set(siteIds) });
      // Les autres lancements attendent : le message dit pourquoi, jusqu'à la réponse (réussite, échec ou exception).
      const attente = toast.loading(`Lancement en cours… « ${action.libelle} » : les autres lancements attendent la réponse.`);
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
        toast.dismiss(attente);
        verrou.liberer();
        setEnLancement(null);
      }
    },
    [index, refreshEtat, verrou],
  );

  // `demander` reste stable (les cellules mémoïsées ne se redessinent pas) : il lit les dernières valeurs par une référence.
  const dernier = useRef({ actions, index, executer });
  useLayoutEffect(() => {
    dernier.current = { actions, index, executer };
  }, [actions, index, executer]);

  const demander = useCallback(
    (actionId: CentreActionId, siteIds: string[], masques: readonly string[] = []) => {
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
        setDevisCible({ action, siteIds: aLancer, masques });
        return;
      }
      if (aLancer.some((id) => masques.includes(id))) {
        setAConfirmer({ action, siteIds: aLancer, masques });
        return;
      }
      void executer(action, aLancer, undefined);
    },
    [],
  );

  // Le devis se ferme dès l'accord : la suite s'affiche par messages et dans la boîte des résultats. Une seconde validation
  // du même devis (deux clics avant le rendu) est ignorée ; ensuite le devis n'existe plus.
  const confirmerDevis = async (siteIds: string[], maxCostUsd: number | undefined) => {
    if (!devisCible || !verrou.prendre("devis")) return;
    setDevisCible(null);
    try {
      await executer(devisCible.action, siteIds, maxCostUsd);
    } finally {
      verrou.liberer("devis");
    }
  };

  /** Ne renvoie rien : la boîte se ferme tout de suite, une absence de réponse ne la laisse pas sans issue. */
  const confirmerListe = () => {
    if (!aConfirmer) return;
    setAConfirmer(null);
    void executer(aConfirmer.action, aConfirmer.siteIds, undefined);
  };
  const liste = aConfirmer ?? derniere;

  const dialogues = (
    <>
      <DevisDialog
        open={devisCible !== null}
        action={devisCible?.action ?? null}
        siteIds={devisCible?.siteIds ?? []}
        masques={devisCible?.masques ?? []}
        nomSite={nomSite}
        busy={occupe}
        onCancel={() => setDevisCible(null)}
        onConfirm={(ids, max) => void confirmerDevis(ids, max)}
      />
      {liste && (
        <ConfirmDialog
          open={aConfirmer !== null}
          onOpenChange={(o) => !o && setAConfirmer(null)}
          title={`Lancer « ${liste.action.libelle} » sur ${liste.siteIds.length} site${liste.siteIds.length > 1 ? "s" : ""} ?`}
          description="Votre sélection contient des sites que le filtre cache. Voici la liste exacte des sites concernés."
          confirmLabel="Lancer"
          onConfirm={confirmerListe}
        >
          <ListeSitesLances siteIds={liste.siteIds} masques={liste.masques} nomSite={nomSite} />
        </ConfirmDialog>
      )}
      <LancementResultats
        open={resultatsOuverts}
        action={resultats?.action ?? null}
        resultats={resultats?.liste ?? []}
        nomSite={nomSite}
        onClose={() => setResultatsOuverts(false)}
      />
    </>
  );

  return { demander, occupe, enLancement, dialogues };
}
