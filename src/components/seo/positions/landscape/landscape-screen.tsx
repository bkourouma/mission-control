import Link from "next/link";
import { excludedLabel } from "@/lib/seo/rank-metrics-average";
import { Panel, PageUrl, ToneText } from "@/components/seo/rank/panel";
import { DeviceBadge, PlacesChange, PositionValue } from "@/components/seo/rank/cells";
import { EstimationNote, ImpressionsMention } from "@/components/seo/rank/estimation-note";
import { TRAFFIC_HELP, trafficHint } from "@/components/seo/rank/estimation";
import { RANKED_AVERAGE_DEFINITION, rankedBasisLabel } from "@/lib/seo/rank-metrics-average";
import { GSC_POSITION_LABEL, GSC_POSITION_SHORT_LABEL } from "@/lib/seo/rank-types";
import { weekLabel } from "@/components/seo/rank/logic";
import { formatCount, formatPercent, formatPosition, formatSignedNumber, pointsUnit } from "@/components/seo/ui/format";
import { KpiCard } from "@/components/seo/ui/kpi-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { KeywordMove, LandscapeView } from "@/lib/seo/rank-metrics-types";
import { cn } from "@/lib/utils";
import { ShareOfVoiceInvite } from "./share-of-voice-invite";
import {
  distributionRows,
  hasGscPosition,
  impactText,
  keywordCheckLabel,
  keywordDevicesLabel,
  landscapeFreshnessSentences,
  kpiAbsolute,
  kpiPositionGain,
  kpiRelative,
  POSITION_COMPARISON_NOTE,
  moveItems,
  moveSentence,
  MOVE_SYMBOL,
  MOVE_TONE,
  movesTotal,
  onlyGains,
  onlyLosses,
  placesUnit,
  previousCurve,
  shareOfVoiceHelp,
  signedWithUnit,
  variationLabel,
  variationNotice,
  volumeText,
} from "./logic";
import { Segments } from "../overview/row-freshness";

const TONE_CLASS = { good: "text-ok", bad: "text-urgent", neutral: "text-muted-foreground" } as const;

/** Écran Paysage : indicateurs, répartition, gains et pertes, variations, meilleurs mots-clés, impacts, pages d'arrivée. */
export function LandscapeScreen({ view }: { view: LandscapeView }) {
  return (
    <div className="space-y-6">
      <Kpis view={view} />
      <Summary view={view} />
      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <Distribution view={view} />
        <Moves view={view} />
      </div>
      <Variations view={view} />
      <BestKeywords view={view} />
      <Impacts view={view} />
      <LandingPages view={view} />
    </div>
  );
}

function Kpis({ view }: { view: LandscapeView }) {
  const v = view.visibility;
  const t = view.estimatedTraffic;
  const p = view.averagePosition;
  const s = view.shareOfVoice;
  const vAbs = kpiAbsolute(v);
  const sAbs = s ? kpiAbsolute(s) : undefined;
  const pGain = kpiPositionGain(p);
  return (
    <section aria-label="Indicateurs clés" className="space-y-2">
      <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Visibilité"
          value={v.value === null ? "—" : formatPercent(v.value / 100)}
          help="Part des clics que votre site capterait sur l'ensemble de vos mots-clés suivis, d'après sa position et le volume de recherche de chacun. Plus elle est haute, plus votre site est visible."
          change={kpiRelative(v)}
          deltaMode="absolute"
          deltaAbsolute={vAbs}
          deltaUnit={pointsUnit(vAbs)}
          sparkline={v.sparkline}
          previousSparkline={previousCurve(v)}
        />
        <KpiCard
          label="Trafic estimé"
          value={t.value === null ? "—" : `${formatCount(t.value, { compact: true })} / mois`}
          help={TRAFFIC_HELP}
          hint={trafficHint(view.demandCoverage)}
          change={kpiRelative(t)}
          sparkline={t.sparkline}
          previousSparkline={previousCurve(t)}
        />
        <KpiCard
          label="Position moyenne"
          value={p.value === null ? "—" : formatPosition(p.value, 1)}
          help={`${RANKED_AVERAGE_DEFINITION} ${POSITION_COMPARISON_NOTE}`}
          change={pGain}
          deltaMode="absolute"
          deltaAbsolute={pGain}
          deltaUnit={` ${placesUnit(pGain ?? null)}`}
          hint={rankedBasisLabel(view.averagePositionBasis)}
          sparkline={p.sparkline}
          previousSparkline={previousCurve(p)}
        />
        {s ? (
          <KpiCard
            label="Part de voix"
            value={s.value === null ? "—" : formatPercent(s.value / 100)}
            help={shareOfVoiceHelp(view.shareOfVoiceCompetitors)}
            hint="Estimation, vous et vos concurrents suivis"
            change={kpiRelative(s)}
            deltaMode="absolute"
            deltaAbsolute={sAbs}
            deltaUnit={pointsUnit(sAbs)}
            sparkline={s.sparkline}
            previousSparkline={previousCurve(s)}
          />
        ) : (
          <ShareOfVoiceInvite siteId={view.siteId} />
        )}
      </div>
      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
        <span>Série affichée :</span>
        <DeviceBadge device={view.device} />
        <span>
          {landscapeFreshnessSentences(view).join(" ")} {view.weeksInPeriod} relevé{view.weeksInPeriod > 1 ? "s" : ""} hebdomadaire{view.weeksInPeriod > 1 ? "s" : ""} dans la période.
        </span>
      </p>
      <EstimationNote curve={view.ctrCurve} coverage={view.demandCoverage} />
    </section>
  );
}

function Summary({ view }: { view: LandscapeView }) {
  if (view.summary.length === 0) return null;
  return (
    <Panel title="En bref" description="Ce qu'il faut retenir de la période, en quelques phrases.">
      <ul className="list-disc space-y-1.5 pl-5 text-sm marker:text-muted-foreground">
        {view.summary.map((sentence, i) => (
          <li key={i}>{sentence}</li>
        ))}
      </ul>
    </Panel>
  );
}

function Distribution({ view }: { view: LandscapeView }) {
  const rows = distributionRows(view.distribution);
  return (
    <Panel title="Répartition des positions" description={`Où se classent les ${formatCount(view.distribution.checked)} mots-clés mesurés dans Google.${view.averagePositionBasis.excluded ? ` ${excludedLabel(view.averagePositionBasis.excluded)}.` : ""}`}>
      <ul className="space-y-2.5">
        {rows.map((r) => (
          <li key={r.id} className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-x-3 text-sm">
            <span className="text-muted-foreground">{r.label}</span>
            <span className="h-3 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className={cn("block h-full rounded-full", r.id === "unranked" ? "bg-muted-foreground/40" : "bg-primary")} style={{ width: `${r.width}%` }} />
            </span>
            <span className="min-w-14 text-right tabular-nums">
              <span className="font-medium">{formatCount(r.count)}</span>
              <span className="ml-1 text-xs text-muted-foreground">
                <span className="sr-only">, </span>
                {r.share}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Moves({ view }: { view: LandscapeView }) {
  const items = moveItems(view.moves);
  const total = movesTotal(view.moves);
  return (
    <Panel title="Gains et pertes depuis le relevé précédent" description="Comment ont bougé vos mots-clés entre les deux derniers relevés.">
      {total === 0 ? (
        <p className="text-sm text-muted-foreground">Aucun mouvement à comparer pour le moment.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-3">
          {items.map((m) => (
            <li key={m.kind} className="rounded-lg bg-muted/40 px-3 py-2">
              <p className={cn("text-xl font-semibold tabular-nums", m.count > 0 ? TONE_CLASS[MOVE_TONE[m.kind]] : "text-muted-foreground")}>
                <span aria-hidden className="mr-1 text-sm">
                  {MOVE_SYMBOL[m.kind]}
                </span>
                {formatCount(m.count)}
              </p>
              <p className="text-xs text-muted-foreground">{m.label}</p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Variations({ view }: { view: LandscapeView }) {
  const notice = variationNotice(view.variations);
  return (
    <Panel title="Variations" description="La dernière semaine comparée à celle d'il y a 7, 30 et 90 jours.">
      <Table mobileCards scrollLabel="Variations">
          <caption className="sr-only">Variations de la visibilité, du trafic estimé et de la position moyenne sur 7, 30 et 90 jours</caption>
          <TableHeader>
            <TableRow>
              <TableHead>
                Il y a
              </TableHead>
              <TableHead>
                Visibilité
              </TableHead>
              <TableHead className="hidden sm:table-cell">
                Trafic estimé
              </TableHead>
              <TableHead
                title={`${RANKED_AVERAGE_DEFINITION} La valeur est l'écart entre les positions moyennes observées aux deux semaines (positif = le site monte).`}
              >
                Position moy.
              </TableHead>
              <TableHead>
                Hausses / baisses
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.variations.map((v) => {
              const known = v.referenceWeek !== null;
              return (
                <TableRow key={v.days}>
                  <TableHead scope="row" className="h-auto py-2 align-top text-sm whitespace-normal text-foreground max-md:block text-left font-medium whitespace-nowrap">
                    {variationLabel(v.days)}
                    {known && <span className="block text-xs font-normal text-muted-foreground">{weekLabel(v.referenceWeek)}</span>}
                  </TableHead>
                  <TableCell label="Visibilité" className="align-top">
                    <ToneText value={v.visibilityPoints}>{signedWithUnit(v.visibilityPoints, 1, pointsUnit(v.visibilityPoints).trim())}</ToneText>
                  </TableCell>
                  <TableCell label="Trafic estimé" className="align-top">
                    <ToneText value={v.trafficChange}>{v.trafficChange === null ? "—" : `${formatSignedNumber(Math.round(v.trafficChange))} visites`}</ToneText>
                  </TableCell>
                  <TableCell label="Position moyenne" className="align-top">
                    <ToneText value={v.averagePositionPlaces}>{signedWithUnit(v.averagePositionPlaces, 1, placesUnit(v.averagePositionPlaces))}</ToneText>
                  </TableCell>
                  <TableCell label="Hausses / baisses" className="align-top tabular-nums">
                    {known ? (
                      <>
                        <span className="text-ok">▲ {v.up}</span> <span className="text-urgent">▼ {v.down}</span>
                        <span className="sr-only"> ({v.up} en hausse, {v.down} en baisse, {v.same} stables)</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      <p className="text-xs text-muted-foreground">Position moy. : écart entre les positions moyennes des deux semaines comparées (positif = votre site monte). Hausses / baisses : nombre de mots-clés qui ont gagné ou perdu des places.</p>
      {notice && <p className="text-xs text-muted-foreground">{notice}</p>}
    </Panel>
  );
}

function BestKeywords({ view }: { view: LandscapeView }) {
  return (
    <Panel title="Meilleurs mots-clés" description="Les mots-clés classés qui rapportent le plus de visites estimées.">
      {view.bestKeywords.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucun mot-clé classé pour le moment.</p>
      ) : (
        <Table stickyFirstColumn density="compact" scrollLabel="Meilleurs mots-clés">
            <caption className="sr-only">Meilleurs mots-clés par trafic estimé</caption>
            <TableHeader>
              <TableRow>
                <TableHead>
                  Mot-clé
                </TableHead>
                <TableHead className="text-right">
                  Position
                </TableHead>
                <TableHead className="hidden text-right md:table-cell" title={GSC_POSITION_LABEL}>
                  {GSC_POSITION_SHORT_LABEL}
                  <span className="sr-only"> : {GSC_POSITION_LABEL}</span>
                </TableHead>
                <TableHead>
                  Variation
                </TableHead>
                <TableHead className="hidden text-right sm:table-cell">
                  Volume
                </TableHead>
                <TableHead className="hidden text-right sm:table-cell">
                  Trafic estimé
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.bestKeywords.map((k) => (
                <TableRow key={k.keywordId}>
                  <TableHead scope="row" className="h-auto py-2 align-top text-sm whitespace-normal text-foreground text-left font-medium break-words">
                    <Link
                      href={`/seo/${encodeURIComponent(view.siteId)}/mots-cles?mot=${encodeURIComponent(k.query)}`}
                      className="hover:underline underline-offset-2"
                      title={k.url ? `Explorer la SERP pour « ${k.query} » (${k.url})` : `Explorer la SERP pour « ${k.query} »`}
                    >
                      {k.query}
                    </Link>
                  </TableHead>
                  <TableCell className="align-top text-right">
                    <PositionValue position={k.position} />
                    <span className="mt-0.5 block text-[11px] leading-tight font-normal text-muted-foreground"><Segments text={keywordCheckLabel(k, view.asOf)} /></span>
                    {keywordDevicesLabel(k, view.device) && (
                      <span className="block text-[11px] leading-tight font-normal text-muted-foreground"><Segments text={keywordDevicesLabel(k, view.device)} /></span>
                    )}
                  </TableCell>
                  <TableCell className="align-top hidden text-right tabular-nums text-muted-foreground md:table-cell">
                    {k.gscPosition == null ? "—" : formatPosition(k.gscPosition)}
                  </TableCell>
                  <TableCell className="align-top">
                    <PlacesChange places={k.places} />
                  </TableCell>
                  <TableCell className="align-top hidden text-right tabular-nums sm:table-cell">{volumeText(k.volume)}</TableCell>
                  <TableCell className="align-top hidden text-right tabular-nums sm:table-cell">
                    {k.estimatedTraffic === null ? "—" : formatCount(k.estimatedTraffic)}
                    <ImpressionsMention impressionDemand={k.impressionDemand} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
      )}
      {hasGscPosition(view.bestKeywords) && <p className="text-xs text-muted-foreground">{GSC_POSITION_LABEL}.</p>}
    </Panel>
  );
}

function MoveList({ moves, empty }: { moves: KeywordMove[]; empty: string }) {
  if (moves.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y divide-border">
      {moves.map((m) => (
        <li key={m.keywordId} className="flex flex-col gap-0.5 py-2 first:pt-0 last:pb-0">
          <div className="flex min-w-0 items-baseline justify-between gap-3">
            <span className="min-w-0 font-medium break-words">{m.query}</span>
            <ToneText value={m.trafficImpact} className="shrink-0 text-sm font-medium">
              {impactText(m.trafficImpact)}
            </ToneText>
          </div>
          <p className="text-xs text-muted-foreground">{moveSentence(m)}</p>
        </li>
      ))}
    </ul>
  );
}

function Impacts({ view }: { view: LandscapeView }) {
  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-2">
      <Panel title="Plus forts gains" description="Les mots-clés qui vous ont rapporté le plus de visites mensuelles depuis le relevé précédent.">
        <MoveList moves={onlyGains(view.topGains)} empty="Aucun gain de trafic estimé depuis le relevé précédent." />
      </Panel>
      <Panel title="Plus fortes pertes" description="Les mots-clés qui vous ont fait perdre le plus de visites mensuelles.">
        <MoveList moves={onlyLosses(view.topLosses)} empty="Aucune perte de trafic estimé depuis le relevé précédent." />
      </Panel>
    </div>
  );
}

function LandingPages({ view }: { view: LandscapeView }) {
  return (
    <Panel title="Pages d'arrivée" description="Les pages de votre site qui se classent, avec leur meilleur mot-clé.">
      {view.landingPages.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucune page de votre site n&apos;est classée pour le moment.</p>
      ) : (
        <Table stickyFirstColumn density="compact" scrollLabel="Pages d'arrivée">
            <caption className="sr-only">Pages d&apos;arrivée classées</caption>
            <TableHeader>
              <TableRow>
                <TableHead>
                  Page
                </TableHead>
                <TableHead className="text-right">
                  Mots-clés
                </TableHead>
                <TableHead className="text-right" title={RANKED_AVERAGE_DEFINITION}>
                  Position moy.
                </TableHead>
                <TableHead className="hidden text-right sm:table-cell">
                  Trafic estimé
                </TableHead>
                <TableHead className="hidden md:table-cell">
                  Meilleur mot-clé
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.landingPages.map((p) => (
                <TableRow key={p.url}>
                  <TableHead scope="row" className="h-auto py-2 align-top text-sm whitespace-normal text-foreground text-left font-medium">
                    <PageUrl url={p.url} />
                    <span className="mt-0.5 block text-xs font-normal text-muted-foreground md:hidden">
                      {p.bestKeyword.query} (position {p.bestKeyword.position})
                    </span>
                  </TableHead>
                  <TableCell className="align-top text-right tabular-nums">{formatCount(p.keywords)}</TableCell>
                  <TableCell className="align-top text-right tabular-nums">{formatPosition(p.averagePosition, 1)}</TableCell>
                  <TableCell className="align-top hidden text-right tabular-nums sm:table-cell">{formatCount(p.estimatedTraffic)}</TableCell>
                  <TableCell className="align-top hidden md:table-cell">
                    <span className="break-words">{p.bestKeyword.query}</span> <span className="text-xs text-muted-foreground">(position {p.bestKeyword.position})</span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
      )}
    </Panel>
  );
}
