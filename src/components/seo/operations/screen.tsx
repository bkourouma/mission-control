"use client";
import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import type { OperationsData } from "@/lib/seo/operations/tableau";
import { canonicalComparison, describeInspection, formatInstantDayFr } from "@/lib/seo/indexation/labels";
import { nextInspectionAt } from "@/lib/seo/indexation/schedule-logic";
import { parseInspection, sameCanonical, type InspectionSnapshot } from "@/lib/seo/indexation/status";
import { WhatWorked } from "./what-worked";
import { humaniserDonnees, humaniserTexte, libelle } from "./labels";

type Wire<T> = T extends Date
  ? string
  : T extends Array<infer U>
    ? Wire<U>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T;
type Data = Wire<OperationsData>;
const CAPABILITY_LABELS: Record<string, string> = {
  CODE: libelle("CODE"),
  WORDPRESS_PUBLISH: libelle("WORDPRESS_PUBLISH"),
  DETERMINISTIC_METADATA: libelle("DETERMINISTIC_METADATA"),
};
const show = (value: string) => libelle(value);
/** Détails JSON affichés à l'écran : aucun code interne brut. */
const json = (value: unknown) => JSON.stringify(humaniserDonnees(value), null, 2);
/** Résultat contenant une clé de connexion ou des valeurs à recopier : affiché tel quel, sans aucune transformation. */
const jsonBrut = (value: unknown) => JSON.stringify(value, null, 2);
function date(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString("fr-FR") : "Aucune mesure";
}
function parsed(text: string | null | undefined): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}
const control =
  "w-full min-w-0 rounded-md border bg-background p-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-10";
const button =
  "rounded-md border px-3 py-2 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-10";
const summaryClass =
  "cursor-pointer rounded py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-10";
/** Résultat d'inspection Search Console lisible (null pour tout autre résultat, affiché comme avant). */
function inspectionOf(kind: string, result: string | null | undefined, domain: string): InspectionSnapshot | null {
  if (kind !== "URL_INSPECTION" || !result) return null;
  return parseInspection({ result, finishedAt: null }, domain, new Date());
}

/** Résultat d'inspection en clair ; le JSON reste accessible dans « Données brutes », replié. */
function InspectionResult({ inspection, raw }: { inspection: InspectionSnapshot; raw: string }) {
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
        <pre className="max-w-72 overflow-auto whitespace-pre-wrap break-words text-xs">{json(parsed(raw))}</pre>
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

/** Demande une confirmation explicite avant une action qui modifie des données ou déclenche un traitement. */
function confirmAction(message: string) {
  return typeof window === "undefined" || window.confirm(message);
}

export function OperationsScreen({
  sites,
  initialSiteId,
  initialData,
  initialBusinessResult,
}: {
  sites: { id: string; name: string }[];
  /** Site présélectionné (lien « Voir le détail de l'indexation ») ; à défaut, le premier de la liste. */
  initialSiteId?: string;
  /** Données déjà chargées (tests de rendu) ; absentes en usage normal. */
  initialData?: Data;
  /** Résultat déjà obtenu (tests de rendu) ; absent en usage normal. */
  initialBusinessResult?: unknown;
}) {
  const [siteId, setSiteId] = useState(
    initialSiteId && sites.some((s) => s.id === initialSiteId) ? initialSiteId : (sites[0]?.id ?? ""),
  );
  const [data, setData] = useState<Data | null>(initialData ?? null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [editorial, setEditorial] = useState<unknown>(null);
  const [businessResult, setBusinessResult] = useState<unknown>(initialBusinessResult ?? null);
  // Arrivée par un lien « …#indexation » : la section n'existe qu'une fois les données chargées, on y amène l'utilisateur une fois.
  const scrolledToAnchor = useRef(false);
  useEffect(() => {
    if (!data || scrolledToAnchor.current || typeof window === "undefined") return;
    if (window.location.hash !== "#indexation") return;
    scrolledToAnchor.current = true;
    document.getElementById("indexation")?.scrollIntoView({ block: "start" });
  }, [data]);
  useEffect(() => {
    if (!siteId) return;
    const abort = new AbortController();
    fetch(`/api/seo/sites/${encodeURIComponent(siteId)}/operations`, {
      signal: abort.signal,
    })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        return d;
      })
      .then(setData)
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      });
    return () => abort.abort();
  }, [siteId, refresh]);
  async function send(action: string, value?: unknown, success?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch(
        `/api/seo/sites/${encodeURIComponent(siteId)}/operations`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, value }),
        },
      );
      const result = await r.json();
      if (!r.ok) throw new Error(result.error ?? "Opération refusée");
      setData(result);
      if (success) setNotice(success);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Opération impossible");
    } finally {
      setBusy(false);
    }
  }
  async function business(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const form = event ? new FormData(event.currentTarget) : null;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/seo/sites/${encodeURIComponent(siteId)}/operations/business`, form ? {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: { kind: form.get("kind"), metric: form.get("metric"), eventName: form.get("eventName"), definition: form.get("definition"), provenanceUrl: form.get("provenanceUrl"), reviewAt: new Date(String(form.get("reviewAt"))).toISOString(), enabled: true } }),
      } : undefined);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Source indisponible");
      setBusinessResult(result); setRefresh((v) => v + 1); setNotice(form ? "Source métier enregistrée." : "Recherche des sources terminée.");
    } catch (e) { setError(e instanceof Error ? e.message : "Source indisponible"); }
    finally { setBusy(false); }
  }
  function submit(
    action: string,
    event: FormEvent<HTMLFormElement>,
    build: (f: FormData) => unknown,
  ) {
    event.preventDefault();
    void send(action, build(new FormData(event.currentTarget)), "Enregistrement effectué.");
  }
  async function publication(value: unknown) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/seo/sites/${encodeURIComponent(siteId)}/operations/publications`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(value),
        },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Publication refusée");
      setEditorial(result);
      setRefresh((v) => v + 1);
      setNotice("Opération éditoriale effectuée.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Publication impossible");
    } finally {
      setBusy(false);
    }
  }
  async function inspectUrl(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const url = new FormData(event.currentTarget).get("url");
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/seo/${encodeURIComponent(siteId)}/collectes/indexation`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url }),
        },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Inspection refusée");
      setRefresh((v) => v + 1);
      setNotice("Inspection demandée à Search Console.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Inspection impossible");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="min-w-0 space-y-6 p-4 md:p-6" aria-busy={busy}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">Opérations SEO</h1>
          <p className="mb-2 text-sm text-muted-foreground">
            Préparation, mesures, décisions et publications du site choisi.
          </p>
          <label className="text-sm" htmlFor="operations-site">
            Site
          </label>
          <select
            id="operations-site"
            className={control}
            value={siteId}
            disabled={busy}
            onChange={(e) => {
              setData(null);
              setSiteId(e.target.value);
              setError("");
              setNotice("");
              setEditorial(null);
            }}
          >
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className={button}
          disabled={busy}
          onClick={() => {
            setData(null);
            setNotice("");
            setRefresh((v) => v + 1);
          }}
        >
          Actualiser
        </button>
        <button
          className={button}
          type="button"
          disabled={busy || !siteId}
          title="Analyse le site (technologie, accès, blocages) sans rien modifier."
          onClick={() => {
            if (
              confirmAction(
                "Vérifier la préparation du site ? Le site sera analysé pour détecter sa technologie et ses accès. Rien ne sera modifié sur le site.",
              )
            )
              void send("QUALIFY", undefined, "Préparation du site vérifiée.");
          }}
        >
          Vérifier la préparation du site
        </button>
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      <div role="status" aria-live="polite">
        {notice && (
          <p className="rounded-md border border-ok/40 bg-ok/10 p-3 text-sm">
            {notice}
          </p>
        )}
      </div>
      {!sites.length && (
        <p role="status">Ajoutez un site pour configurer ses opérations.</p>
      )}
      {siteId && !data && !error && (
        <p role="status">Chargement des opérations…</p>
      )}
      {data && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Corrections vérifiées", data.metrics.verified],
              [
                "Corrections autonomes vérifiées",
                data.metrics.autonomousVerified,
              ],
              ["Réouvertures en attente", data.metrics.reopenedByUser],
              ["Mesures obtenues", data.metrics.measurementsObtained],
              [
                "Collectes sans nouvelle mesure (cache)",
                data.metrics.cachedCollections,
              ],
              ["Échecs", data.metrics.failed],
              ["Retours arrière", data.metrics.rolledBack],
              [
                "Coût par correction vérifiée",
                data.metrics.costPerVerifiedActionUsd === null
                  ? "Non disponible"
                  : `${data.metrics.costPerVerifiedActionUsd.toFixed(2)} USD`,
              ],
            ].map(([title, value]) => (
              <div className="rounded-xl border p-4" key={title}>
                <div className="text-sm text-muted-foreground">{title}</div>
                <div className="text-xl font-medium">{value}</div>
              </div>
            ))}
            <p className="text-sm text-muted-foreground sm:col-span-2 lg:col-span-4">
              {humaniserTexte(data.metrics.measurementNote)}
            </p>
          </section>
          <section aria-labelledby="op-s1" className="space-y-3 rounded-xl border p-4">
            <h2 id="op-s1" className="text-lg font-medium">Préparation et capacités</h2>
            <p className="text-sm">Autonomie {data.policy.active && !data.policy.paused ? "active" : "suspendue"} · fusions {data.policy.mergeActive ? "autorisées" : "suspendues"}{data.policy.inactiveReason ? ` · ${libelle(data.policy.inactiveReason)}` : ""}</p>
            <p>
              {data.readiness
                ? `${libelle(data.readiness.technology)} · vérifié le ${date(data.readiness.checkedAt)}`
                : "Qualification à effectuer"}
            </p>
            {Array.isArray(parsed(data.readiness?.blockers)) &&
              (parsed(data.readiness?.blockers) as string[]).map((b) => (
                <p
                  key={b}
                  className="text-sm text-amber-700 dark:text-amber-400"
                >
                  {humaniserTexte(b)}
                </p>
              ))}
            <details className="text-sm">
              <summary className={summaryClass}>Éléments découverts et preuves de rattachement</summary>
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs">{json(parsed(data.readiness?.connections))}</pre>
            </details>
            {["CODE", "WORDPRESS_PUBLISH", "DETERMINISTIC_METADATA"].map(
              (capability) => {
                const current = data.capabilities.find(
                  (c) => c.capability === capability,
                );
                return (
                  <div
                    className="flex flex-wrap items-center justify-between gap-3"
                    key={capability}
                  >
                    <span>
                      {CAPABILITY_LABELS[capability]}
                    </span>
                    <button
                      type="button"
                      className={button}
                      disabled={busy}
                      aria-label={`${current?.enabled ? "Désactiver" : "Activer"} : ${CAPABILITY_LABELS[capability]}`}
                      onClick={() => {
                        const next = !current?.enabled;
                        if (
                          confirmAction(
                            `${next ? "Activer" : "Désactiver"} « ${CAPABILITY_LABELS[capability]} » pour ce site ? ${next ? "L’autonomie pourra agir dans ce cadre." : "L’autonomie n’agira plus dans ce cadre."}`,
                          )
                        )
                          void send(
                            "CAPABILITY",
                            { capability, enabled: next },
                            `${CAPABILITY_LABELS[capability]} : ${next ? "activée" : "désactivée"}.`,
                          );
                      }}
                    >
                      {current?.enabled ? "Désactiver" : "Activer"}
                    </button>
                  </div>
                );
              },
            )}
          </section>
          <section aria-labelledby="op-s2" className="space-y-3 rounded-xl border p-4">
            <h2 id="op-s2" className="text-lg font-medium">Surveillance des pages</h2>
            <p className="text-sm">{data.pageWatch.total} pages suivies · {data.pageWatch.claimedToday}/{data.pageWatch.dailyLimit} contrôles réservés aujourd’hui. Les pages stables sont espacées ; les changements et erreurs passent en priorité.</p>
            <div className="max-h-80 overflow-auto">
              {data.pageWatch.pages.map((p) => <div className="border-b py-2 text-sm break-words" key={p.id}>
                <p>{p.url}</p><p className="text-muted-foreground">Dernier contrôle : {date(p.lastCheckedAt)} · prochain : {date(p.nextCheckAt)} · {p.stableChecks} contrôles stables · {p.consecutiveErrors} erreurs consécutives</p>
              </div>)}
            </div>
          </section>
          <section aria-labelledby="op-s3" className="space-y-3 rounded-xl border p-4">
            <h2 id="op-s3" className="text-lg font-medium">Diagnostic croisé des actions</h2>
            {!data.diagnostics.length && <p className="text-sm">Aucune recommandation en attente à diagnostiquer.</p>}
            {data.diagnostics.map((d) => <details className="rounded border p-3 text-sm" key={d.id}>
              <summary className={summaryClass}>{d.title} · {show(d.diagnosis?.status ?? "INSUFFICIENT_DATA")}</summary>
              <p>Hypothèses : {d.hypotheses?.map(show).join(", ") || "Indéterminées"}. Confiance : {d.diagnosis ? `${Math.round(d.diagnosis.confidence * 100)} %` : "Non disponible"}. Aucune attribution causale.</p>
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs">{json({ sources: d.diagnosis?.evidence, manques: d.diagnosis?.missing, objectifs: d.business, conflits: d.conflicts })}</pre>
            </details>)}
          </section>
          <section aria-labelledby="op-s4" className="space-y-3 rounded-xl border p-4">
            <h2 id="op-s4" className="text-lg font-medium">Sources des résultats métier</h2>
            <p className="text-sm">Un formulaire reçu reste distinct d’un lead qualifié. Les règles de qualification et leur source doivent être explicites. Une absence de collecte ne vaut pas zéro.</p>
            {data.businessSources.map((s) => <div className="rounded border p-3 text-sm" key={s.id}><p>{show(s.metric)} · {show(s.kind)} · {show(s.state)}</p><p>{s.definition}</p><p className="text-muted-foreground">Couverture : {s.coveredFrom ?? "absente"} → {s.coveredTo ?? "absente"} · total observé : {s.totalCount ?? "non disponible"} · révision : {date(s.reviewAt)}</p>{s.lastError && <p>{humaniserTexte(s.lastError)}</p>}</div>)}
            <button type="button" className={button} disabled={busy} onClick={() => { if (confirmAction("Rechercher les sources accessibles ? Le système interroge les outils reliés au site et peut créer une clé de connexion, affichée une seule fois.")) void business(); }}>Rechercher les sources accessibles</button>
            <details><summary className={summaryClass}>Configurer une source et sa règle</summary>
              <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(e) => void business(e)}>
                <label className="flex min-w-0 flex-col gap-1 text-sm">Origine<select className={control} name="kind"><option value="GA4">Google Analytics</option><option value="CRM">CRM</option><option value="WEBHOOK">Formulaire ou application</option></select></label>
                <label className="flex min-w-0 flex-col gap-1 text-sm">Résultat<select className={control} name="metric"><option value="FORM_SUBMISSIONS">Formulaires reçus</option><option value="QUALIFIED_LEADS">Leads qualifiés</option><option value="SALES">Ventes</option><option value="REGISTRATIONS">Inscriptions</option><option value="ORGANIC_CONVERSIONS">Conversions organiques</option></select></label>
                <label className="flex min-w-0 flex-col gap-1 text-sm">Événement mesuré<input name="eventName" className={control} required maxLength={120} /></label>
                <label className="flex min-w-0 flex-col gap-1 text-sm">Source de la règle<input name="provenanceUrl" type="url" className={control} required /></label>
                <label className="flex min-w-0 flex-col gap-1 text-sm sm:col-span-2">Définition et condition de réussite<textarea name="definition" className={control} required minLength={10} /></label>
                <label className="flex min-w-0 flex-col gap-1 text-sm">Prochaine révision<input name="reviewAt" type="date" className={control} required /></label>
                <button className={button} disabled={busy}>Enregistrer la source validée</button>
              </form>
            </details>
            {businessResult !== null && <details open><summary className={summaryClass}>Résultat de la configuration ou de la recherche</summary><p className="text-xs">Si une clé de connexion est fournie, elle n’est affichée qu’à sa création et doit rester dans la configuration du serveur concerné.</p><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs">{jsonBrut(businessResult)}</pre></details>}
          </section>
          <section aria-labelledby="op-s5" className="space-y-3 rounded-xl border p-4">
            <h2 id="op-s5" className="text-lg font-medium">
              Couverture et fraîcheur des sources
            </h2>
            {data.sources.length ? (
              <ul className="space-y-1 text-sm">
                {data.sources.slice(0, 8).map((s) => (
                  <li key={s.id}>
                    {show(s.source)} · {libelle(s.status, "synchronisation")} ·{" "}
                    {date(s.finishedAt ?? s.startedAt)}
                  </li>
                ))}
              </ul>
            ) : (
              <p>Aucune collecte analytique enregistrée.</p>
            )}
            <form
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
              onSubmit={(e) =>
                submit("SCHEDULE", e, (f) => ({
                  kind: f.get("kind"),
                  intervalHours: Number(f.get("interval")),
                  maxCostUsd: Number(f.get("cost")),
                  enabled: f.get("enabled") === "on",
                }))
              }
            >
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                Collecte
                <select name="kind" className={control}>
                  <option value="AI_VISIBILITY">Visibilité IA</option>
                  <option value="BACKLINKS">Backlinks</option>
                  <option value="AUDIT">Audit</option>
                  <option value="SPEED">Vitesse</option>
                  <option value="POSITIONS">Positions</option>
                  <option value="PAGE_PROBE">Pages importantes</option>
                </select>
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                Intervalle en heures
                <input
                  name="interval"
                  className={control}
                  type="number"
                  min="24"
                  max="2160"
                  defaultValue="168"
                  required
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                Plafond par collecte en USD
                <input
                  name="cost"
                  className={control}
                  type="number"
                  step="0.01"
                  min="0"
                  defaultValue="0"
                  required
                />
              </label>
              <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-10">
                <input name="enabled" type="checkbox" />
                Planification active
              </label>
              <button className={button} disabled={busy}>
                Enregistrer
              </button>
            </form>
            <ul className="text-sm">
              {data.schedules.map((s) => (
                <li key={s.id}>
                  {show(s.kind)} · {s.enabled ? "Active" : "Désactivée"} · {s.kind === "PAGE_PROBE" ? "Calendrier adaptatif par page" : `toutes les ${s.intervalHours} h`} · {humaniserTexte(s.lastError)}
                </li>
              ))}
            </ul>
            <div className="max-h-72 overflow-auto">
              <table className="w-full text-left text-sm">
                <caption className="text-left font-medium">
                  Demandes et résultats
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className="pb-1 pr-3 font-medium">Collecte</th>
                    <th scope="col" className="pb-1 pr-3 font-medium">État</th>
                    <th scope="col" className="pb-1 pr-3 font-medium">Étape</th>
                    <th scope="col" className="pb-1 pr-3 font-medium">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {data.collections.map((j) => (
                    <tr className="border-t" key={j.id}>
                      <td className="py-2">
                        {show(j.kind)}
                        {(() => {
                          const inspection = inspectionOf(j.kind, j.result, data.site.domain);
                          if (inspection && j.result) return <InspectionResult inspection={inspection} raw={j.result} />;
                          return (
                            j.result && (
                              <details>
                                <summary className={summaryClass}>Résultat</summary>
                                <pre className="max-w-72 overflow-auto whitespace-pre-wrap break-words text-xs">
                                  {json(parsed(j.result))}
                                </pre>
                              </details>
                            )
                          );
                        })()}
                      </td>
                      <td className="py-2 pr-3 align-top">
                        {show(j.status)}
                        {j.error && (
                          <p className="text-destructive">{humaniserTexte(j.error)}</p>
                        )}
                      </td>
                      <td className="py-2 pr-3 align-top">{show(j.stage)}</td>
                      <td className="py-2 pr-3 align-top">{date(j.finishedAt ?? j.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="grid gap-4 lg:grid-cols-2">
            <div role="group" aria-labelledby="op-s11" className="min-w-0 space-y-3 rounded-xl border p-4">
              <h2 id="op-s11" className="text-lg font-medium">Preuves et décisions</h2>
              {!data.evidence.length && (
                <p>
                  Aucun dossier constitué. Le worker les prépare à partir des
                  sources disponibles.
                </p>
              )}
              {data.evidence.slice(0, 12).map((e) => (
                <details key={e.id} className="border-b py-2">
                  <summary className={summaryClass}>
                    {show(e.source)} · {e.eligible ? "Exploitable" : "À compléter"} ·{" "}
                    {date(e.observedAt)}
                  </summary>
                  <p className="text-sm">{humaniserTexte(e.hypothesis)}</p>
                  <p className="text-sm">
                    Validité jusqu’au {date(e.expiresAt)} · confiance{" "}
                    {Math.round(e.confidence * 100)} %
                  </p>
                  <pre className="overflow-auto whitespace-pre-wrap break-words text-xs">
                    {json({
                        faits: parsed(e.facts),
                        blocages: parsed(e.blockers),
                        impact: e.expectedImpact,
                        reussite: e.successCriterion,
                      })}
                  </pre>
                </details>
              ))}
            </div>
            <div role="group" aria-labelledby="op-s12" className="min-w-0 space-y-3 rounded-xl border p-4">
              <h2 id="op-s12" className="text-lg font-medium">Effets observés</h2>
              <p className="text-sm text-muted-foreground">
                Comparaisons à J+7, J+28 et J+56. Les tendances observées ne
                démontrent pas une causalité.
              </p>
              <WhatWorked siteId={siteId} headingLevel={3} />
              <details className="border-t pt-2">
                <summary className={summaryClass}>Données brutes</summary>
                {!data.outcomes.length && (
                  <p>Aucune baseline antérieure à une action disponible.</p>
                )}
                {data.outcomes.slice(0, 15).map((o) => (
                  <details className="border-b py-2" key={o.id}>
                    <summary className={summaryClass}>
                      {o.horizonDays === 0
                        ? "Baseline immuable"
                        : `J+${o.horizonDays}`}{" "}
                      · {show(o.state)} · {date(o.measuredAt ?? o.dueAt)}
                    </summary>
                    <pre className="overflow-auto whitespace-pre-wrap break-words text-xs">
                      {json(parsed(o.assessment ?? o.snapshot))}
                    </pre>
                  </details>
                ))}
              </details>
            </div>
          </section>
          <section aria-labelledby="op-s6" className="space-y-3 rounded-xl border p-4">
            <h2 id="op-s6" className="text-lg font-medium">Base métier validée</h2>
            <form
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(e) =>
                submit("FACT", e, (f) => ({
                  kind: f.get("kind"),
                  statement: f.get("statement"),
                  source: f.get("source"),
                  reviewAt: f.get("reviewAt"),
                  validated: f.get("validated") === "on",
                }))
              }
            >
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                Type
                <select name="kind" className={control}>
                  {[
                    "OFFER",
                    "PRICE",
                    "FEATURE",
                    "MARKET",
                    "REFERENCE",
                    "FORBIDDEN",
                  ].map((k) => (
                    <option key={k} value={k}>{show(k)}</option>
                  ))}
                </select>
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                Source HTTPS ou fichier base/
                <input name="source" className={control} required />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm sm:col-span-2">
                Fait ou affirmation interdite
                <textarea name="statement" className={control} required />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                À revoir le
                <input
                  name="reviewAt"
                  type="date"
                  className={control}
                  required
                />
              </label>
              <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-10">
                <input type="checkbox" name="validated" />
                Source vérifiée
              </label>
              <button className={button} disabled={busy}>
                Enregistrer le fait
              </button>
            </form>
            {data.facts.map((f) => (
              <p className="text-sm" key={f.id}>
                {f.statement} · {f.validatedAt ? "Validé" : "À valider"} ·
                révision {date(f.reviewAt)}
              </p>
            ))}
          </section>
          <section aria-labelledby="op-s7" className="space-y-3 rounded-xl border p-4">
            <h2 id="op-s7" className="text-lg font-medium">Objectifs métier</h2>
            <form
              className="grid gap-3 sm:grid-cols-3"
              onSubmit={(e) =>
                submit("GOAL", e, (f) => ({
                  name: f.get("name"),
                  metric: f.get("metric"),
                  targetValue: f.get("target") ? Number(f.get("target")) : null,
                  country: f.get("country") || null,
                  language: f.get("language") || null,
                  device: f.get("device"),
                  pagePath: f.get("path") || null,
                  sourceId: f.get("sourceId") || null,
                }))
              }
            >
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                Nom
                <input name="name" className={control} required />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                Mesure
                <select name="metric" className={control}>
                  <option value="QUALIFIED_LEADS">Leads qualifiés</option>
                  <option value="SALES">Ventes</option>
                  <option value="REGISTRATIONS">Inscriptions</option>
                  <option value="ORGANIC_CONVERSIONS">
                    Conversions organiques
                  </option>
                  <option value="FORM_SUBMISSIONS">Formulaires reçus (non qualifiés)</option>
                </select>
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm">Source de mesure
                <select name="sourceId" className={control}>
                  <option value="">Association automatique si prouvée</option>
                  {data.businessSources.filter((s) => s.enabled).map((s) => <option key={s.id} value={s.id}>{show(s.metric)} · {show(s.kind)} · {s.eventName}</option>)}
                </select>
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                Cible
                <input
                  name="target"
                  type="number"
                  min="0"
                  className={control}
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                Pays ISO (2 ou 3 lettres)
                <input
                  name="country"
                  maxLength={3}
                  className={control}
                  placeholder="ci"
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                Langue
                <input name="language" className={control} placeholder="fr" />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                Appareil
                <select name="device" className={control}>
                  <option value="ALL">Tous</option>
                  <option value="MOBILE">Mobile</option>
                  <option value="DESKTOP">Ordinateur</option>
                  <option value="TABLET">Tablette</option>
                </select>
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                Parcours ou page
                <input
                  name="path"
                  className={control}
                  placeholder="/demander-demo"
                />
              </label>
              <button className={button} disabled={busy}>
                Enregistrer l’objectif
              </button>
            </form>
            {data.goals.map((g) => (
              <p className="text-sm" key={g.id}>
                {g.name} · {show(g.metric)} · cible {g.targetValue ?? "à définir"}
              </p>
            ))}
          </section>
          <section aria-labelledby="op-s8" className="space-y-3 rounded-xl border p-4">
            <h2 id="op-s8" className="text-lg font-medium">
              Décisions éditoriales et publications
            </h2>
            {data.editorialPlans.map((plan) => <details className="rounded border p-3 text-sm" key={plan.id}>
              <summary className={summaryClass}>{plan.keyword} · {show(plan.action)} · valable jusqu’au {date(plan.expiresAt)}</summary>
              <p>Cible : {plan.targetUrl ?? "à déterminer"}</p>
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words text-xs">{json({ pages: parsed(plan.sourceUrls), redirections: parsed(plan.redirects), preuves: parsed(plan.evidence) })}</pre>
            </details>)}
            <form
              className="flex flex-wrap gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void publication({
                  action: "PLAN",
                  keyword: new FormData(event.currentTarget).get("keyword"),
                });
              }}
            >
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                Requête à travailler
                <input name="keyword" className={control} required />
              </label>
              <button className={button} disabled={busy}>
                Comparer les opportunités
              </button>
            </form>
            {editorial !== null && (
              <pre className="overflow-auto whitespace-pre-wrap break-words text-xs">
                {json(editorial)}
              </pre>
            )}
            {!data.documents.length && (
              <p>Aucun brouillon WordPress validé disponible.</p>
            )}
            {data.documents.map((doc) => (
              <div
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-3 border-t py-2"
              >
                <span>
                  {doc.title} · {libelle(doc.wpStatus)}
                </span>
                <button
                  type="button"
                  className={button}
                  disabled={busy || doc.wpStatus === "publish"}
                  aria-label={`Publier après les contrôles : ${doc.title}`}
                  onClick={() => {
                    if (
                      confirmAction(
                        `Publier « ${doc.title} » sur WordPress ? Les contrôles de qualité s’exécutent d’abord ; la page sera visible publiquement si tout est valide. Vous pourrez revenir au brouillon ensuite.`,
                      )
                    )
                      void publication({ action: "PUBLISH", documentId: doc.id });
                  }}
                >
                  Publier après les contrôles
                </button>
              </div>
            ))}
            {data.publications.map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-3 border-t py-2"
              >
                <span>
                  Article {p.postId} · {libelle(p.status, "publication")}{p.error ? ` · ${humaniserTexte(p.error)}` : ""}
                </span>
                <button
                  type="button"
                  className={button}
                  disabled={busy || !["VERIFIED", "RETRY"].includes(p.status)}
                  aria-label={`Revenir au brouillon : article ${p.postId}`}
                  onClick={() => {
                    if (
                      confirmAction(
                        `Remettre l’article ${p.postId} en brouillon ? Il ne sera plus visible publiquement.`,
                      )
                    )
                      void publication({
                        action: "ROLLBACK",
                        publicationId: p.id,
                      });
                  }}
                >
                  Revenir au brouillon
                </button>
              </div>
            ))}
          </section>
          <section aria-labelledby="op-s9" className="space-y-3 rounded-xl border p-4">
            <h2 id="op-s9" className="text-lg font-medium">Déploiements surveillés</h2>
            {!data.deployments.length && (
              <p>Aucun workflow de déploiement observé.</p>
            )}
            {data.deployments.map((d) => (
              <details key={d.id}>
                <summary className={summaryClass}>
                  {d.repo} · {d.commitSha.slice(0, 8)} · {show(d.state)}
                </summary>
                <pre className="overflow-auto whitespace-pre-wrap break-words text-xs">
                  {json(parsed(d.report))}
                </pre>
              </details>
            ))}
          </section>
          <section id="indexation" aria-labelledby="op-s10" className="scroll-mt-4 space-y-3 rounded-xl border p-4">
            <h2 id="op-s10" className="text-lg font-medium">
              Indexation et passages des robots
            </h2>
            <p className="text-sm text-muted-foreground">
              Search Console renseigne la version présente dans l’index Google.
              Les passages Googlebot sont vérifiés par DNS et conservés 30
              jours.
            </p>
            <p className="text-sm">
              {automaticInspectionText({
                searchConsoleLinked: data.site.searchConsoleLinked === true,
                homeInspectedAt: data.indexationCoverage.find((row) => row.path === "/")?.inspectionAt ?? null,
                now: new Date(),
              })}
            </p>
            <form
              className="flex flex-wrap gap-3"
              onSubmit={(event) => void inspectUrl(event)}
            >
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                URL à inspecter
                <input
                  name="url"
                  className={control}
                  type="url"
                  required
                  placeholder={`https://${data.site.domain}/`}
                />
              </label>
              <button className={button} disabled={busy}>
                Demander l’inspection
              </button>
            </form>
            {!data.robots.length && (
              <p>
                Aucun passage vérifié reçu du collecteur de journaux serveur.
              </p>
            )}
            {data.robots.map((row) => (
              <p key={row.id} className="break-words text-sm">
                {row.day} · {row.path} · HTTP {row.status} · {row.count}{" "}
                passages
              </p>
            ))}
            {data.indexationCoverage.map((row) => (
              <details key={row.url} className="border-t py-2">
                <summary className={`${summaryClass} break-words`}>
                  {row.path} · index Google :{" "}
                  {row.indexedVerdict ? libelle(row.indexedVerdict, "indexation") : "non observé"} · audit HTTP{" "}
                  {row.auditStatus ?? "non mesuré"} · {row.botCount} passages
                  vérifiés
                </summary>
                <div className="space-y-2 text-sm">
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
                    <pre className="overflow-auto whitespace-pre-wrap break-words text-xs">
                      {json({ signals: row.signals, limitations: row.limitations })}
                    </pre>
                  </details>
                </div>
              </details>
            ))}
          </section>
        </>
      )}
    </main>
  );
}
