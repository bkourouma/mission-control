"use client";

import { Check, Copy, Gauge, KeyRound, RefreshCw, Power } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { EmptyState } from "@/components/seo/ui";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/error-state";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import type { WebVitalsKeyStateDto } from "@/lib/seo/web-vitals/api-types";
import { createKey, fetchOverview, regenerateKey, revokeKey } from "./api";
import { DEFAULT_SAMPLE_PERCENT, MAX_SAMPLE_PERCENT, MIN_SAMPLE_PERCENT, originOf, parseSamplePercent, rateLimitAdvice, settingsPhase, snippetForPercent } from "./logic";

type Confirm = "regenerate" | "revoke" | null;

export interface WebVitalsSettingsViewProps {
  keyState: WebVitalsKeyStateDto;
  maxBeaconsPerMinute: number;
  archived?: boolean;
  busy?: boolean;
  error?: string | null;
  onCreate: () => void;
  onRegenerate: () => void;
  onRevoke: () => void;
}

/** Vue du réglage (sans accès réseau : tout vient des propriétés). */
export function WebVitalsSettingsView({ keyState, maxBeaconsPerMinute, archived = false, busy = false, error = null, onCreate, onRegenerate, onRevoke }: WebVitalsSettingsViewProps) {
  const sampleId = useId();
  const [percentText, setPercentText] = useState(String(DEFAULT_SAMPLE_PERCENT));
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const phase = settingsPhase(keyState);
  const percent = parseSamplePercent(percentText);
  const snippet = phase === "active" ? snippetForPercent(keyState, percent ?? DEFAULT_SAMPLE_PERCENT) : null;
  const origin = originOf(keyState.scriptUrl);

  const copy = useCallback(async () => {
    if (!snippet || percent === null) return;
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied("ok");
    } catch {
      setCopied("fail");
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), 4000);
  }, [snippet, percent]);

  return (
    <section aria-label="Mesure de la vitesse réelle" className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold">Vitesse réelle chez vos visiteurs</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Une petite balise ajoutée à votre site mesure, sur les appareils de vos visiteurs, le temps d&apos;affichage, la réactivité et la stabilité des pages. Elle ne collecte ni adresse IP, ni cookie.
        </p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>L&apos;adresse de vos pages est enregistrée sans ses paramètres. Si une adresse contient une information personnelle (jeton, nom), elle sera enregistrée telle quelle.</li>
          <li>La balise rend visible l&apos;adresse de ce tableau de bord dans le code de votre site.</li>
        </ul>
      </div>

      {error && (
        <Alert variant="error">{error}</Alert>
      )}

      {phase === "disabled" ? (
        <EmptyState
          icon={Gauge}
          title="La mesure n'est pas activée"
          description="Tant que vous ne l'activez pas, aucune mesure n'est reçue. L'activation crée une clé propre à ce site et vous donne la balise à coller."
          action={
            <Button onClick={onCreate} disabled={busy || archived}>
              {busy ? <Spinner label="Activation en cours…" /> : <Power aria-hidden />}
              Activer la mesure
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor={sampleId} className="text-sm font-medium">
              1. Part des visites mesurées
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id={sampleId}
                type="number"
                inputMode="numeric"
                min={MIN_SAMPLE_PERCENT}
                max={MAX_SAMPLE_PERCENT}
                step={1}
                value={percentText}
                onChange={(e) => setPercentText(e.target.value)}
                aria-invalid={percent === null}
                aria-describedby={percent === null ? `${sampleId}-erreur` : `${sampleId}-help`}
                className="w-24 tabular-nums"
              />
              <span className="text-sm text-muted-foreground" aria-hidden>
                %
              </span>
            </div>
            {percent === null ? (
              <FieldError id={`${sampleId}-erreur`}>{`Saisissez un nombre entier entre ${MIN_SAMPLE_PERCENT} et ${MAX_SAMPLE_PERCENT}.`}</FieldError>
            ) : (
              <p id={`${sampleId}-help`} className="text-xs text-muted-foreground">
                100 % mesure toutes les visites ; 10 % en mesure une sur dix. La balise ci-dessous se met à jour toute seule.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-medium">2. Balise à coller dans votre site</h4>
              <Button variant="outline" size="sm" onClick={copy} disabled={percent === null}>
                {copied === "ok" ? <Check aria-hidden /> : <Copy aria-hidden />}
                Copier la balise
              </Button>
            </div>
            <pre tabIndex={0} aria-label="Balise de mesure" className="rounded-md bg-muted px-3 py-2 text-xs break-all whitespace-pre-wrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              <code>{snippet}</code>
            </pre>
            <p role="status" aria-live="polite" className="min-h-4 text-xs text-muted-foreground">
              {copied === "ok" ? "Balise copiée dans le presse-papiers." : copied === "fail" ? "La copie a échoué : sélectionnez la balise ci-dessus et copiez-la à la main." : ""}
            </p>
          </div>

          <div className="space-y-2 text-sm text-muted-foreground">
            <h4 className="font-medium text-foreground">3. Faites-la installer</h4>
            <p>
              Envoyez la balise à la personne qui gère votre site. Les premières mesures arrivent après les premières visites.
            </p>
            <details>
              <summary className="cursor-pointer py-1 font-medium text-foreground pointer-coarse:min-h-11">Consignes pour votre prestataire technique</summary>
              <ul className="mt-1 list-disc space-y-1.5 pl-5">
                <li>
                  Collez la balise dans le code de <strong className="font-medium text-foreground">chaque page</strong> du site, juste avant <code>&lt;/head&gt;</code> ou juste avant <code>&lt;/body&gt;</code>.
                </li>
                <li>
                  Si votre site applique une politique de sécurité stricte (CSP), autorisez l&apos;adresse du tableau de bord{origin ? <> (<code className="break-all">{origin}</code>)</> : null} dans <code>script-src</code> et dans <code>connect-src</code>.
                </li>
                <li>{rateLimitAdvice(maxBeaconsPerMinute)}</li>
              </ul>
            </details>
          </div>

          <div className="flex flex-wrap gap-2 border-t border-border pt-4">
            <Button variant="outline" onClick={() => setConfirm("regenerate")} disabled={busy || archived}>
              <RefreshCw aria-hidden />
              Régénérer la clé
            </Button>
            <Button variant="destructive" onClick={() => setConfirm("revoke")} disabled={busy || archived}>
              <KeyRound aria-hidden />
              Désactiver la mesure
            </Button>
            {busy && <Spinner label="Opération en cours…" />}
          </div>
        </div>
      )}

      {archived && <p className="text-xs text-muted-foreground">Ce site est archivé : la mesure ne peut plus être modifiée.</p>}

      <Dialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirm === "regenerate" ? "Régénérer la clé ?" : "Désactiver la mesure ?"}</DialogTitle>
            <DialogDescription>
              {confirm === "regenerate"
                ? "L'ancienne clé est refusée tout de suite : la balise déjà installée sur votre site cessera de fonctionner jusqu'à ce que vous ayez collé la nouvelle."
                : "La clé est révoquée et la balise installée cessera d'envoyer des mesures. Les mesures déjà reçues sont conservées."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>
              Annuler
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                const c = confirm;
                setConfirm(null);
                if (c === "regenerate") onRegenerate();
                else if (c === "revoke") onRevoke();
              }}
            >
              {confirm === "regenerate" ? "Régénérer la clé" : "Désactiver la mesure"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** Réglage de la mesure de vitesse réelle d'un site : charge l'état, active, régénère ou révoque la clé. */
export function WebVitalsSettings({ siteId }: { siteId: string }) {
  const [state, setState] = useState<{ key: WebVitalsKeyStateDto; max: number; archived: boolean } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchOverview(siteId, 7)
      .then((o) => {
        if (cancelled) return;
        setLoadError(null);
        setState({ key: o.key, max: o.limits.maxBeaconsPerMinute, archived: o.site.archived });
      })
      .catch((e: unknown) => !cancelled && setLoadError(e instanceof Error ? e.message : "Chargement impossible."));
    return () => {
      cancelled = true;
    };
  }, [siteId, attempt]);

  const run = useCallback(
    async (action: (id: string) => Promise<WebVitalsKeyStateDto>) => {
      setBusy(true);
      setActionError(null);
      try {
        const key = await action(siteId);
        setState((s) => (s ? { ...s, key } : s));
      } catch (e) {
        setActionError(e instanceof Error ? e.message : "L'opération a échoué.");
      } finally {
        setBusy(false);
      }
    },
    [siteId],
  );

  if (loadError)
    return (
      <ErrorState
        title="Impossible de charger la mesure de vitesse réelle"
        description={loadError}
        onRetry={() => {
          setLoadError(null);
          setAttempt((n) => n + 1);
        }}
      />
    );
  if (!state)
    return (
      <div role="status" aria-busy="true" className="space-y-3">
        <span className="sr-only">Chargement de la mesure de vitesse réelle…</span>
        <Skeleton className="h-4 w-full max-w-md" />
        <Skeleton className="h-9 w-24" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  return (
    <WebVitalsSettingsView
      keyState={state.key}
      maxBeaconsPerMinute={state.max}
      archived={state.archived}
      busy={busy}
      error={actionError}
      onCreate={() => run(createKey)}
      onRegenerate={() => run(regenerateKey)}
      onRevoke={() => run(revokeKey)}
    />
  );
}
