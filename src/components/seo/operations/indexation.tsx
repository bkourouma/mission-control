"use client";
import { Fragment, type FormEvent } from "react";
import { canonicalComparison, describeInspection, formatInstantDayFr } from "@/lib/seo/indexation/labels";
import { nextInspectionAt } from "@/lib/seo/indexation/schedule-logic";
import { parseInspection, sameCanonical, type InspectionSnapshot } from "@/lib/seo/indexation/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { humaniserTexte, libelle } from "./labels";
import { useShowMore } from "./show-more";
import { Attente, Field, json, Panel, parsed, rawClass, summaryClass, type Data } from "./parts";

/** Résultat d'inspection Search Console lisible (null pour tout autre résultat, affiché comme avant). */
export function inspectionOf(kind: string, result: string | null | undefined, domain: string): InspectionSnapshot | null {
  if (kind !== "URL_INSPECTION" || !result) return null;
  return parseInspection({ result, finishedAt: null }, domain, new Date());
}

/** Résultat d'inspection en clair ; le JSON reste accessible dans « Données brutes », replié. */
export function InspectionResult({ inspection, raw }: { inspection: InspectionSnapshot; raw: string }) {
  return (
    <div className="mt-1 max-w-md space-y-1 text-xs">
      <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-0.5">
        {describeInspection(inspection).map((line) => (
          <Fragment key={line.label}>
            <dt className="text-muted-foreground">{line.label}</dt>
            <dd className="break-words">{line.value}</dd>
          </Fragment>
        ))}
      </dl>
      <details>
        <summary className={summaryClass}>Données brutes</summary>
        <pre className={rawClass}>{json(parsed(raw))}</pre>
      </details>
    </div>
  );
}

/**
 * Phrase de la vérification automatique : l'accueil et les pages importantes sont revérifiés chaque semaine (site relié à
 * Search Console), avec la date prévue pour l'accueil (7 jours après sa dernière inspection, ou au prochain passage).
 */
export function automaticInspectionText(o: { searchConsoleLinked: boolean; homeInspectedAt: string | null; now: Date }): string {
  if (!o.searchConsoleLinked)
    return "Reliez une propriété Search Console au site : l’accueil et les pages importantes seront alors revérifiés automatiquement chaque semaine.";
  const next = nextInspectionAt(o.homeInspectedAt, o.now);
  const when = Date.parse(next) <= o.now.getTime() ? "au prochain passage automatique (dans l’heure)" : `vers le ${formatInstantDayFr(next)}`;
  return `L’accueil et les pages importantes sont revérifiés automatiquement chaque semaine dans Search Console. Prochaine vérification de l’accueil : ${when}.`;
}

export function IndexationSection({ data, busy, attente, onInspect }: { data: Data; busy: boolean; attente: ReadonlySet<string>; onInspect: (event: FormEvent<HTMLFormElement>) => void }) {
  // Les pages à surveiller d'abord ; l'ordre reçu est conservé dans chaque groupe.
  const pages = useShowMore(
    [...data.indexationCoverage.filter((row) => row.signals.length > 0), ...data.indexationCoverage.filter((row) => !row.signals.length)],
    "page",
    "pages",
  );
  return (
    <Panel
      id="indexation"
      titleId="op-s10"
      title="Indexation et passages des robots"
      description="Search Console renseigne la version présente dans l’index Google. Les passages Googlebot sont vérifiés par DNS et conservés 30 jours."
    >
      <p className="text-sm">
        {automaticInspectionText({
          searchConsoleLinked: data.site.searchConsoleLinked === true,
          homeInspectedAt: data.indexationCoverage.find((row) => row.path === "/")?.inspectionAt ?? null,
          now: new Date(),
        })}
      </p>
      <form className="space-y-1.5" onSubmit={onInspect}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="URL à inspecter" className="flex-1 basis-64">
            <Input name="url" type="url" required placeholder={`https://${data.site.domain}/`} />
          </Field>
          <Button type="submit" variant="outline" loading={attente.has("INSPECTION")} disabled={busy}>
            Demander l’inspection
          </Button>
        </div>
        <Attente active={attente.has("INSPECTION")} />
        <p className="type-caption text-muted-foreground">
          Interroge Google sur cette page, sans rien modifier sur le site. 50 inspections au plus par jour et par site.
        </p>
      </form>
      {!data.robots.length && <p className="text-sm text-muted-foreground">Aucun passage vérifié reçu du collecteur de journaux serveur.</p>}
      {data.robots.length > 0 && (
        <details className="text-sm">
          <summary className={summaryClass}>Passages vérifiés des robots ({data.robots.length})</summary>
          <ul className="max-h-72 space-y-1 overflow-auto">
            {data.robots.map((row) => (
              <li key={row.id} className="break-words">
                {row.day} · {row.path} · HTTP {row.status} · {row.count} passages
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="divide-y divide-border">
        {pages.visible.map((row) => (
          <details key={row.url} className="text-sm">
            <summary className={`${summaryClass} break-words`}>
              {row.path} · index Google : {row.indexedVerdict ? libelle(row.indexedVerdict, "indexation") : "non observé"} · audit HTTP{" "}
              {row.auditStatus ?? "non mesuré"} · {row.botCount} passages vérifiés
              {row.signals.length > 0 && <span className="font-medium text-warning"> · {row.signals.length} à surveiller</span>}
            </summary>
            <div className="space-y-2 pb-3 text-sm">
              {row.indexedReason ? (
                <p>
                  <span className="font-medium">Raison donnée par Google :</span> {row.indexedReason}
                </p>
              ) : null}
              <ul className="space-y-0.5">
                <li>Inspection Search Console : {row.inspectionAt ? formatInstantDayFr(row.inspectionAt) : "jamais effectuée"}</li>
                <li>
                  Dernier passage du robot de Google (selon Search Console) :{" "}
                  {row.indexedCrawlAt ? formatInstantDayFr(row.indexedCrawlAt) : "inconnu"}
                </li>
                <li>
                  Dernier passage vérifié dans les journaux du serveur :{" "}
                  {row.botLastAt ? formatInstantDayFr(row.botLastAt) : "aucun sur 30 jours"}
                </li>
                <li>Audit technique : {row.auditAt ? formatInstantDayFr(row.auditAt) : "page non auditée"}</li>
              </ul>
              {row.googleCanonical || row.userCanonical ? (
                <p className="break-words">
                  {canonicalComparison({
                    googleCanonical: row.googleCanonical ?? null,
                    userCanonical: row.userCanonical ?? null,
                    canonicalMismatch:
                      row.googleCanonical && row.userCanonical ? !sameCanonical(row.googleCanonical, row.userCanonical) : null,
                  })}
                </p>
              ) : null}
              <div>
                <p className="font-medium">Points d’attention</p>
                {row.signals.length ? (
                  <ul className="list-disc pl-5">
                    {row.signals.map((signal) => (
                      <li key={signal}>{libelle(signal)}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground">Aucun point d’attention.</p>
                )}
              </div>
              {row.limitations.length ? (
                <div>
                  <p className="font-medium">Limites de la mesure</p>
                  <ul className="list-disc pl-5 text-muted-foreground">
                    {row.limitations.map((limit) => (
                      <li key={limit}>{humaniserTexte(libelle(limit))}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <details>
                <summary className={summaryClass}>Données brutes</summary>
                <pre className={rawClass}>{json({ signals: row.signals, limitations: row.limitations })}</pre>
              </details>
            </div>
          </details>
        ))}
      </div>
      {pages.toggle}
    </Panel>
  );
}
