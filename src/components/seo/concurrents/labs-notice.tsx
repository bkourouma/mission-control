"use client";

/**
 * Blocs partagés des deux panneaux payants (vue d'un domaine, écart de mots-clés) :
 *  - `LabsStatusNotice` : états bloquants (identifiants absents, plafond atteint, pays non pris en charge) et erreurs d'API ;
 *  - `LabsLauncher` : estimation AVANT l'appel, bouton de lancement / d'actualisation, coût de l'appel qui vient d'avoir lieu.
 */
import { AlertTriangle, Ban, Globe, Loader2, Play, RefreshCw } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { logHidden, readableMessage } from "@/components/seo/backlinks/hidden-message";
import { Button } from "@/components/ui/button";
import type { LabsEnvelope } from "@/lib/seo/competitors-types";
import { cn } from "@/lib/utils";
import { formatCollectDate, launchPlan } from "./labs-logic";
import { formatUsd, formatUsdRound } from "./usd";

function Box({ icon, title, children, tone = "neutral", className }: { icon: ReactNode; title: string; children: ReactNode; tone?: "neutral" | "warn"; className?: string }) {
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-xl border px-4 py-3 text-sm",
        tone === "warn" ? "border-high/40 bg-high/10" : "border-border bg-card",
        className,
      )}
    >
      <span className={cn("mt-0.5 shrink-0", tone === "warn" ? "text-high" : "text-muted-foreground")} aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{title}</p>
        <div className="space-y-1 text-muted-foreground">{children}</div>
      </div>
    </div>
  );
}

/** Texte « x $ dépensés sur 50 $ ce mois-ci ». */
function SpendCounter({ envelope }: { envelope: LabsEnvelope<unknown> }) {
  const { spend } = envelope;
  return (
    <p className="tabular-nums">
      {formatUsd(spend.spentUsd)} dépensés sur {formatUsdRound(spend.capUsd)} ce mois-ci.
    </p>
  );
}

/** États qui empêchent l'appel, et erreur d'API. À placer au-dessus du lanceur. */
export function LabsStatusNotice({ envelope, error }: { envelope: LabsEnvelope<unknown> | null; error: string | null }) {
  const hidden = envelope?.status === "not_configured" ? envelope.message : null;
  useEffect(() => logHidden("concurrents", hidden), [hidden]);
  return (
    <div className="space-y-3" aria-live="polite">
      {error ? (
        <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {envelope?.status === "not_configured" ? (
        <Box icon={<Ban className="size-4" />} title="Le service d'analyse (DataForSEO) n'est pas encore relié" tone="warn">
          <p>Demandez à la personne qui administre le tableau de bord de le relier, puis revenez ici : aucune analyse ne peut être lancée d&apos;ici là.</p>
        </Box>
      ) : null}
      {envelope?.status === "cap_reached" ? (
        <Box icon={<AlertTriangle className="size-4" />} title="Plafond mensuel atteint" tone="warn">
          {envelope.message ? <p>{readableMessage("concurrents", null, envelope.message)}</p> : null}
          <SpendCounter envelope={envelope} />
          <p>Les nouvelles analyses reprendront le mois prochain. Les données déjà collectées restent consultables.</p>
        </Box>
      ) : null}
      {envelope?.status === "unsupported_location" ? (
        <Box icon={<Globe className="size-4" />} title="Pays ou langue non pris en charge par DataForSEO Labs" tone="warn">
          <p>{envelope.message ? readableMessage("concurrents", null, envelope.message) : "Le pays du site n'a pas de code de lieu DataForSEO : l'analyse est impossible pour l'instant."}</p>
        </Box>
      ) : null}
    </div>
  );
}

/**
 * Estimation et bouton. `onLaunch(refresh)` : `refresh` vrai = actualisation demandée explicitement.
 * `blockedReason` : raison (texte) quand le panneau ne peut pas lancer pour une autre cause (aucun concurrent choisi…).
 */
export function LabsLauncher({
  envelope,
  launching,
  loading,
  onLaunch,
  launchLabel,
  blockedReason,
  className,
}: {
  envelope: LabsEnvelope<unknown> | null;
  launching: boolean;
  loading?: boolean;
  onLaunch: (refresh: boolean) => void;
  launchLabel: string;
  blockedReason?: string | null;
  className?: string;
}) {
  const plan = launchPlan(envelope);
  if (!envelope || !plan.show) return null;

  const blocked = Boolean(blockedReason);
  const disabled = !plan.enabled || launching || Boolean(loading) || blocked;
  const estimate = plan.estimateUsd !== null ? ` (≈ ${formatUsd(plan.estimateUsd)})` : "";
  const label = launching ? "Analyse en cours…" : `${plan.refresh ? "Actualiser" : launchLabel}${estimate}`;
  const showParts = envelope.estimateParts.length > 0 && plan.estimateUsd !== null && plan.enabled;
  const expires = formatCollectDate(envelope.expiresAt);
  const canCharge = envelope.status === "needs_call" || envelope.status === "ready";

  return (
    <section aria-label="Coût de l'analyse" aria-busy={launching || undefined} className={cn("space-y-3 rounded-xl border border-border bg-card px-4 py-3", className)}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="button" onClick={() => onLaunch(plan.refresh)} disabled={disabled} variant={plan.refresh ? "outline" : "default"}>
          {launching ? <Loader2 className="animate-spin" aria-hidden /> : plan.refresh ? <RefreshCw aria-hidden /> : <Play aria-hidden />}
          {label}
        </Button>
        {canCharge && envelope.spend.configured ? (
          <p className="text-xs text-muted-foreground tabular-nums">
            Il reste {formatUsd(envelope.spend.remainingUsd)} sur le plafond mensuel de {formatUsdRound(envelope.spend.capUsd)}.
          </p>
        ) : null}
      </div>

      {blockedReason ? <p className="text-xs text-muted-foreground">{blockedReason}</p> : null}

      {showParts ? (
        <ul className="space-y-0.5 text-xs text-muted-foreground" aria-label="Détail du coût estimé">
          {envelope.estimateParts.map((part) => (
            <li key={part.label} className="flex justify-between gap-3 tabular-nums">
              <span className="min-w-0">{part.label}</span>
              <span className="shrink-0">{formatUsd(part.usd)}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {plan.refresh ? (
        <p className="text-xs text-muted-foreground">
          {plan.estimateUsd === null ? "Actualiser relance l'appel payant : un nouveau coût est facturé. " : ""}
          Les données actuelles restent valables{expires ? ` jusqu'au ${expires}` : ""} et ne coûtent rien à consulter.
        </p>
      ) : canCharge ? (
        <p className="text-xs text-muted-foreground">
          {expires
            ? `Données mises en cache 30 jours : un nouveau lancement avant le ${expires} ne coûte rien, sauf si vous demandez une actualisation.`
            : "Les résultats sont gardés en cache 30 jours : relancer la même analyse pendant cette période ne coûte rien, sauf si vous demandez une actualisation."}
        </p>
      ) : null}

      {envelope.chargedUsd !== null ? (
        <p role="status" className="text-xs font-medium tabular-nums">
          Coût de cet appel : {formatUsd(envelope.chargedUsd)}
        </p>
      ) : null}
    </section>
  );
}
