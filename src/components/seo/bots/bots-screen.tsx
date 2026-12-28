"use client";

import { Bot, Check, Copy, Info, Lightbulb, Send, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { PageShell } from "@/components/ui/page-shell";
import { DataTable, EmptyState, KpiCard, SEO_CHART_VARS, SectionHeader, TrendChart, formatCount, formatPercent, seoChartColor, type DataColumn } from "@/components/seo/ui";
import { cn } from "@/lib/utils";
import { BOT_PERIODS, type BotErrorRow, type BotMissedPage, type BotPageRow, type BotPeriodDays, type BotsDto, type BotSummary } from "@/lib/seo/bots/types";
import { GROUPED_PAGES_LABEL } from "@/lib/seo/bots/read-logic";
import { adminRequest, formatDay, groupedDaysNote, isErrorStatus, nextStep, pageUrl, statusLabel, statusTone } from "./format";

/** Explication affichée partout où un robot est nommé : l'identité n'est pas vérifiée. */
export const DECLARED_NOTE =
  "Robot déclaré : le nom vient de l'identifiant que le visiteur annonce, et nous ne le vérifions pas auprès de l'éditeur. Quelqu'un peut donc se faire passer pour un robot connu.";

function PathCell({ domain, path }: { domain: string | null; path: string }) {
  const href = pageUrl(domain, path);
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className="break-all underline-offset-2 hover:underline">
      {path}
    </a>
  ) : (
    <span className="break-all">{path}</span>
  );
}

function periodHref(siteId: string, days: BotPeriodDays) {
  return `/seo/${siteId}/robots${days === 28 ? "" : `?jours=${days}`}`;
}

function PeriodLinks({ siteId, days }: { siteId: string; days: BotPeriodDays }) {
  return (
    <nav aria-label="Période" className="inline-flex flex-wrap gap-1 rounded-lg border border-border p-0.5">
      {BOT_PERIODS.map((d) => (
        <Link
          key={d}
          href={periodHref(siteId, d)}
          aria-current={d === days ? "page" : undefined}
          className={cn(buttonVariants({ variant: d === days ? "secondary" : "ghost", size: "sm" }), "pointer-coarse:min-h-11")}
        >
          {d} jours
        </Link>
      ))}
    </nav>
  );
}

function SetupHelp({ siteId, domain, everHadData }: { siteId: string; domain: string | null; everHadData: boolean }) {
  const [copy, setCopy] = useState<"idle" | "ok" | "failed">("idle");
  const request = adminRequest(domain, siteId);
  return (
    <div className="space-y-3 rounded-xl border border-dashed border-border-strong px-4 py-8 text-center">
      <span className="mx-auto flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden>
        <Bot className="size-5" />
      </span>
      <h2 className="type-card-title">Aucun passage de robot à afficher</h2>
      <p className="type-body mx-auto max-w-prose text-pretty text-muted-foreground">
        {everHadData
          ? "Aucun passage n'a été enregistré sur cette période. Essayez une période plus longue ; si rien n'apparaît, demandez à l'administrateur de vérifier que le suivi fonctionne toujours."
          : "Pour voir les robots, le serveur de votre site doit envoyer ici son journal des visites (la liste de tout ce qui l'a consulté). Cela se met en place une seule fois, par la personne qui administre le site."}
      </p>
      <blockquote className="type-body mx-auto max-w-prose rounded-lg bg-muted px-3 py-2 text-left break-words">{request}</blockquote>
      <Button
        type="button"
        variant="outline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(request);
            setCopy("ok");
          } catch {
            setCopy("failed");
          }
        }}
      >
        {copy === "ok" ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copy === "ok" ? "Message copié" : "Copier le message"}
      </Button>
      {copy === "failed" && (
        <p role="alert" className="type-caption text-destructive">
          La copie a échoué : sélectionnez le message et copiez-le à la main.
        </p>
      )}
    </div>
  );
}

const robotColumns: DataColumn<BotSummary>[] = [
  { key: "bot", header: "Robot", accessor: (r) => r.bot, render: (r) => <span className="font-medium">{r.bot}</span> },
  { key: "family", header: "Famille", accessor: (r) => r.family, hideOnMobile: true },
  { key: "publisher", header: "Éditeur", accessor: (r) => r.publisher, hideOnMobile: true },
  { key: "role", header: "Rôle", accessor: (r) => r.role, hideOnMobile: true },
  { key: "hits", header: "Passages", accessor: (r) => r.hits, numeric: true, render: (r) => formatCount(r.hits) },
  {
    key: "errors",
    header: "Erreurs",
    accessor: (r) => r.errorHits,
    numeric: true,
    render: (r) => (r.errorHits > 0 ? <span className="font-medium text-urgent">{formatCount(r.errorHits)} en erreur</span> : formatCount(0)),
  },
  { key: "last", header: "Dernier passage", accessor: (r) => r.lastDay, render: (r) => formatDay(r.lastDay), hideOnMobile: true },
];

export interface BotsScreenProps {
  siteId: string;
  /** Domaine du site : les chemins deviennent des liens vers la page. */
  domain?: string | null;
  data: BotsDto;
  /** Bas de page : emplacement de la section « IndexNow ». */
  children?: ReactNode;
}

/** Écran « Robots » : passages des robots (IA, moteurs de recherche, autres), pages visitées, statuts et pages ignorées par les robots IA. */
export function BotsScreen({ siteId, domain = null, data, children }: BotsScreenProps) {
  const { totals } = data;
  const topSeries = data.daily.slice(0, 4).map((s, i) => ({
    id: s.bot,
    label: s.bot,
    color: seoChartColor(i),
    points: s.points,
  }));

  const aiPageColumns: DataColumn<BotPageRow>[] = [
    {
      key: "path",
      header: "Page",
      accessor: (r) => (r.grouped ? GROUPED_PAGES_LABEL : r.path),
      render: (r) => (r.grouped ? <span className="italic text-muted-foreground">{GROUPED_PAGES_LABEL}</span> : <PathCell domain={domain} path={r.path} />),
    },
    { key: "bots", header: "Robots", accessor: (r) => r.bots.join(", "), hideOnMobile: true },
    { key: "hits", header: "Passages", accessor: (r) => r.hits, numeric: true, render: (r) => formatCount(r.hits) },
  ];
  const errorColumns: DataColumn<BotErrorRow>[] = [
    { key: "path", header: "Page", accessor: (r) => r.path, render: (r) => <PathCell domain={domain} path={r.path} /> },
    { key: "status", header: "Réponse", accessor: (r) => r.status, numeric: true, render: (r) => `${r.status} · ${statusLabel(r.status)}` },
    { key: "bots", header: "Robots", accessor: (r) => r.bots.join(", "), hideOnMobile: true },
    { key: "hits", header: "Passages", accessor: (r) => r.hits, numeric: true, render: (r) => formatCount(r.hits) },
  ];
  const missedColumns: DataColumn<BotMissedPage>[] = [
    { key: "path", header: "Page", accessor: (r) => r.path, render: (r) => <PathCell domain={domain} path={r.path} /> },
    { key: "clicks", header: "Clics Google", accessor: (r) => r.clicks, numeric: true, render: (r) => formatCount(r.clicks) },
    { key: "impressions", header: "Affichages Google", accessor: (r) => r.impressions, numeric: true, render: (r) => formatCount(r.impressions) },
  ];

  return (
    <PageShell size="wide" className={SEO_CHART_VARS}>
      <SectionHeader
        title="Robots"
        description="Les robots sont des programmes qui parcourent le web et lisent vos pages : Google et Bing pour vous classer dans leurs résultats, les assistants IA (ChatGPT, Claude…) pour répondre aux questions. S'ils ne lisent pas une page, elle reste invisible."
        actions={
          <>
            <PeriodLinks siteId={siteId} days={data.days} />
            {children ? (
              <a href="#indexnow" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "pointer-coarse:min-h-11")}>
                <Send aria-hidden /> Signaler une page à Bing
              </a>
            ) : null}
          </>
        }
      />
      <Alert variant="info" role="none" icon={<Lightbulb />} title="Que faire ensuite">
        <p>{nextStep({ hasData: data.hasData, errorHits: totals.errorHits, missedPages: data.missedPages.length })}</p>
      </Alert>

      {!data.hasData ? (
        <>
          <SetupHelp siteId={siteId} domain={domain} everHadData={data.everHadData} />
          {data.missedPages.length > 0 && <MissedSection data={data} columns={missedColumns} />}
        </>
      ) : (
        <>
          <section aria-label="Indicateurs" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="Passages de robots" value={formatCount(totals.hits)} hint={`${data.bots.length} robot${data.bots.length > 1 ? "s" : ""} déclaré${data.bots.length > 1 ? "s" : ""}`} help={DECLARED_NOTE} />
            <KpiCard label="Robots d'IA (assistants)" value={formatCount(totals.aiHits)} hint="Assistants et entraînement" help="Passages des robots d'entreprises d'IA (OpenAI, Anthropic, Perplexity, Meta, Amazon, ByteDance…). Les robots « à la demande » viennent lire une page parce qu'un utilisateur l'a demandée." />
            <KpiCard label="Moteurs de recherche" value={formatCount(totals.searchHits)} hint="Google, Bing, Apple" />
            <KpiCard
              label="Passages en erreur"
              value={totals.hits > 0 ? formatPercent(totals.errorShare) : "—"}
              hint={`${formatCount(totals.errorHits)} réponse${totals.errorHits > 1 ? "s" : ""} en erreur`}
              help="Part des passages qui ont reçu une erreur (page introuvable, accès refusé, panne du serveur). Un robot qui reçoit une erreur n'enregistre pas la page."
            />
          </section>

          <section aria-label="Passages par jour" className="space-y-3">
            <SectionHeader as="h2" title="Passages par jour" description="Les quatre robots les plus actifs de la période. Les autres figurent dans le tableau ci-dessous." />
            <div className="rounded-xl border border-border bg-card p-3 sm:p-4">
              <TrendChart series={topSeries} showPrevious={false} emptyLabel="Aucun passage sur cette période." />
            </div>
          </section>

          <section aria-label="Robots" className="space-y-3">
            <SectionHeader as="h2" title="Robots détectés" description="Chaque robot reconnu, son éditeur et son rôle." />
            <DataTable stickyFirstColumn columns={robotColumns} rows={data.bots} getRowId={(r) => r.bot} defaultSort={{ key: "hits", direction: "desc" }} pageSize={25} caption="Robots détectés sur la période" exportFileName="robots" emptyLabel="Aucun robot détecté." />
          </section>

          <section aria-label="Pages lues par les robots d'IA" className="space-y-3">
            <SectionHeader as="h2" title="Pages les plus lues par les robots d'IA" description="Les pages que les assistants IA lisent le plus : ce sont celles qu'ils sont susceptibles de citer." />
            {data.topAiPages.length === 0 ? (
              <EmptyState title="Aucun robot d'IA n'a visité de page sur cette période" />
            ) : (
              <DataTable stickyFirstColumn columns={aiPageColumns} rows={data.topAiPages} getRowId={(r) => r.path} defaultSort={{ key: "hits", direction: "desc" }} pageSize={10} caption="Pages les plus lues par les robots d'IA" />
            )}
          </section>

          <section aria-label="Réponses du site" className="space-y-3">
            <SectionHeader as="h2" title="Réponses du site aux robots" description="Ce que le site a répondu à chaque passage, avec son code technique. Les erreurs (codes à partir de 400) empêchent les robots de lire la page." />
            <ul className="space-y-1.5 rounded-xl border border-border bg-card p-3 sm:p-4" aria-label="Répartition des codes de réponse">
              {data.statuses.map((s) => (
                <li key={s.status} className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-3 text-sm">
                  <span className={cn("tabular-nums", isErrorStatus(s.status) && "font-medium text-urgent")}>{s.status}</span>
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="h-2 rounded-full bg-muted" style={{ width: "100%" }} aria-hidden>
                      <span
                        className={cn("block h-2 rounded-full", statusTone(s.status) === "ok" ? "bg-[var(--seo-chart-2)]" : statusTone(s.status) === "redirect" ? "bg-[var(--seo-chart-3)]" : "bg-urgent")}
                        style={{ width: `${Math.max(2, Math.round(s.share * 100))}%` }}
                      />
                    </span>
                    <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{statusLabel(s.status)}</span>
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {formatCount(s.hits)} · {formatPercent(s.share)}
                  </span>
                </li>
              ))}
            </ul>
            {data.errorPages.length > 0 && (
              <div className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-sm font-medium">
                  <ShieldAlert className="size-4 text-urgent" aria-hidden />
                  Pages qui ont répondu par une erreur
                </h3>
                <DataTable stickyFirstColumn columns={errorColumns} rows={data.errorPages} getRowId={(r) => `${r.path}|${r.status}`} defaultSort={{ key: "hits", direction: "desc" }} pageSize={10} caption="Pages en erreur pour les robots" />
              </div>
            )}
          </section>

          <MissedSection data={data} columns={missedColumns} />
        </>
      )}

      <p className="type-caption flex items-start gap-1.5 text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 text-pretty">
          {DECLARED_NOTE} Période : du {formatDay(data.range.from)} au {formatDay(data.range.to)} (jours comptés à l&apos;heure universelle, jusqu&apos;à hier : le jour en cours n&apos;est pas encore complet).
        </span>
      </p>

      <div id="indexnow" className="scroll-mt-32">
        {children}
      </div>
    </PageShell>
  );
}

function MissedSection({ data, columns }: { data: BotsDto; columns: DataColumn<BotMissedPage>[] }) {
  const groupedNote = groupedDaysNote(data.groupedDays);
  return (
    <section aria-label="Pages importantes sans robot d'IA" className="space-y-3">
      <SectionHeader
        as="h2"
        title="Pages importantes jamais lues par un robot d'IA"
        description="Les pages les plus vues sur Google (Search Console) qu'aucun robot d'IA n'a visitées sur la période."
      />
      {groupedNote && data.hasGscData && data.missedPages.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 text-pretty">{groupedNote}</span>
        </p>
      )}
      {!data.hasGscData ? (
        <EmptyState title="Pas encore de données Google par page" description="Reliez Search Console dans les paramètres du site pour comparer avec les pages les plus vues sur Google." />
      ) : data.missedPages.length === 0 ? (
        <EmptyState title="Toutes vos pages les plus vues ont été lues par un robot d'IA" />
      ) : (
        <DataTable stickyFirstColumn columns={columns} rows={data.missedPages} getRowId={(r) => r.path} defaultSort={{ key: "clicks", direction: "desc" }} pageSize={10} caption="Pages importantes sans passage d'un robot d'IA" />
      )}
    </section>
  );
}
