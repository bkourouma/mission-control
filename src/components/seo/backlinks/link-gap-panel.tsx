"use client";

/**
 * Écart de liens avec les concurrents suivis : les sites qui font un lien vers au moins un concurrent mais pas vers votre
 * site (des sites à démarcher). La lecture (GET) n'est jamais facturée ; tout lancement payant (POST, un appel DataForSEO
 * par concurrent) demande une confirmation explicite du coût, et un seul lancement est possible à la fois.
 * Les domaines affichés sont des données externes : rendus en texte, jamais en HTML.
 */
import { AlertTriangle, Ban, Download, Loader2, Play, RefreshCw, Users } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { formatCount } from "@/components/seo/ui/format";
import { formatUsd } from "@/lib/seo/backlinks/cost";
import { LINK_GAP_LIMIT_PER_COMPETITOR, LINK_GAP_SHAPE_NOTE, type LinkGapData, type LinkGapEnvelope, type LinkGapRunResult } from "@/lib/seo/backlinks/link-gap";
import type { LaunchBody } from "@/lib/seo/backlinks/types";
import { cn } from "@/lib/utils";
import {
  LINK_GAP_PAGE_SIZE,
  formatSpamScore,
  isCostChanged,
  linkGapConfirmationText,
  linkGapErrorMessage,
  linkGapExportUrl,
  linkGapOffer,
  linkGapUrl,
  pageOf,
  quoteCacheSummary,
  rowSummary,
  truncatedCompetitors,
} from "./link-gap-logic";
import { ErrorBlock, Pager, SkeletonRows, TableFrame, Th } from "./parts";
import { DASH, fetchJson, formatIsoDay } from "./table-logic";
import { useFetched } from "./use-fetched";

function Notice({ icon, title, children, warn }: { icon: ReactNode; title: string; children?: ReactNode; warn?: boolean }) {
  return (
    <div className={cn("flex items-start gap-3 rounded-xl border px-4 py-3 text-sm", warn ? "border-high/40 bg-high/10" : "border-border bg-card")}>
      <span className={cn("mt-0.5 shrink-0", warn ? "text-high" : "text-muted-foreground")} aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{title}</p>
        {children ? <div className="space-y-1 break-words text-muted-foreground">{children}</div> : null}
      </div>
    </div>
  );
}

function GapTable({ data, loading }: { data: LinkGapData; loading?: boolean }) {
  const [page, setPage] = useState(1);
  const analyzed = data.competitors.filter((c) => c.collectedAt !== null).length;
  const current = pageOf(data.rows, page);
  return (
    <div className="space-y-2">
      <TableFrame caption="Sites qui font un lien vers vos concurrents mais pas vers votre site" minWidth="min-w-[46rem]" busy={loading}>
        <thead className="bg-card shadow-[0_1px_0_var(--border)]">
          <tr>
            <Th>Domaine source</Th>
            <Th title="Concurrents suivis vers lesquels ce site fait un lien">Concurrents liés</Th>
            <Th numeric title="Nombre de vos concurrents vers lesquels ce site fait un lien">Nombre</Th>
            <Th numeric className="min-w-32">
              <span className="inline-flex items-center gap-1">
                Autorité (0-100)
                <InfoTip
                  label="Autorité"
                  text="Estimation de DataForSEO ramenée de 0 à 100 : plus elle est haute, plus le site reçoit lui-même de liens de qualité. Ce n'est pas une mesure officielle de Google."
                />
              </span>
            </Th>
            <Th numeric className="min-w-32">
              <span className="inline-flex items-center gap-1">
                Score de spam
                <InfoTip
                  label="Score de spam"
                  text="Indice du fournisseur DataForSEO, de 0 à 100 : plus il est haut, plus le site ressemble à un site de spam. Vide si le fournisseur ne le donne pas."
                />
              </span>
            </Th>
            <Th title="Première fois que DataForSEO a vu un lien de ce site vers un concurrent">Première vue</Th>
          </tr>
        </thead>
        <tbody>
          {current.items.map((row) => (
            <tr key={row.domain} className="border-t border-border">
              <td className="max-w-[16rem] px-3 py-2 font-medium break-all">{row.domain}</td>
              <td className="max-w-[18rem] px-3 py-2 text-muted-foreground break-words">{row.competitors.join(", ")}</td>
              <td className="px-3 py-2 text-right tabular-nums" title={rowSummary(row, analyzed)}>
                {row.competitorCount}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{row.authority === null ? <span className="text-muted-foreground">{DASH}</span> : row.authority}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatSpamScore(row.spamScore)}</td>
              <td className="px-3 py-2 whitespace-nowrap">{formatIsoDay(row.firstSeen)}</td>
            </tr>
          ))}
        </tbody>
      </TableFrame>
      <Pager total={data.rows.length} page={current.page} pageSize={LINK_GAP_PAGE_SIZE} shown={current.items.length} onPage={setPage} disabled={loading} />
    </div>
  );
}

export function LinkGapPanel({ siteId }: { siteId: string }) {
  const { data: envelope, loading, error, retry, replace } = useFetched<LinkGapEnvelope>(linkGapUrl(siteId));
  const [confirming, setConfirming] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<{ message: string; costChanged: boolean } | null>(null);
  const [lastCost, setLastCost] = useState<number | null>(null);
  const launchingRef = useRef(false);

  const offer = envelope ? linkGapOffer(envelope) : null;

  async function launch() {
    if (!envelope || !offer || offer.kind === null || launchingRef.current) return;
    launchingRef.current = true;
    setLaunching(true);
    setLaunchError(null);
    setLastCost(null);
    const body: LaunchBody = { maxCostUsd: offer.costUsd, ...(offer.actualiser ? { actualiser: true } : {}) };
    try {
      const next = await fetchJson<LinkGapRunResult>(linkGapUrl(siteId), { method: "POST", body });
      const { costUsd, ...rest } = next;
      replace(rest);
      setLastCost(costUsd);
      setConfirming(false);
    } catch (err) {
      setLaunchError({ message: linkGapErrorMessage(err), costChanged: isCostChanged(err) });
      setConfirming(false);
      // Le devis a pu changer (ou une partie a été payée et mise en cache) : on relit l'état (lecture gratuite).
      retry();
    } finally {
      launchingRef.current = false;
      setLaunching(false);
    }
  }

  const data = envelope?.data ?? null;
  const truncated = envelope ? truncatedCompetitors(envelope) : [];

  return (
    <section aria-labelledby={`link-gap-${siteId}`} aria-busy={loading || launching || undefined} className="flex min-w-0 max-w-full flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id={`link-gap-${siteId}`} className="text-lg font-semibold tracking-tight">
            Écart de liens avec vos concurrents
          </h2>
          <p className="text-sm text-muted-foreground">
            Les sites qui font un lien vers au moins un de vos concurrents mais pas vers votre site : ils parlent déjà de votre secteur, ce sont des sites à démarcher en priorité.
          </p>
        </div>
        {data ? (
          <a href={linkGapExportUrl(siteId)} download className={cn(buttonVariants({ variant: "outline", size: "sm" }), "pointer-coarse:min-h-10")}>
            <Download aria-hidden /> Exporter en CSV
          </a>
        ) : null}
      </div>

      <div aria-live="polite" className="space-y-3">
        {error ? <ErrorBlock message={error} onRetry={retry} /> : null}
        {launchError ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            <p className="min-w-0">{launchError.message}</p>
            {launchError.costChanged ? (
              <Button type="button" variant="outline" size="sm" onClick={retry} disabled={loading} className="pointer-coarse:min-h-10">
                <RefreshCw aria-hidden /> Relire le devis
              </Button>
            ) : null}
          </div>
        ) : null}
        {lastCost !== null ? (
          <p role="status" className="rounded-xl border border-ok/40 bg-ok/10 px-4 py-3 text-sm">
            Analyse terminée.{" "}
            {lastCost > 0 ? `Dépense réelle : ${formatUsd(lastCost)}.` : "Rien n'a été facturé : tout venait du cache."}
          </p>
        ) : null}
      </div>

      {loading && !envelope ? (
        <TableFrame caption="Chargement de l'écart de liens" busy>
          <tbody>
            <SkeletonRows cols={5} rows={4} />
          </tbody>
        </TableFrame>
      ) : null}

      {envelope?.status === "no_competitors" ? (
        <Notice icon={<Users className="size-4" />} title="Aucun concurrent suivi">
          <p>Ajoutez des concurrents dans les paramètres du site : l&apos;analyse cherche les sites qui leur font un lien mais pas à vous.</p>
          <Link href={`/seo/${encodeURIComponent(siteId)}/parametres#concurrents`} className="inline-block font-medium text-foreground underline underline-offset-2">
            Ouvrir les paramètres
          </Link>
        </Notice>
      ) : null}

      {envelope?.status === "not_configured" ? (
        <Notice icon={<Ban className="size-4" />} title="Les identifiants DataForSEO ne sont pas renseignés" warn>
          <p>Demandez à la personne qui administre le serveur de les renseigner : aucune analyse ne peut être lancée d&apos;ici là. Les données déjà collectées restent consultables.</p>
        </Notice>
      ) : null}

      {envelope?.status === "cap_reached" ? (
        <Notice icon={<AlertTriangle className="size-4" />} title="Plafond mensuel atteint" warn>
          <p>
            Il reste {formatUsd(envelope.quote.remainingUsd)} sur le plafond du mois, moins que le coût de l&apos;analyse ({formatUsd(envelope.quote.payableUsd)}) : aucune analyse payante
            n&apos;est possible avant le mois suivant. Les données déjà collectées restent consultables.
          </p>
        </Notice>
      ) : null}

      {envelope && envelope.status !== "no_competitors" && envelope.quote.lines.length > 0 ? (
        <section aria-label="Devis de l'analyse" className="space-y-3 rounded-xl border border-border bg-card px-4 py-3">
          <p className="text-sm font-medium">
            Devis : {quoteCacheSummary(envelope.quote)}.{" "}
            <span className="font-normal text-muted-foreground">Rien n&apos;est lancé tant que vous ne confirmez pas.</span>
          </p>
          <ul className="space-y-0.5 text-sm" aria-label="Détail du devis">
            {envelope.quote.lines.map((line) => (
              <li key={line.id} className="flex justify-between gap-3 tabular-nums">
                <span className="min-w-0 break-all">
                  {line.label}
                  <span className="text-muted-foreground"> ({formatCount(line.rows)} sites au plus)</span>
                </span>
                <span className={cn("shrink-0", line.cached ? "text-ok" : "text-muted-foreground")}>
                  {line.cached ? `en cache depuis le ${formatIsoDay(line.cachedAt)}` : formatUsd(line.estimateUsd)}
                </span>
              </li>
            ))}
          </ul>
          <p className="flex justify-between gap-3 border-t border-border pt-2 text-sm font-medium tabular-nums">
            <span>Total à payer</span>
            <span>{formatUsd(envelope.quote.payableUsd)}</span>
          </p>
          <p className="text-xs text-muted-foreground">Reste du plafond mensuel : {formatUsd(envelope.quote.remainingUsd)}.</p>
          {envelope.quote.exceedsCap ? (
            <p className="text-sm text-destructive">Ce total dépasse ce qu&apos;il reste du plafond mensuel : l&apos;analyse est refusée.</p>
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
              className="w-full min-[480px]:w-auto pointer-coarse:min-h-10"
            >
              {launching ? <Loader2 className="animate-spin" aria-hidden /> : offer.kind === "refresh" ? <RefreshCw aria-hidden /> : <Play aria-hidden />}
              {offer.kind === "refresh" ? "Actualiser l'analyse" : "Lancer l'analyse"} ({formatUsd(offer.costUsd)})
            </Button>
          ) : (
            <div role="alertdialog" aria-label="Confirmer le coût" className="space-y-3 rounded-xl border border-high/40 bg-high/10 px-4 py-3 text-sm">
              <p>{linkGapConfirmationText(offer)}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => void launch()} disabled={launching} className="pointer-coarse:min-h-10">
                  {launching ? <Loader2 className="animate-spin" aria-hidden /> : null}
                  {launching ? "Analyse en cours…" : `Confirmer (${formatUsd(offer.costUsd)})`}
                </Button>
                <Button type="button" variant="outline" onClick={() => setConfirming(false)} disabled={launching} className="pointer-coarse:min-h-10">
                  Annuler
                </Button>
              </div>
            </div>
          )}
          {envelope.status === "ready" && !confirming ? (
            <p className="text-xs text-muted-foreground">Les données sont gardées 30 jours : les consulter ne coûte rien. Actualiser relance un appel payant par concurrent.</p>
          ) : null}
        </div>
      ) : null}

      {data && data.rows.length > 0 ? (
        <>
          {envelope?.collectedAt ? <p className="text-xs text-muted-foreground">Données du {formatIsoDay(envelope.collectedAt)} (la plus ancienne des analyses affichées).</p> : null}
          <GapTable key={envelope?.collectedAt ?? "gap"} data={data} loading={loading} />
        </>
      ) : null}

      {data && data.rows.length === 0 ? (
        <Notice icon={<Users className="size-4" />} title="Aucun site à démarcher pour le moment">
          <p>Les sites qui font un lien vers vos concurrents analysés vous font aussi un lien, ou DataForSEO n&apos;en connaît pas encore.</p>
        </Notice>
      ) : null}

      {data && data.missing.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          Pas encore analysés : <span className="break-all">{data.missing.join(", ")}</span>.
        </p>
      ) : null}

      {truncated.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          Pour {truncated.join(", ")}, seuls les {formatCount(LINK_GAP_LIMIT_PER_COMPETITOR)} sites les mieux classés sont gardés : la liste n&apos;est pas exhaustive.
        </p>
      ) : null}

      <p className="rounded-xl border border-border bg-card px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        Les données viennent de DataForSEO (un appel payant par concurrent, lancé uniquement sur votre demande). L&apos;autorité est une estimation, pas une mesure officielle de Google. {LINK_GAP_SHAPE_NOTE}
      </p>
    </section>
  );
}
