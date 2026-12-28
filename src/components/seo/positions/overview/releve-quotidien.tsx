"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { plainServerMessage } from "@/components/seo/rank/plain-message";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api-client";
import { releveErrorMessage } from "./releve-api";
import { fetchDailyStatus, saveDailySettings } from "./releve-quotidien-api";
import {
  activationBody,
  canActivate,
  capBody,
  capToInput,
  confirmLabel,
  needsConfirmation,
  parseCapInput,
  quoteWarnings,
  readQuoteConflict,
  spendRows,
  STATE_LABELS,
  stateNeedsAttention,
  usd,
  withQuote,
  type DailyStatus,
} from "./releve-quotidien-logic";

export interface DailyViewProps {
  status: DailyStatus;
  busy: boolean;
  /** Message d'erreur ou de devis modifié à afficher (alerte). */
  error: string | null;
  /** Site archivé : aucune modification. */
  readOnly?: boolean;
  onActivate: (monthlyCapUsd: number) => void;
  onDeactivate: () => void;
  onSaveCap: (monthlyCapUsd: number) => void;
  /** Montant déjà confirmé au départ (tests de rendu) ; la case ne vaut que si ce montant égale le devis affiché. */
  initialConfirmedFor?: number | null;
}

/**
 * Partie affichage du panneau : devis AVANT activation, case de confirmation explicite (« Je confirme jusqu'à X $ par mois »),
 * état courant, plafond réglable, désactivation. La confirmation ne vaut que pour le montant affiché : si le devis change
 * (nouveau statut), la case se décoche d'elle-même.
 */
export function DailyView({ status, busy, error, readOnly = false, onActivate, onDeactivate, onSaveCap, initialConfirmedFor = null }: DailyViewProps) {
  const ids = useId();
  const { settings, quote } = status;
  const enabled = settings.enabled;
  const [capText, setCapText] = useState(capToInput(settings.monthlyCapUsd));
  const [confirmedFor, setConfirmedFor] = useState<number | null>(initialConfirmedFor);
  const cap = parseCapInput(capText);
  const capValue = cap.ok ? cap.value : settings.monthlyCapUsd;
  const confirmed = confirmedFor !== null && Math.abs(confirmedFor - quote.maxMonthlyUsd) < 1e-9;
  const capChanged = enabled && cap.ok && Math.abs(cap.value - settings.monthlyCapUsd) > 1e-9;
  const raising = capChanged && needsConfirmation(settings, { enabled: true, monthlyCapUsd: capValue });
  const warnings = quoteWarnings(quote, capValue, status.dataForSeoConfigured);
  const attention = stateNeedsAttention(status.state);
  const disabled = busy || readOnly;

  const capField = (
    <div className="space-y-1">
      <label htmlFor={`${ids}-cap`} className="text-xs text-muted-foreground">
        Plafond mensuel de l&apos;option, en dollars ({usd(0.1)} à {usd(50, 0)})
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={`${ids}-cap`}
          inputMode="decimal"
          value={capText}
          onChange={(e) => setCapText(e.target.value)}
          aria-invalid={!cap.ok}
          aria-describedby={cap.ok ? undefined : `${ids}-cap-err`}
          disabled={disabled}
          className="w-28 pointer-coarse:h-10"
        />
        {enabled ? (
          <Button type="button" variant="outline" disabled={disabled || !cap.ok || !capChanged || (raising && !confirmed)} onClick={() => cap.ok && onSaveCap(cap.value)}>
            Enregistrer le plafond
          </Button>
        ) : null}
      </div>
      {!cap.ok ? (
        <p id={`${ids}-cap-err`} role="alert" className="text-xs text-urgent">
          {cap.message}
        </p>
      ) : null}
    </div>
  );

  const confirmBox = (
    <div className="flex items-start gap-3">
      <Checkbox
        id={`${ids}-confirm`}
        aria-labelledby={`${ids}-confirm-label`}
        checked={confirmed}
        disabled={disabled || !canActivate(quote)}
        onCheckedChange={(v) => setConfirmedFor(v ? quote.maxMonthlyUsd : null)}
        className="mt-0.5"
      />
      <label id={`${ids}-confirm-label`} htmlFor={`${ids}-confirm`} className="cursor-pointer py-0.5 text-sm font-medium pointer-coarse:py-2">
        {confirmLabel(quote)}
      </label>
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm" aria-live="polite">
        <span className="font-medium">État</span>
        <span className={`rounded-full border px-2 py-0.5 text-xs ${attention ? "border-urgent text-urgent" : "border-border"}`}>{STATE_LABELS[status.state]}</span>
      </div>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {plainServerMessage(status.message)}
      </p>

      <div className="space-y-1 rounded-lg border border-border bg-background/60 p-3 text-sm">
        <p className="font-medium">Devis mensuel</p>
        <ul className="space-y-1 text-xs">
          {quote.lines.map((line, i) => (
            <li key={i} className="break-words tabular-nums">
              {plainServerMessage(line)}
            </li>
          ))}
        </ul>
        <p className="tabular-nums">
          Coût mensuel maximal : <span className="font-medium">{usd(quote.maxMonthlyUsd)}</span>
          {quote.globalRemainingUsd !== null ? <span className="text-muted-foreground"> · reste du plafond mensuel des relevés : {usd(quote.globalRemainingUsd)}</span> : null}
        </p>
        {warnings.length > 0 ? (
          <ul className="space-y-0.5 text-xs text-urgent">
            {warnings.map((w) => (
              <li key={w.id} className="break-words">
                <span className="sr-only">Attention : </span>
                {w.message}
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {enabled ? (
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
          {spendRows(status).map((r) => (
            <div key={r.label} className="flex justify-between gap-2 tabular-nums">
              <dt className="text-muted-foreground">{r.label}</dt>
              <dd className="font-medium">{r.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {capField}

      {error ? (
        <p role="alert" className="text-sm text-urgent">
          {plainServerMessage(error)}
        </p>
      ) : null}

      {readOnly ? <p className="text-xs text-muted-foreground">Ce site est archivé : le relevé quotidien ne peut plus être modifié.</p> : null}

      {!enabled ? (
        <div className="space-y-2">
          {confirmBox}
          <Button type="button" variant="outline" disabled={disabled || !confirmed || !cap.ok || !canActivate(quote)} onClick={() => cap.ok && onActivate(cap.value)}>
            {busy ? <Loader2 className="animate-spin" data-icon="inline-start" /> : null}
            Activer le relevé quotidien
          </Button>
          <p className="text-xs text-muted-foreground">Rien n&apos;est dépensé tant que vous n&apos;avez pas confirmé le devis ci-dessus.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {raising ? confirmBox : null}
          <Button type="button" variant="outline" disabled={disabled} onClick={onDeactivate}>
            {busy ? <Loader2 className="animate-spin" data-icon="inline-start" /> : null}
            Désactiver le relevé quotidien
          </Button>
        </div>
      )}
    </div>
  );
}

/** Panneau « Relevé quotidien des mots-clés prioritaires » : charge le statut, enregistre, réaffiche le devis si le serveur l'a changé. */
export function ReleveQuotidien({ siteId, readOnly = false }: { siteId: string; readOnly?: boolean }) {
  const [status, setStatus] = useState<DailyStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    async function load() {
      try {
        const next = await fetchDailyStatus(siteId, controller.signal);
        if (!alive.current || controller.signal.aborted) return;
        setStatus(next);
        setLoadError(null);
      } catch (err) {
        if (alive.current && !controller.signal.aborted) setLoadError(releveErrorMessage(err));
      }
    }
    void load();
    return () => {
      alive.current = false;
      controller.abort();
    };
  }, [siteId]);

  async function save(body: Parameters<typeof saveDailySettings>[1], success: string) {
    setBusy(true);
    setError(null);
    try {
      const next = await saveDailySettings(siteId, body);
      if (!alive.current) return;
      setStatus(next);
      toast.success(success);
    } catch (err) {
      if (!alive.current) return;
      const conflict = err instanceof ApiError ? readQuoteConflict(err.status, err.body) : null;
      if (conflict) {
        // Le devis a changé (ou manque) : on affiche le nouveau, rien n'est activé, il faut confirmer à nouveau.
        setStatus((s) => (s ? withQuote(s, conflict.quote) : s));
        setError(conflict.message);
      } else {
        setError(releveErrorMessage(err));
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  return (
    <details className="group border-t border-border pt-1" open={status?.settings.enabled ? true : undefined}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 rounded-sm py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-90">
          ▸
        </span>
        <h3 className="font-medium">Relevé quotidien des mots-clés prioritaires</h3>
        {status ? <span className="text-xs text-muted-foreground">({STATE_LABELS[status.state]})</span> : null}
      </summary>
      <div className="relative space-y-3 pt-1">
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <span>Désactivé par défaut. Seuls les mots-clés étiquetés « prioritaire » sont relevés, une fois par jour au plus ; le relevé hebdomadaire continue comme avant.</span>
          <InfoTip
            label="Relevé quotidien"
            text="Option désactivée par défaut. Elle ne relève que les mots-clés suivis portant l'étiquette « prioritaire », une fois par jour au plus, en plus du relevé hebdomadaire (qu'elle ne remplace pas). Le devis est affiché avant l'activation et ne s'applique qu'une fois confirmé."
          />
        </p>
      {!status ? (
        loadError ? (
          <p role="alert" className="text-xs text-urgent">
            Relevé quotidien indisponible : {plainServerMessage(loadError)}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground" aria-live="polite">
            Chargement du relevé quotidien…
          </p>
        )
      ) : (
        <DailyView
          // Un nouveau devis ou de nouveaux réglages repartent d'une saisie propre.
          key={`${status.settings.enabled}|${status.settings.monthlyCapUsd}`}
          status={status}
          busy={busy}
          error={error}
          readOnly={readOnly}
          onActivate={(cap) => void save(activationBody(status.quote, cap), "Relevé quotidien activé.")}
          onDeactivate={() => void save({ enabled: false }, "Relevé quotidien désactivé.")}
          onSaveCap={(cap) => void save(capBody(status, cap), "Plafond enregistré.")}
        />
      )}
      </div>
    </details>
  );
}
