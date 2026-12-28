"use client";

/**
 * Hook de l'écran Backlinks :
 *  - lecture de l'aperçu (GET, jamais facturée), réponse périodique ignorée si un lancement ou un changement de site a eu lieu ;
 *  - lancement d'un relevé (POST) avec le coût vu par l'utilisateur ; un seul envoi à la fois (anti-double-envoi) ;
 *  - les erreurs gardent leur statut et leur code (`{ error, code }`) pour choisir le bon message.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { BacklinksOverview, LaunchBody, SurveyResponse } from "@/lib/seo/backlinks/types";
import { hardNavigate } from "@/lib/navigate";
import { logHidden, readableMessage } from "./hidden-message";
import { NETWORK_ERROR_MESSAGE, noticeKind, type Failure, type NoticeKind } from "./screen-logic";

export interface Notice {
  kind: NoticeKind;
  message: string;
}

async function call<T>(url: string, init: RequestInit & { signal?: AbortSignal }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw { status: 0, code: null, message: NETWORK_ERROR_MESSAGE } satisfies Failure;
  }
  if (res.status === 401 && typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    hardNavigate(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }
  if (!res.ok) {
    let message = `Erreur ${res.status}`;
    let code: string | null = null;
    try {
      const body = (await res.json()) as { error?: string; code?: string };
      if (body.error) message = body.error;
      if (typeof body.code === "string") code = body.code;
    } catch {
      /* réponse non JSON */
    }
    throw { status: res.status, code, message } satisfies Failure;
  }
  return (await res.json()) as T;
}

const isFailure = (e: unknown): e is Failure => typeof e === "object" && e !== null && "status" in e && "message" in e;
const toNotice = (e: unknown): Notice => {
  if (isFailure(e)) {
    const kind = noticeKind(e);
    // Ce cas affiche un texte fixe : le message du serveur reste dans la console.
    if (kind === "not_configured") logHidden("backlinks", e.message);
    return { kind, message: readableMessage("backlinks", e.status, e.message) };
  }
  return { kind: "generic", message: "Une erreur inattendue est survenue." };
};

export interface UseBacklinksResult {
  overview: BacklinksOverview | null;
  /** Première lecture (ou relecture après erreur) en cours. */
  loading: boolean;
  /** Relecture en cours alors qu'un aperçu est déjà affiché. */
  refreshing: boolean;
  /** Erreur de lecture (écran remplacé par « Réessayer »). */
  loadError: string | null;
  launching: boolean;
  /** Erreur du dernier lancement. */
  launchNotice: Notice | null;
  /** Réponse du dernier relevé réussi. */
  lastResult: SurveyResponse | null;
  reload: () => void;
  launch: (body: LaunchBody) => Promise<SurveyResponse | null>;
  dismissResult: () => void;
}

export function useBacklinks(siteId: string): UseBacklinksResult {
  const url = `/api/seo/${siteId}/backlinks`;
  const [overview, setOverview] = useState<BacklinksOverview | null>(null);
  const [overviewSite, setOverviewSite] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  /** Lecture à laquelle se rapportent la fin de chargement et l'erreur (clé = site + numéro de relecture). */
  const [settled, setSettled] = useState<{ key: string; error: string | null } | null>(null);
  const [launching, setLaunching] = useState(false);
  const [launchNotice, setLaunchNotice] = useState<Notice | null>(null);
  const [lastResult, setLastResult] = useState<SurveyResponse | null>(null);
  const launchingRef = useRef(false);
  /** Incrémenté à chaque lancement réussi : une lecture démarrée avant ne doit pas écraser l'aperçu à jour. */
  const epochRef = useRef(0);
  const siteRef = useRef(siteId);
  const key = `${siteId}:${reloadTick}`;
  const keyRef = useRef(key);

  useEffect(() => {
    siteRef.current = siteId;
    keyRef.current = key;
    const controller = new AbortController();
    const epoch = epochRef.current;
    let live = true;
    call<BacklinksOverview>(url, { signal: controller.signal })
      .then((data) => {
        if (!live || epoch !== epochRef.current) return;
        setOverview(data);
        setOverviewSite(siteId);
        setSettled({ key, error: null });
      })
      .catch((err: unknown) => {
        if (!live || epoch !== epochRef.current || controller.signal.aborted) return;
        setSettled({ key, error: isFailure(err) ? readableMessage("backlinks", err.status, err.message) : "Impossible de lire les backlinks." });
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [url, siteId, key]);

  const reload = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  const launch = useCallback(
    async (body: LaunchBody): Promise<SurveyResponse | null> => {
      if (launchingRef.current) return null;
      launchingRef.current = true;
      const site = siteRef.current;
      setLaunching(true);
      setLaunchNotice(null);
      setLastResult(null);
      try {
        const res = await call<SurveyResponse>(`${url}/releve`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        epochRef.current += 1;
        if (siteRef.current === site) {
          setOverview(res.overview);
          setOverviewSite(site);
          setSettled({ key: keyRef.current, error: null });
          setLastResult(res);
        }
        return res;
      } catch (err) {
        if (siteRef.current === site) setLaunchNotice(toNotice(err));
        return null;
      } finally {
        launchingRef.current = false;
        setLaunching(false);
      }
    },
    [url],
  );

  const dismissResult = useCallback(() => setLastResult(null), []);

  const loadError = settled && settled.key === key ? settled.error : null;
  return {
    overview: overviewSite === siteId ? overview : null,
    loading: !(overview && overviewSite === siteId) && loadError === null,
    refreshing: !settled || settled.key !== key,
    loadError,
    launching,
    launchNotice,
    lastResult,
    reload,
    launch,
    dismissResult,
  };
}
