"use client";

/**
 * Comparaison d'autorité avec les concurrents suivis. La lecture (GET) n'est jamais facturée ; tout lancement payant
 * (POST) demande une confirmation explicite du coût et un seul lancement est possible à la fois.
 */
import { AlertTriangle, Ban, Loader2, Play, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { formatCount } from "@/components/seo/ui/format";
import { authorityLevel } from "@/lib/seo/backlinks/authority";
import { formatUsd } from "@/lib/seo/backlinks/cost";
import type { AuthorityComparison, ComparisonEnvelope, LaunchBody } from "@/lib/seo/backlinks/types";
import { cn } from "@/lib/utils";
import { ExportButton } from "./export-button";
import { ErrorBlock, HIDE_ON_MOBILE, SkeletonRows, TableFrame, Th } from "./parts";
import { DASH, apiErrorMessage, barWidth, comparisonUrl, fetchJson, formatGap, formatIsoDay, formatPercentValue, launchOffer } from "./table-logic";
import { useFetched } from "./use-fetched";

const TONE_BAR: Record<string, string> = { good: "bg-success", ok: "bg-warning", weak: "bg-destructive", unknown: "bg-muted-foreground" };

function Notice({ icon, title, children, warn }: { icon: ReactNode; title: string; children?: ReactNode; warn?: boolean }) {
  return (
    <div className={cn("flex items-start gap-3 rounded-xl border px-4 py-3 text-sm", warn ? "border-warning/40 bg-warning/10" : "border-border bg-card")}>
      <span className={cn("mt-0.5 shrink-0", warn ? "text-warning" : "text-muted-foreground")} aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{title}</p>
        {children ? <div className="space-y-1 text-muted-foreground">{children}</div> : null}
      </div>
    </div>
  );
}

function ComparisonTable({ comparison, loading }: { comparison: AuthorityComparison; loading?: boolean }) {
  return (
    <TableFrame caption="Autorité de votre site et de vos concurrents" minWidth="md:min-w-[44rem]" busy={loading}>
      <thead className="bg-card shadow-[0_1px_0_var(--border)]">
        <tr>
          <Th>Domaine</Th>
          <Th className="md:min-w-36">
            <span className="inline-flex items-center gap-1">
              Autorité (0-100)
              <InfoTip label="Autorité" text="Estimation de DataForSEO ramenée de 0 à 100 : plus elle est haute, plus le domaine reçoit de liens de qualité. Ce n'est pas une mesure officielle de Google." />
            </span>
          </Th>
          <Th numeric title="Différence d'autorité entre ce domaine et votre site, en points">Écart avec votre site</Th>
          <Th className={HIDE_ON_MOBILE} numeric title="Nombre total de liens externes pointant vers ce domaine">Liens entrants</Th>
          <Th className={HIDE_ON_MOBILE} numeric title="Nombre de sites différents qui font un lien vers ce domaine">Domaines référents</Th>
          <Th className={HIDE_ON_MOBILE} numeric title="Part des liens qui transmettent de l'autorité (les autres sont en nofollow)">% dofollow</Th>
          <Th className={HIDE_ON_MOBILE} title="Date du relevé utilisé pour ce domaine">Données du</Th>
        </tr>
      </thead>
      <tbody>
        {comparison.rows.map((row) => {
          const level = authorityLevel(row.authority);
          return (
            <tr key={row.domain} className={cn("border-t border-border", row.isOwn && "font-medium [&>td]:bg-[color-mix(in_oklab,var(--primary)_10%,var(--card))]!")}>
              <td className="max-w-[14rem] px-3 py-2 break-all">
                {row.domain}
                {row.isOwn ? <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-[0.7rem] font-normal">Votre site</span> : null}
              </td>
              <td className="px-3 py-2">
                {row.authority === null ? (
                  <span className="text-muted-foreground">{DASH}</span>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="w-7 text-right tabular-nums">{row.authority}</span>
                    <div
                      role="progressbar"
                      aria-label={`Autorité de ${row.domain}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={row.authority}
                      aria-valuetext={`${row.authority} sur 100, ${level.label.toLowerCase()}`}
                      className="h-2 min-w-16 flex-1 overflow-hidden rounded-full bg-muted"
                    >
                      <div className={cn("h-full rounded-full", TONE_BAR[level.tone])} style={{ width: `${barWidth(row.authority)}%` }} />
                    </div>
                  </div>
                )}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{row.isOwn ? <span className="text-muted-foreground">{DASH}</span> : formatGap(row.gapToOwn)}</td>
              <td className={cn("px-3 py-2 text-right tabular-nums", HIDE_ON_MOBILE)}>{formatCount(row.backlinks)}</td>
              <td className={cn("px-3 py-2 text-right tabular-nums", HIDE_ON_MOBILE)}>{formatCount(row.referringDomains)}</td>
              <td className={cn("px-3 py-2 text-right tabular-nums", HIDE_ON_MOBILE)}>{formatPercentValue(row.dofollowPercent)}</td>
              <td className={cn("px-3 py-2 whitespace-nowrap", HIDE_ON_MOBILE)}>{formatIsoDay(row.collectedAt)}</td>
            </tr>
          );
        })}
      </tbody>
    </TableFrame>
  );
}

export function ComparisonPanel({ siteId, competitors }: { siteId: string; competitors: string[] }) {
  const hasCompetitors = competitors.length > 0;
  const url = hasCompetitors ? comparisonUrl(siteId) : null;
  const { data: envelope, loading, error, retry, replace } = useFetched<ComparisonEnvelope>(url);
  const [confirming, setConfirming] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const launchingRef = useRef(false);

  if (!hasCompetitors) {
    return (
      <Notice icon={<Ban className="size-4" />} title="Aucun concurrent suivi">
        <p>Ajoutez des concurrents dans les paramètres du site pour comparer leur autorité à la vôtre.</p>
        <Link href={`/seo/${encodeURIComponent(siteId)}/parametres#concurrents`} className="inline-block font-medium text-foreground underline underline-offset-2">
          Ouvrir les paramètres
        </Link>
      </Notice>
    );
  }

  const offer = envelope ? launchOffer(envelope.status, envelope.quote) : null;

  async function launch() {
    if (!envelope || !offer || offer.kind === null || launchingRef.current) return;
    launchingRef.current = true;
    setLaunching(true);
    setLaunchError(null);
    const body: LaunchBody = { maxCostUsd: offer.costUsd, ...(offer.actualiser ? { actualiser: true } : {}) };
    try {
      const next = await fetchJson<ComparisonEnvelope>(comparisonUrl(siteId), { method: "POST", body });
      replace(next);
      setConfirming(false);
    } catch (err) {
      setLaunchError(apiErrorMessage(err));
      setConfirming(false);
      // Le devis a pu changer : on relit l'état (lecture gratuite).
      retry();
    } finally {
      launchingRef.current = false;
      setLaunching(false);
    }
  }

  const comparison = envelope?.comparison ?? null;
  const verb = offer?.kind === "refresh" ? "Actualiser" : "Comparer";

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-4" aria-busy={loading || launching || undefined}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Autorité du domaine de votre site et de {competitors.length > 1 ? "vos concurrents suivis" : "votre concurrent suivi"}.</p>
        <ExportButton siteId={siteId} type="concurrents" />
      </div>

      <div aria-live="polite" className="space-y-3">
        {error ? <ErrorBlock message={error} onRetry={retry} /> : null}
        {launchError ? (
          <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {launchError}
          </p>
        ) : null}
      </div>

      {loading && !envelope ? (
        <TableFrame caption="Chargement de la comparaison" busy>
          <tbody>
            <SkeletonRows cols={5} rows={4} />
          </tbody>
        </TableFrame>
      ) : null}

      {envelope?.status === "not_configured" ? (
        <Notice icon={<Ban className="size-4" />} title="Le service de mesure DataForSEO n’est pas connecté" warn>
          <p>Demandez à la personne qui administre l’application de le connecter : aucune comparaison ne peut être lancée d&apos;ici là.</p>
        </Notice>
      ) : null}

      {envelope?.status === "cap_reached" ? (
        <Notice icon={<AlertTriangle className="size-4" />} title="Plafond mensuel atteint" warn>
          <p>Il reste {formatUsd(envelope.quote.remainingUsd)} sur le plafond du mois : une nouvelle comparaison payante n&apos;est pas possible. Les données déjà collectées restent consultables.</p>
        </Notice>
      ) : null}

      {envelope?.status === "needs_call" ? (
        <section aria-label="Devis de la comparaison" className="space-y-3 rounded-xl border border-border bg-card px-4 py-3">
          <p className="text-sm font-medium">
            {comparison && comparison.rows.length > 1 ? "Certains concurrents n'ont pas encore de données." : "Aucune comparaison n'a encore été faite."}{" "}
            <span className="font-normal text-muted-foreground">Voici le devis, rien n&apos;est lancé tant que vous ne confirmez pas.</span>
          </p>
          <ul className="space-y-0.5 text-sm" aria-label="Détail du devis">
            {envelope.quote.lines.map((line) => (
              <li key={line.id} className="flex justify-between gap-3 tabular-nums">
                <span className="min-w-0 break-all">{line.label}</span>
                <span className="shrink-0 text-muted-foreground">{line.cached ? "déjà en cache" : formatUsd(line.estimateUsd)}</span>
              </li>
            ))}
          </ul>
          <p className="flex justify-between gap-3 border-t border-border pt-2 text-sm font-medium tabular-nums">
            <span>Total à payer</span>
            <span>{formatUsd(envelope.quote.payableUsd)}</span>
          </p>
          {envelope.quote.exceedsCap ? (
            <p className="text-sm text-destructive">Ce total dépasse ce qu&apos;il reste du plafond mensuel ({formatUsd(envelope.quote.remainingUsd)}) : la comparaison est refusée.</p>
          ) : null}
        </section>
      ) : null}

      {offer && offer.kind !== null && envelope ? (
        <div className="space-y-3">
          {!confirming ? (
            <Button
              type="button"
              variant={offer.kind === "refresh" ? "outline" : "default"}
              disabled={!offer.enabled || launching}
              onClick={() => setConfirming(true)}
            >
              {offer.kind === "refresh" ? <RefreshCw aria-hidden /> : <Play aria-hidden />}
              {verb} ({formatUsd(offer.costUsd)})
            </Button>
          ) : (
            <div role="alertdialog" aria-label="Confirmer le coût" className="space-y-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
              <p>
                {offer.kind === "refresh" ? "Cette actualisation ignore les données en cache et" : "Cette comparaison"} sera facturée jusqu&apos;à{" "}
                <strong className="tabular-nums">{formatUsd(offer.costUsd)}</strong> sur votre compte DataForSEO. Voulez-vous continuer ?
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => void launch()} disabled={launching}>
                  {launching ? <Loader2 className="animate-spin" aria-hidden /> : null}
                  {launching ? "Comparaison en cours…" : `Confirmer (${formatUsd(offer.costUsd)})`}
                </Button>
                <Button type="button" variant="outline" onClick={() => setConfirming(false)} disabled={launching}>
                  Annuler
                </Button>
              </div>
            </div>
          )}
          {envelope.status === "ready" && !confirming ? (
            <p className="text-xs text-muted-foreground">Les données sont gardées 30 jours : les consulter ne coûte rien. Actualiser relance les appels payants.</p>
          ) : null}
        </div>
      ) : null}

      {comparison && comparison.rows.length > 0 ? <ComparisonTable comparison={comparison} loading={loading} /> : null}

      {comparison && comparison.missing.length > 0 ? (
        <section aria-label="Domaines sans donnée" className="rounded-xl border border-border bg-card px-4 py-3 text-sm">
          <p className="font-medium">Sans donnée pour le moment</p>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            {comparison.missing.map((domain) => (
              <li key={domain} className="break-all">
                {domain}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
