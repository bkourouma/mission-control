"use client";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { StatCard } from "@/components/ui/stat-card";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { WhatWorked } from "./what-worked";
import { humaniserTexte, libelle } from "./labels";
import { InspectionResult, inspectionOf } from "./indexation";
import { useShowMore } from "./show-more";
import { date, json, Panel, parsed, rawClass, show, StatusBadge, summaryClass, type Data } from "./parts";

export function MetricsSection({ data }: { data: Data }) {
  const metrics: [string, ReactNode][] = [
    ["Corrections vérifiées", data.metrics.verified],
    ["Corrections autonomes vérifiées", data.metrics.autonomousVerified],
    ["Réouvertures en attente", data.metrics.reopenedByUser],
    ["Mesures obtenues", data.metrics.measurementsObtained],
    ["Collectes sans nouvelle mesure (cache)", data.metrics.cachedCollections],
    ["Échecs", data.metrics.failed],
    ["Retours arrière", data.metrics.rolledBack],
    [
      "Coût par correction vérifiée",
      // Valeur non numérique : taille de texte normale, pour ne pas couper le mot.
      data.metrics.costPerVerifiedActionUsd === null ? <span className="text-base font-medium">Non disponible</span> : `${data.metrics.costPerVerifiedActionUsd.toFixed(2)} USD`,
    ],
  ];
  return (
    <Panel titleId="op-bilan" title="Bilan" description={humaniserTexte(data.metrics.measurementNote)} bare>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {metrics.map(([title, value]) => (
          <StatCard key={title} label={title} value={value} />
        ))}
      </div>
    </Panel>
  );
}

export function EffectsSection({ data, siteId }: { data: Data; siteId: string }) {
  const outcomes = useShowMore(data.outcomes.slice(0, 15), "mesure", "mesures");
  return (
    <Panel titleId="op-s12" title="Effets observés" description="Comparaisons à J+7, J+28 et J+56. Les tendances observées ne démontrent pas une causalité." bare>
      <WhatWorked siteId={siteId} headingLevel={3} />
      <details className="text-sm">
        <summary className={summaryClass}>Données brutes</summary>
        {!data.outcomes.length && <p>Aucune mesure de référence antérieure à une action.</p>}
        {outcomes.visible.map((o) => (
          <details className="border-b border-border" key={o.id}>
            <summary className={summaryClass}>
              {o.horizonDays === 0 ? "Référence avant action" : `J+${o.horizonDays}`} · {show(o.state)} · {date(o.measuredAt ?? o.dueAt)}
            </summary>
            <pre className={rawClass}>{json(parsed(o.assessment ?? o.snapshot))}</pre>
          </details>
        ))}
        {outcomes.toggle}
      </details>
    </Panel>
  );
}

export function CollectionsSection({ data }: { data: Data }) {
  const requests = useShowMore(data.collections, "demande", "demandes");
  return (
    <Panel id="collectes" titleId="op-s5" title="Couverture et fraîcheur des sources" description="Les dernières lectures de données et les demandes en cours ou terminées.">
      {data.sources.length ? (
        <ul className="space-y-1 text-sm">
          {data.sources.slice(0, 8).map((s) => (
            <li key={s.id}>
              {show(s.source)} · {libelle(s.status, "synchronisation")} · {date(s.finishedAt ?? s.startedAt)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Aucune collecte analytique enregistrée.</p>
      )}
      {data.schedules.length > 0 && (
        <ul className="space-y-1 text-sm">
          {data.schedules.map((s) => (
            <li key={s.id} className="break-words">
              {show(s.kind)} · {s.enabled ? "Active" : "Désactivée"} · {s.kind === "PAGE_PROBE" ? "Calendrier adaptatif par page" : `toutes les ${s.intervalHours} h`}
              {s.lastError && <span className="text-destructive"> · Erreur : {humaniserTexte(s.lastError)}</span>}
            </li>
          ))}
        </ul>
      )}
      {data.collections.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucune demande pour le moment.</p>
      ) : (
        <Table mobileCards stickyFirstColumn scrollLabel="Demandes et résultats">
          <TableCaption>Demandes et résultats</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Collecte</TableHead>
              <TableHead>État</TableHead>
              <TableHead>Étape</TableHead>
              <TableHead>Date</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {requests.visible.map((j) => {
              const inspection = inspectionOf(j.kind, j.result, data.site.domain);
              return (
                <TableRow key={j.id}>
                  <TableCell label="Collecte" className="align-top">
                    <div className="min-w-0">
                      {show(j.kind)}
                      {inspection && j.result ? (
                        <InspectionResult inspection={inspection} raw={j.result} />
                      ) : (
                        j.result && (
                          <details>
                            <summary className={summaryClass}>Résultat</summary>
                            <pre className={`${rawClass} md:max-w-72`}>{json(parsed(j.result))}</pre>
                          </details>
                        )
                      )}
                    </div>
                  </TableCell>
                  <TableCell label="État" className="align-top">
                    <StatusBadge status={j.status} />
                    {j.error && <p className="basis-full text-destructive">{humaniserTexte(j.error)}</p>}
                  </TableCell>
                  <TableCell label="Étape" className="align-top">{show(j.stage)}</TableCell>
                  <TableCell label="Date" className="align-top">{date(j.finishedAt ?? j.createdAt)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {requests.toggle}
    </Panel>
  );
}

export function PageWatchSection({ data }: { data: Data }) {
  return (
    <Panel
      titleId="op-s2"
      title="Surveillance des pages"
      description="Les pages stables sont espacées ; les changements et erreurs passent en priorité."
    >
      <p className="text-sm">
        {data.pageWatch.total} pages suivies · {data.pageWatch.claimedToday}/{data.pageWatch.dailyLimit} contrôles réservés aujourd’hui.
      </p>
      {data.pageWatch.pages.length > 0 && (
        <div className="max-h-80 divide-y divide-border overflow-auto" tabIndex={0} role="region" aria-label="Pages surveillées">
          {data.pageWatch.pages.map((p) => (
            <div className="break-words py-2 text-sm" key={p.id}>
              <p>{p.url}</p>
              <p className="text-muted-foreground">
                Dernier contrôle : {date(p.lastCheckedAt)} · prochain : {date(p.nextCheckAt)} · {p.stableChecks} contrôles stables · {p.consecutiveErrors} erreurs consécutives
              </p>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

export function DeploymentsSection({ data }: { data: Data }) {
  const deployments = useShowMore(data.deployments, "déploiement", "déploiements");
  return (
    <Panel id="deploiements" titleId="op-s9" title="Déploiements surveillés" description="Les mises en ligne du code du site repérées après une modification.">
      {!data.deployments.length && <p className="text-sm text-muted-foreground">Aucun déploiement observé pour le moment.</p>}
      <div className="divide-y divide-border">
        {deployments.visible.map((d) => (
          <details key={d.id} className="text-sm">
            <summary className={`${summaryClass} break-words`}>
              {d.repo} · {d.commitSha.slice(0, 8)} · <StatusBadge status={d.state} />
            </summary>
            <pre className={rawClass}>{json(parsed(d.report))}</pre>
          </details>
        ))}
      </div>
      {deployments.toggle}
    </Panel>
  );
}

export function EvidenceSection({ data }: { data: Data }) {
  const evidence = useShowMore(data.evidence.slice(0, 12), "dossier", "dossiers");
  return (
    <Panel titleId="op-s11" title="Preuves et décisions" description="Les dossiers préparés automatiquement à partir des données du site.">
      {!data.evidence.length && (
        <p className="text-sm text-muted-foreground">Aucun dossier constitué. Ils sont préparés automatiquement à partir des sources disponibles.</p>
      )}
      <div className="divide-y divide-border">
        {evidence.visible.map((e) => (
          <details key={e.id} className="text-sm">
            <summary className={summaryClass}>
              {show(e.source)} · <Badge variant={e.eligible ? "success" : "warning"}>{e.eligible ? "Exploitable" : "À compléter"}</Badge> · {date(e.observedAt)}
            </summary>
            <p>{humaniserTexte(e.hypothesis)}</p>
            <p>
              Validité jusqu’au {date(e.expiresAt)} · confiance {Math.round(e.confidence * 100)} %
            </p>
            <pre className={rawClass}>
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
      {evidence.toggle}
    </Panel>
  );
}
