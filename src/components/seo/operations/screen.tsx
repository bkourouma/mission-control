"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { OperationsData } from "@/lib/seo/operations/tableau";

type Wire<T> = T extends Date
  ? string
  : T extends Array<infer U>
    ? Wire<U>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T;
type Data = Wire<OperationsData>;
const labels: Record<string, string> = {
  WAITING: "En attente",
  QUEUED: "Demandée",
  RUNNING: "En cours",
  DONE: "Mesure obtenue",
  FAILED: "Échec",
  BENEFIT: "Amélioration observée",
  NO_OBSERVED_EFFECT: "Sans effet observé",
  DEGRADATION: "Dégradation observée",
  INSUFFICIENT_DATA: "Données insuffisantes",
  VERIFIED: "Version vérifiée",
  UNVERIFIED: "Version non attestée",
};
function show(value: string) {
  return labels[value] ?? value;
}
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
const control = "w-full min-w-0 rounded-md border bg-background p-2 text-sm";
const button = "rounded-md border px-3 py-2 text-sm disabled:opacity-50";

export function OperationsScreen({
  sites,
}: {
  sites: { id: string; name: string }[];
}) {
  const [siteId, setSiteId] = useState(sites[0]?.id ?? "");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [editorial, setEditorial] = useState<unknown>(null);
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
  async function send(action: string, value?: unknown) {
    setBusy(true);
    setError("");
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
    } catch (e) {
      setError(e instanceof Error ? e.message : "Opération impossible");
    } finally {
      setBusy(false);
    }
  }
  function submit(
    action: string,
    event: FormEvent<HTMLFormElement>,
    build: (f: FormData) => unknown,
  ) {
    event.preventDefault();
    void send(action, build(new FormData(event.currentTarget)));
  }
  async function publication(value: unknown) {
    setBusy(true);
    setError("");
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
    } catch (e) {
      setError(e instanceof Error ? e.message : "Inspection impossible");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Opérations SEO</h1>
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
          className={button}
          disabled={busy}
          onClick={() => {
            setData(null);
            setRefresh((v) => v + 1);
          }}
        >
          Actualiser
        </button>
        <button
          className={button}
          disabled={busy || !siteId}
          onClick={() => void send("QUALIFY")}
        >
          Vérifier la préparation du site
        </button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {!sites.length && <p>Ajoutez un site pour configurer ses opérations.</p>}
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
              {data.metrics.measurementNote}
            </p>
          </section>
          <section className="space-y-3 rounded-xl border p-4">
            <h2 className="text-lg font-medium">Préparation et capacités</h2>
            <p>
              {data.readiness
                ? `${data.readiness.technology} · vérifié le ${date(data.readiness.checkedAt)}`
                : "Qualification à effectuer"}
            </p>
            {Array.isArray(parsed(data.readiness?.blockers)) &&
              (parsed(data.readiness?.blockers) as string[]).map((b) => (
                <p
                  key={b}
                  className="text-sm text-amber-700 dark:text-amber-400"
                >
                  {b}
                </p>
              ))}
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
                      {
                        {
                          CODE: "Corrections via pull request",
                          WORDPRESS_PUBLISH: "Publication WordPress",
                          DETERMINISTIC_METADATA: "Métadonnées ciblées",
                        }[capability]
                      }
                    </span>
                    <button
                      className={button}
                      disabled={busy}
                      onClick={() =>
                        void send("CAPABILITY", {
                          capability,
                          enabled: !current?.enabled,
                        })
                      }
                    >
                      {current?.enabled ? "Désactiver" : "Activer"}
                    </button>
                  </div>
                );
              },
            )}
          </section>
          <section className="space-y-3 rounded-xl border p-4">
            <h2 className="text-lg font-medium">
              Couverture et fraîcheur des sources
            </h2>
            {data.sources.length ? (
              <ul className="space-y-1 text-sm">
                {data.sources.slice(0, 8).map((s) => (
                  <li key={s.id}>
                    {s.source} · {s.status} ·{" "}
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
              <label className="text-sm">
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
              <label className="text-sm">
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
              <label className="text-sm">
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
              <label className="flex items-center gap-2 text-sm">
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
                  {s.kind} · {s.enabled ? "Active" : "Désactivée"} · toutes les{" "}
                  {s.intervalHours} h · {s.lastError}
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
                    <th>Collecte</th>
                    <th>État</th>
                    <th>Étape</th>
                    <th>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {data.collections.map((j) => (
                    <tr className="border-t" key={j.id}>
                      <td className="py-2">
                        {j.kind}
                        {j.result && (
                          <details>
                            <summary>Résultat</summary>
                            <pre className="max-w-72 overflow-auto whitespace-pre-wrap break-words text-xs">
                              {JSON.stringify(parsed(j.result), null, 2)}
                            </pre>
                          </details>
                        )}
                      </td>
                      <td>
                        {show(j.status)}
                        {j.error && (
                          <p className="text-destructive">{j.error}</p>
                        )}
                      </td>
                      <td>{j.stage}</td>
                      <td>{date(j.finishedAt ?? j.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3 rounded-xl border p-4">
              <h2 className="text-lg font-medium">Preuves et décisions</h2>
              {!data.evidence.length && (
                <p>
                  Aucun dossier constitué. Le worker les prépare à partir des
                  sources disponibles.
                </p>
              )}
              {data.evidence.slice(0, 12).map((e) => (
                <details key={e.id} className="border-b py-2">
                  <summary>
                    {e.source} · {e.eligible ? "Exploitable" : "À compléter"} ·{" "}
                    {date(e.observedAt)}
                  </summary>
                  <p className="text-sm">{e.hypothesis}</p>
                  <p className="text-sm">
                    Validité jusqu’au {date(e.expiresAt)} · confiance{" "}
                    {Math.round(e.confidence * 100)} %
                  </p>
                  <pre className="overflow-auto whitespace-pre-wrap break-words text-xs">
                    {JSON.stringify(
                      {
                        faits: parsed(e.facts),
                        blocages: parsed(e.blockers),
                        impact: e.expectedImpact,
                        reussite: e.successCriterion,
                      },
                      null,
                      2,
                    )}
                  </pre>
                </details>
              ))}
            </div>
            <div className="space-y-3 rounded-xl border p-4">
              <h2 className="text-lg font-medium">Effets observés</h2>
              <p className="text-sm text-muted-foreground">
                Comparaisons à J+7, J+28 et J+56. Les tendances observées ne
                démontrent pas une causalité.
              </p>
              {!data.outcomes.length && (
                <p>Aucune baseline antérieure à une action disponible.</p>
              )}
              {data.outcomes.slice(0, 15).map((o) => (
                <details className="border-b py-2" key={o.id}>
                  <summary>
                    {o.horizonDays === 0
                      ? "Baseline immuable"
                      : `J+${o.horizonDays}`}{" "}
                    · {show(o.state)} · {date(o.measuredAt ?? o.dueAt)}
                  </summary>
                  <pre className="overflow-auto whitespace-pre-wrap break-words text-xs">
                    {JSON.stringify(
                      parsed(o.assessment ?? o.snapshot),
                      null,
                      2,
                    )}
                  </pre>
                </details>
              ))}
            </div>
          </section>
          <section className="space-y-3 rounded-xl border p-4">
            <h2 className="text-lg font-medium">Base métier validée</h2>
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
              <label className="text-sm">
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
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                Source HTTPS ou fichier base/
                <input name="source" className={control} required />
              </label>
              <label className="text-sm sm:col-span-2">
                Fait ou affirmation interdite
                <textarea name="statement" className={control} required />
              </label>
              <label className="text-sm">
                À revoir le
                <input
                  name="reviewAt"
                  type="date"
                  className={control}
                  required
                />
              </label>
              <label className="flex items-center gap-2 text-sm">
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
          <section className="space-y-3 rounded-xl border p-4">
            <h2 className="text-lg font-medium">Objectifs métier</h2>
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
                }))
              }
            >
              <label className="text-sm">
                Nom
                <input name="name" className={control} required />
              </label>
              <label className="text-sm">
                Mesure
                <select name="metric" className={control}>
                  <option value="QUALIFIED_LEADS">Leads qualifiés</option>
                  <option value="SALES">Ventes</option>
                  <option value="REGISTRATIONS">Inscriptions</option>
                  <option value="ORGANIC_CONVERSIONS">
                    Conversions organiques
                  </option>
                </select>
              </label>
              <label className="text-sm">
                Cible
                <input
                  name="target"
                  type="number"
                  min="0"
                  className={control}
                />
              </label>
              <label className="text-sm">
                Pays ISO (2 ou 3 lettres)
                <input
                  name="country"
                  maxLength={3}
                  className={control}
                  placeholder="ci"
                />
              </label>
              <label className="text-sm">
                Langue
                <input name="language" className={control} placeholder="fr" />
              </label>
              <label className="text-sm">
                Appareil
                <select name="device" className={control}>
                  <option value="ALL">Tous</option>
                  <option value="MOBILE">Mobile</option>
                  <option value="DESKTOP">Ordinateur</option>
                  <option value="TABLET">Tablette</option>
                </select>
              </label>
              <label className="text-sm">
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
                {g.name} · {g.metric} · cible {g.targetValue ?? "à définir"}
              </p>
            ))}
          </section>
          <section className="space-y-3 rounded-xl border p-4">
            <h2 className="text-lg font-medium">
              Décisions éditoriales et publications
            </h2>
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
              <label className="text-sm">
                Requête à travailler
                <input name="keyword" className={control} required />
              </label>
              <button className={button} disabled={busy}>
                Comparer les opportunités
              </button>
            </form>
            {editorial !== null && (
              <pre className="overflow-auto whitespace-pre-wrap break-words text-xs">
                {JSON.stringify(editorial, null, 2)}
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
                  {doc.title} · {doc.wpStatus}
                </span>
                <button
                  className={button}
                  disabled={busy || doc.wpStatus === "publish"}
                  onClick={() =>
                    void publication({ action: "PUBLISH", documentId: doc.id })
                  }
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
                  Article {p.postId} · {p.status} · {p.error}
                </span>
                <button
                  className={button}
                  disabled={busy || !["VERIFIED", "RETRY"].includes(p.status)}
                  onClick={() =>
                    void publication({
                      action: "ROLLBACK",
                      publicationId: p.id,
                    })
                  }
                >
                  Revenir au brouillon
                </button>
              </div>
            ))}
          </section>
          <section className="space-y-3 rounded-xl border p-4">
            <h2 className="text-lg font-medium">Déploiements surveillés</h2>
            {!data.deployments.length && (
              <p>Aucun workflow de déploiement observé.</p>
            )}
            {data.deployments.map((d) => (
              <details key={d.id}>
                <summary>
                  {d.repo} · {d.commitSha.slice(0, 8)} · {show(d.state)}
                </summary>
                <pre className="overflow-auto whitespace-pre-wrap break-words text-xs">
                  {JSON.stringify(parsed(d.report), null, 2)}
                </pre>
              </details>
            ))}
          </section>
          <section className="space-y-3 rounded-xl border p-4">
            <h2 className="text-lg font-medium">
              Indexation et passages des robots
            </h2>
            <p className="text-sm text-muted-foreground">
              Search Console renseigne la version présente dans l’index Google.
              Les passages Googlebot sont vérifiés par DNS et conservés 30
              jours.
            </p>
            <form
              className="flex flex-wrap gap-3"
              onSubmit={(event) => void inspectUrl(event)}
            >
              <label className="text-sm">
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
                <summary className="break-words">
                  {row.path} · index Google{" "}
                  {row.indexedVerdict ?? "non observé"} · audit HTTP{" "}
                  {row.auditStatus ?? "non mesuré"} · {row.botCount} passages
                  vérifiés
                </summary>
                <p className="text-sm">
                  Inspection {date(row.inspectionAt)} · exploration indexée{" "}
                  {date(row.indexedCrawlAt)} · robot {date(row.botLastAt)} ·
                  audit {date(row.auditAt)}
                </p>
                <pre className="overflow-auto whitespace-pre-wrap break-words text-xs">
                  {JSON.stringify(
                    { signals: row.signals, limitations: row.limitations },
                    null,
                    2,
                  )}
                </pre>
              </details>
            ))}
          </section>
        </>
      )}
    </main>
  );
}
