"use client";

/**
 * Liens à récupérer : backlinks dont la page cible de votre site n'existe plus. Chaque ligne propose la page vivante la plus
 * proche et la règle de redirection 301 (nginx et Apache) à copier. Lecture seule : rien n'est facturé ni modifié.
 * Les adresses et domaines affichés sont des données externes : rendus en texte, jamais en HTML.
 */
import { AlertTriangle, Check, ClipboardList, Copy, Download, Link2Off, SearchX } from "lucide-react";
import Link from "next/link";
import { Fragment, useRef, useState, type ReactNode } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { InfoTip } from "@/components/seo/ui/info-tip";
import type { ReclaimItem, ReclaimReport } from "@/lib/seo/backlinks/reclaim";
import { cn } from "@/lib/utils";
import { ErrorBlock, HIDE_ON_MOBILE, Pager, SafeLink, SkeletonRows, TableFrame, Th } from "./parts";
import {
  RECLAIM_301_HELP,
  RECLAIM_INTRO,
  RECLAIM_PAGE_SIZE,
  auditScreenUrl,
  copyMessage,
  dataDatesText,
  linksSummary,
  pageOf,
  proximityText,
  reclaimExportUrl,
  reclaimUrl,
  reclaimView,
  truncatedText,
} from "./reclaim-logic";
import { formatDay } from "./screen-logic";
import { DASH } from "./table-logic";
import { useFetched } from "./use-fetched";

function Notice({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
      <span className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{title}</p>
        {children ? <div className="space-y-1 break-words text-muted-foreground">{children}</div> : null}
      </div>
    </div>
  );
}

/** Règle copiable : texte sélectionnable et vrai bouton, avec libellé explicite pour les lecteurs d'écran. */
function RuleLine({ kind, rule, path, onCopy, copied }: { kind: "nginx" | "apache"; rule: string; path: string; onCopy: (kind: "nginx" | "apache", rule: string, path: string) => void; copied: boolean }) {
  const name = kind === "nginx" ? "nginx" : "Apache";
  return (
    <div className="flex items-start gap-2">
      <span className="mt-1 w-12 shrink-0 text-xs font-medium text-muted-foreground">{name}</span>
      <code className="min-w-0 flex-1 rounded-md bg-muted px-2 py-1 text-xs break-all">{rule}</code>
      <Button type="button" variant="outline" size="sm" className="shrink-0" aria-label={`Copier la règle ${name} pour ${path}`} onClick={() => onCopy(kind, rule, path)}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copied ? "Copié" : "Copier"}
      </Button>
    </div>
  );
}

function ReclaimTable({ items, onCopy, copiedKey }: { items: ReclaimItem[]; onCopy: (kind: "nginx" | "apache", rule: string, path: string) => void; copiedKey: string | null }) {
  const [page, setPage] = useState(1);
  const current = pageOf(items, page);
  return (
    <div className="space-y-2">
      <TableFrame caption="Pages de votre site qui n'existent plus et vers lesquelles des sites font un lien" minWidth="md:min-w-[48rem]">
        <thead className="bg-card shadow-[0_1px_0_var(--border)]">
          <tr>
            <Th>Page perdue</Th>
            <Th className={HIDE_ON_MOBILE}>Motif</Th>
            <Th title="Nombre de liens vers cette page, et de sites différents qui les font">Liens</Th>
            <Th numeric className="max-md:hidden md:min-w-28">
              <span className="inline-flex items-center gap-1">
                Meilleure autorité
                <InfoTip
                  label="Autorité"
                  text="Estimation de DataForSEO ramenée de 0 à 100 pour le meilleur des sites qui font un lien vers cette page. Ce n'est pas une mesure officielle de Google."
                />
              </span>
            </Th>
            <Th>
              <span className="inline-flex items-center gap-1">
                Page proposée
                <InfoTip label="Redirection 301" text={RECLAIM_301_HELP} />
              </span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {current.items.map((item) => (
            <Fragment key={item.targetUrl}>
            <tr className="border-t border-border align-top">
              <td className="max-w-[16rem] px-3 py-2">
                <SafeLink href={item.targetUrl} className="font-medium break-all" title={item.targetUrl}>
                  {item.path}
                </SafeLink>
              </td>
              <td className={cn("max-w-[16rem] px-3 py-2 text-muted-foreground", HIDE_ON_MOBILE)}>
                <p className="break-words">{item.reasonText}</p>
                {item.transient ? <p className="mt-1 text-xs">Erreur serveur : elle peut être passagère, vérifiez avant de rediriger.</p> : null}
              </td>
              <td className="max-w-[14rem] px-3 py-2">
                <p className="whitespace-nowrap">{linksSummary(item)}</p>
                {item.sources.length > 0 ? (
                  <p className="mt-1 text-xs break-words text-muted-foreground">
                    {item.sources.map((s) => (s.authority === null ? s.domain : `${s.domain} (${s.authority})`)).join(", ")}
                  </p>
                ) : null}
              </td>
              <td className={cn("px-3 py-2 text-right tabular-nums", HIDE_ON_MOBILE)}>{item.bestAuthority === null ? <span className="text-muted-foreground">{DASH}</span> : item.bestAuthority}</td>
              <td className="max-w-[16rem] px-3 py-2">
                <SafeLink href={item.proposal.url} className="font-medium break-all" title={item.proposal.url}>
                  {item.proposal.path}
                </SafeLink>
                <p className={cn("mt-1 text-xs", item.proposal.fallback ? "font-medium text-foreground" : "text-muted-foreground")}>{proximityText(item.proposal)}</p>
              </td>
            </tr>
            {item.rules.nginx || item.rules.apache || item.rules.note ? (
              <tr>
                {/* Ligne pleine largeur, calée à gauche : l'action reste visible sans faire défiler le tableau. */}
                <td colSpan={5} className="px-3 pb-2">
                  <div className="sticky left-3 w-fit max-w-[min(36rem,calc(100vw-4rem))]">
                    {item.rules.nginx || item.rules.apache ? (
                      <details>
                        <summary className="cursor-pointer rounded-sm py-1 text-xs font-medium underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-3">
                          Règle de redirection pour votre administrateur<span className="sr-only"> ({item.path})</span>
                        </summary>
                        <div className="mt-2 space-y-1.5">
                          {item.rules.nginx ? <RuleLine kind="nginx" rule={item.rules.nginx} path={item.path} onCopy={onCopy} copied={copiedKey === `nginx:${item.path}`} /> : null}
                          {item.rules.apache ? <RuleLine kind="apache" rule={item.rules.apache} path={item.path} onCopy={onCopy} copied={copiedKey === `apache:${item.path}`} /> : null}
                        </div>
                      </details>
                    ) : null}
                    {item.rules.note ? <p className="text-xs break-words text-muted-foreground">{item.rules.note}</p> : null}
                  </div>
                </td>
              </tr>
            ) : null}
            </Fragment>
          ))}
        </tbody>
      </TableFrame>
      <Pager total={items.length} page={current.page} pageSize={RECLAIM_PAGE_SIZE} shown={current.items.length} onPage={setPage} />
    </div>
  );
}

export function ReclaimPanel({ siteId }: { siteId: string }) {
  const { data, loading, error, retry } = useFetched<ReclaimReport>(reclaimUrl(siteId));
  const [announce, setAnnounce] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function onCopy(kind: "nginx" | "apache", rule: string, path: string) {
    let ok = false;
    try {
      await navigator.clipboard.writeText(rule);
      ok = true;
    } catch {
      ok = false;
    }
    setAnnounce(copyMessage(kind, path, ok));
    setCopiedKey(ok ? `${kind}:${path}` : null);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopiedKey(null), 3000);
  }

  const view = data ? reclaimView(data) : null;
  const dates = data ? dataDatesText(data, formatDay) : "";
  const truncated = data && view === "list" ? truncatedText(data.items.length, data.totalTargets) : null;

  return (
    <section aria-labelledby={`reclaim-${siteId}`} aria-busy={loading || undefined} className="flex min-w-0 max-w-full flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id={`reclaim-${siteId}`} className="text-lg font-semibold tracking-tight">
            Liens à récupérer
          </h2>
          <p className="text-sm text-muted-foreground">{RECLAIM_INTRO}</p>
          {dates ? <p className="text-xs text-muted-foreground">{dates}</p> : null}
        </div>
        {view === "list" ? (
          <a href={reclaimExportUrl(siteId)} download className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Download aria-hidden /> Exporter en CSV
          </a>
        ) : null}
      </div>

      {/* Région vocale unique : confirme chaque copie aux lecteurs d'écran. */}
      <p role="status" aria-live="polite" className="sr-only">
        {announce}
      </p>

      {error ? <ErrorBlock message={error} onRetry={retry} /> : null}

      {loading && !data ? (
        <TableFrame caption="Chargement des liens à récupérer" busy>
          <tbody>
            <SkeletonRows cols={5} rows={4} />
          </tbody>
        </TableFrame>
      ) : null}

      {view === "no_snapshot" ? (
        <Notice icon={<Link2Off className="size-4" />} title="Aucun relevé de backlinks pour le moment">
          <p>Les liens à récupérer se lisent dans le dernier relevé de liens. Lancez d&apos;abord un relevé depuis le haut de cette page : le coût vous est présenté avant tout envoi.</p>
        </Notice>
      ) : null}

      {view === "no_audit" ? (
        <Notice icon={<SearchX className="size-4" />} title="Aucun audit terminé pour ce site">
          <p>
            Pour savoir quelles pages de votre site n&apos;existent plus, il faut un audit : il parcourt votre site et note la réponse de chaque page. Lancez-en un, puis revenez ici.
          </p>
          <Link href={auditScreenUrl(siteId)} className="inline-block font-medium text-foreground underline underline-offset-2">
            Ouvrir l&apos;audit du site
          </Link>
        </Notice>
      ) : null}

      {view === "empty" ? (
        <Notice icon={<ClipboardList className="size-4" />} title="Rien à récupérer">
          <p>D&apos;après le dernier audit, aucun des liens du dernier relevé ne mène vers une page qui n&apos;existe plus. Une page absente de l&apos;audit n&apos;est jamais comptée comme perdue.</p>
        </Notice>
      ) : null}

      {data && view === "list" ? (
        <>
          <p className="flex items-start gap-2 rounded-xl border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              Vérifiez chaque page proposée avant d&apos;appliquer une règle : la proposition est calculée à partir des mots de l&apos;adresse et du titre des pages. Une règle ne se copie pas
              toute seule dans votre serveur.
            </span>
          </p>
          <ReclaimTable items={data.items} onCopy={(kind, rule, path) => void onCopy(kind, rule, path)} copiedKey={copiedKey} />
          {truncated ? <p className="text-xs text-muted-foreground">{truncated}</p> : null}
        </>
      ) : null}
    </section>
  );
}
