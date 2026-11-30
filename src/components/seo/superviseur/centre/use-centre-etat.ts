"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import type { SitesListDto } from "@/lib/seo/sites-types";
import type { CentreActionDto, CentreActionEtat } from "@/lib/seo/superviseur/centre/types";
import { fetchRecommendations } from "../api";
import { DEFAULT_FILTERS, stageTotals } from "../logic";
import { fetchCentreActions, fetchCentreEtat } from "./api";
import { aTravailEnCours, construireLignes, indexerEtats, lignesDepuisEtats, texteErreurCentre, type SiteLigne } from "./pilotage-logic";

/** Sondage de l'état des actions. */
export const POLL_MS = 30_000;
/** Sondage rapproché tant qu'au moins une cellule est en file ou en cours. */
export const POLL_FAST_MS = 5_000;

type Resultat<T> = { ok: true; v: T } | { ok: false; e: unknown };
const capturer = <T,>(p: Promise<T>): Promise<Resultat<T>> =>
  p.then(
    (v) => ({ ok: true as const, v }),
    (e: unknown) => ({ ok: false as const, e }),
  );

export interface CentreEtatHook {
  actions: CentreActionDto[] | null;
  sites: SiteLigne[];
  etats: CentreActionEtat[];
  index: Map<string, CentreActionEtat>;
  /** Premier chargement en cours. */
  loading: boolean;
  /** Échec du premier chargement (actions ou état). */
  error: string | null;
  /** Liste des sites indisponible (non bloquant : repli sur les identifiants vus dans les états). */
  sitesError: string | null;
  /** Échec d'un sondage ultérieur : les dernières données restent affichées. */
  pollError: string | null;
  refreshing: boolean;
  lastUpdated: Date | null;
  /** Nombre de recommandations « À décider » ; null si inconnu. */
  enAttente: number | null;
  /** Au moins une cellule est en file ou en cours. */
  enTravail: boolean;
  /** Recharge tout (actions, sites, état, nombre en attente). */
  refresh: () => void;
  /** Recharge seulement l'état (juste après un lancement). */
  refreshEtat: () => Promise<void>;
}

export function useCentreEtat(): CentreEtatHook {
  const [actions, setActions] = useState<CentreActionDto[] | null>(null);
  const [sitesBrut, setSitesBrut] = useState<SiteLigne[] | null>(null);
  const [etats, setEtats] = useState<CentreActionEtat[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sitesError, setSitesError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [enAttente, setEnAttente] = useState<number | null>(null);

  const alive = useRef(false);
  const etatSeq = useRef(0);
  const fullSeq = useRef(0);
  /** Vrai dès que les actions et l'état ont été chargés une fois. */
  const ready = useRef(false);
  const actionsOk = useRef(false);
  const etatOk = useRef(false);

  const signalerErreur = useCallback((texte: string) => {
    if (ready.current) setPollError(texte);
    else setError(texte);
  }, []);

  /** Recharge l'état seul ; renvoie le texte d'erreur éventuel (à signaler par l'appelant). */
  const chargerEtat = useCallback(async (): Promise<string | null> => {
    const id = ++etatSeq.current;
    const res = await capturer(fetchCentreEtat());
    if (!alive.current || id !== etatSeq.current) return null;
    if (!res.ok) return texteErreurCentre(res.e, "Le centre de pilotage n'a pas pu être chargé.");
    setEtats(res.v.etats);
    setLastUpdated(new Date());
    etatOk.current = true;
    return null;
  }, []);

  const refreshEtat = useCallback(async () => {
    setRefreshing(true);
    const erreur = await chargerEtat();
    if (!alive.current) return;
    if (erreur) signalerErreur(erreur);
    else {
      setPollError(null);
      if (actionsOk.current && etatOk.current) {
        ready.current = true;
        setError(null);
      }
    }
    setRefreshing(false);
  }, [chargerEtat, signalerErreur]);

  /** Recharge tout : actions, sites, nombre en attente et état. */
  const chargerTout = useCallback(async () => {
    const id = ++fullSeq.current;
    const [actionsRes, sitesRes, attenteRes, erreurEtat] = await Promise.all([
      capturer(fetchCentreActions()),
      capturer(api<SitesListDto>("/api/seo/sites")),
      capturer(fetchRecommendations(DEFAULT_FILTERS, { limit: 1, offset: 0 })),
      chargerEtat(),
    ]);
    if (!alive.current || id !== fullSeq.current) return;

    let erreur = erreurEtat;
    if (actionsRes.ok) {
      setActions(actionsRes.v.actions);
      actionsOk.current = true;
    } else {
      erreur = erreur ?? texteErreurCentre(actionsRes.e, "Le centre de pilotage n'a pas pu être chargé.");
    }

    if (sitesRes.ok) {
      setSitesBrut(construireLignes(sitesRes.v.sites, sitesRes.v.folders));
      setSitesError(null);
    } else {
      setSitesBrut(null);
      setSitesError(texteErreurCentre(sitesRes.e, "La liste des sites n'a pas pu être chargée."));
    }

    setEnAttente(attenteRes.ok ? stageTotals(attenteRes.v.counts).decide : null);

    if (erreur) signalerErreur(erreur);
    else {
      setError(null);
      setPollError(null);
      ready.current = actionsOk.current && etatOk.current;
    }
    setLoading(false);
    setRefreshing(false);
  }, [chargerEtat, signalerErreur]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    void chargerTout();
  }, [chargerTout]);

  // Premier chargement.
  useEffect(() => {
    alive.current = true;
    // Différé d'un tour : le chargement est un appel réseau, pas une synchronisation d'état au rendu.
    const t = setTimeout(() => void chargerTout(), 0);
    return () => {
      clearTimeout(t);
      alive.current = false;
    };
  }, [chargerTout]);

  const index = useMemo(() => indexerEtats(etats), [etats]);
  const enTravail = useMemo(() => aTravailEnCours(etats), [etats]);
  const sites = useMemo(() => sitesBrut ?? lignesDepuisEtats(etats), [sitesBrut, etats]);

  // Sondage : 30 s, 5 s tant qu'un travail est en cours ; rien tant que l'onglet est caché, reprise immédiate au retour.
  useEffect(() => {
    let cancelled = false;
    const tick = () => {
      if (cancelled || document.hidden) return;
      // Actions encore manquantes (premier chargement incomplet) : on retente tout, sinon l'état seul suffit.
      if (actionsOk.current) void refreshEtat();
      else {
        setRefreshing(true);
        void chargerTout();
      }
    };
    const timer = setInterval(tick, enTravail ? POLL_FAST_MS : POLL_MS);
    const onVisible = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enTravail, refreshEtat, chargerTout]);

  return { actions, sites, etats, index, loading, error, sitesError, pollError, refreshing, lastUpdated, enAttente, enTravail, refresh, refreshEtat };
}
