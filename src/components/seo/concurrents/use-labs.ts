"use client";

/**
 * Hook des appels Labs d'un panneau : lecture (GET, jamais facturée) quand `getUrl` change, lancement (POST, bouton).
 *  - une réponse périmée (autre adresse entre-temps, ou lancement survenu depuis) est ignorée ;
 *  - un lancement en cours bloque tout nouveau lancement (pas de double envoi) ;
 *  - `debounceMs` retarde la lecture quand les paramètres changent vite (cases cochées, taille).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import type { LabsEnvelope } from "@/lib/seo/competitors-types";
import { labsErrorMessage } from "./labs-logic";

interface State<T> {
  /** Adresse GET à laquelle `envelope` et `error` se rapportent. */
  key: string | null;
  envelope: LabsEnvelope<T> | null;
  error: string | null;
}

export interface UseLabsResult<T> {
  envelope: LabsEnvelope<T> | null;
  /** Lecture en cours (aucune enveloppe encore pour l'adresse courante). */
  loading: boolean;
  /** Lancement (POST) en cours. */
  launching: boolean;
  error: string | null;
  /** Lance l'appel ; renvoie l'enveloppe reçue, ou null (déjà en cours, ou erreur affichée dans `error`). */
  launch: (body: unknown) => Promise<LabsEnvelope<T> | null>;
}

export function useLabs<T>(getUrl: string | null, postUrl: string, options: { debounceMs?: number } = {}): UseLabsResult<T> {
  const debounceMs = options.debounceMs ?? 0;
  const [state, setState] = useState<State<T>>({ key: null, envelope: null, error: null });
  const [launching, setLaunching] = useState(false);
  const launchingRef = useRef(false);
  const currentUrlRef = useRef<string | null>(getUrl);
  /** Incrémenté à chaque lancement : une lecture démarrée avant ne doit pas écraser son résultat. */
  const epochRef = useRef(0);

  useEffect(() => {
    currentUrlRef.current = getUrl;
    if (!getUrl) return;
    const controller = new AbortController();
    const epoch = epochRef.current;
    let live = true;
    const timer = setTimeout(() => {
      api<LabsEnvelope<T>>(getUrl, { signal: controller.signal })
        .then((envelope) => {
          if (live && epoch === epochRef.current) setState({ key: getUrl, envelope, error: null });
        })
        .catch((err: unknown) => {
          if (live && epoch === epochRef.current && !controller.signal.aborted) setState({ key: getUrl, envelope: null, error: labsErrorMessage(err) });
        });
    }, debounceMs);
    return () => {
      live = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [getUrl, debounceMs]);

  const launch = useCallback(
    async (body: unknown): Promise<LabsEnvelope<T> | null> => {
      if (launchingRef.current) return null;
      launchingRef.current = true;
      epochRef.current += 1;
      const key = currentUrlRef.current;
      setLaunching(true);
      try {
        const envelope = await api<LabsEnvelope<T>>(postUrl, { method: "POST", body });
        // Si les paramètres ont changé pendant l'appel, le résultat reste en cache côté serveur : la lecture suivante le retrouvera.
        if (currentUrlRef.current === key) setState({ key, envelope, error: null });
        return envelope;
      } catch (err) {
        if (currentUrlRef.current === key) setState((s) => ({ key, envelope: s.key === key ? s.envelope : null, error: labsErrorMessage(err) }));
        return null;
      } finally {
        launchingRef.current = false;
        setLaunching(false);
      }
    },
    [postUrl],
  );

  const current = getUrl !== null && state.key === getUrl;
  return {
    envelope: current ? state.envelope : null,
    loading: getUrl !== null && !current,
    launching,
    error: current ? state.error : null,
    launch,
  };
}
