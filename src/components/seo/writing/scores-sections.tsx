import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  READABILITY_LEVELS,
  TONE_LEVELS,
  type ContentBrief,
  type ContentScores,
  type SeoCheck,
  type TopicScore,
} from "@/lib/seo/writing/types";
import {
  CHECK_STATUS_TEXT_CLASSES,
  GAUGE_TONE_CLASSES,
  arcLength,
  buildLegend,
  checkStatusLabel,
  checkStatusSymbol,
  checksSummary,
  clampScore,
  coverageLabel,
  formatIndex,
  gaugeLevel,
  readabilityComparison,
  readabilityCursor,
  readabilityLevelIndex,
  readabilityNotice,
  resolveMissingTopics,
  resolveTextStats,
  sentenceCountLabel,
  sortTopicsByScore,
  toneGapText,
  toneNotice,
  toneStepLabel,
  type TextStats,
} from "./scores-logic";
import { topicColorFor } from "./topic-colors";

/* -------------------------------------------------------------------------- */
/* Enveloppe repliable                                                         */
/* -------------------------------------------------------------------------- */

/** Section repliable (élément natif `details`, accessible au clavier et par les lecteurs d'écran). */
export function ScoreSection({
  title,
  summary,
  defaultOpen = true,
  help,
  children,
}: {
  title: string;
  summary?: ReactNode;
  defaultOpen?: boolean;
  /** Courte explication du terme, affichée en tête de section. */
  help?: string;

  children: ReactNode;
}) {
  return (
    <details open={defaultOpen} className="group min-w-0 rounded-lg border border-border bg-card/60">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 text-sm font-medium text-foreground">{title}</span>
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          {summary}
          <span aria-hidden className="transition-transform group-open:rotate-90">
            ›
          </span>
        </span>
      </summary>
      <div className="min-w-0 space-y-3 border-t border-border px-3 py-3">
        {help ? <p className="text-xs leading-relaxed text-muted-foreground">{help}</p> : null}
        {children}
      </div>
    </details>
  );
}

/* -------------------------------------------------------------------------- */
/* 1. Score de contenu                                                         */
/* -------------------------------------------------------------------------- */

const GAUGE_RADIUS = 42;
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * GAUGE_RADIUS;

/** Jauge circulaire 0-100 : valeur au centre, niveau en toutes lettres dessous, couleur du niveau sur l'arc. */
export function ContentGauge({ score }: { score: number }) {
  const value = clampScore(score);
  const level = gaugeLevel(value);
  const tone = GAUGE_TONE_CLASSES[level.tone];
  return (
    <div className="flex flex-col items-center gap-1">
      <svg viewBox="0 0 100 100" className="size-28" role="img" aria-label={`Score de contenu : ${value} sur 100, ${level.label}`}>
        <circle cx="50" cy="50" r={GAUGE_RADIUS} fill="none" strokeWidth="9" className="stroke-muted" />
        <circle
          cx="50"
          cy="50"
          r={GAUGE_RADIUS}
          fill="none"
          strokeWidth="9"
          strokeLinecap="round"
          className={tone.stroke}
          strokeDasharray={`${arcLength(value, GAUGE_CIRCUMFERENCE)} ${GAUGE_CIRCUMFERENCE}`}
          transform="rotate(-90 50 50)"
        />
        <text x="50" y="55" textAnchor="middle" className="fill-foreground text-[26px] font-semibold tabular-nums">
          {value}
        </text>
      </svg>
      <p className={cn("text-sm font-medium", tone.text)}>{level.label}</p>
      <p className="text-xs text-muted-foreground">Score de contenu sur 100</p>
    </div>
  );
}

function TopicScoreRow({ topic, brief }: { topic: TopicScore; brief: Pick<ContentBrief, "topics"> }) {
  const value = clampScore(topic.score);
  const tone = GAUGE_TONE_CLASSES[gaugeLevel(value).tone];
  const color = topicColorFor(brief.topics, topic.topicId);
  return (
    <li className="min-w-0 space-y-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color.swatch }} />
        <span className="min-w-0 flex-1 break-words text-sm text-foreground">{topic.label}</span>
        <span className="shrink-0 text-sm font-medium tabular-nums text-foreground">{value}/100</span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-label={`Note du sujet ${topic.label}`}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div className={cn("h-full rounded-full", tone.bar)} style={{ width: `${value}%` }} />
      </div>
      <p className={cn("text-xs", topic.covered ? "text-ok" : "text-muted-foreground")}>
        <span aria-hidden>{topic.covered ? "✓ " : "○ "}</span>
        {coverageLabel(topic.covered)}
      </p>
      {topic.termsFound.length > 0 || topic.termsMissing.length > 0 ? (
        <details className="min-w-0 text-xs">
          <summary className="cursor-pointer rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
            Termes ({topic.termsFound.length} trouvé{topic.termsFound.length > 1 ? "s" : ""}, {topic.termsMissing.length} manquant
            {topic.termsMissing.length > 1 ? "s" : ""})
          </summary>
          <div className="mt-1.5 space-y-1.5">
            {topic.termsFound.length > 0 ? (
              <p className="break-words">
                <span className="font-medium text-ok">Trouvés : </span>
                {topic.termsFound.join(", ")}
              </p>
            ) : null}
            {topic.termsMissing.length > 0 ? (
              <p className="break-words">
                <span className="font-medium text-amber-500">Manquants : </span>
                {topic.termsMissing.join(", ")}
              </p>
            ) : null}
          </div>
        </details>
      ) : null}
    </li>
  );
}

export function ContentScoreSection({ scores, brief }: { scores: ContentScores; brief: Pick<ContentBrief, "topics"> }) {
  const level = gaugeLevel(scores.content.score);
  const topics = sortTopicsByScore(scores.content.perTopic);
  return (
    <ScoreSection help="Mesure à quel point le texte couvre les sujets du brief (les idées que les pages bien classées abordent). Plus c'est haut, plus le texte est complet." title="Score de contenu" summary={`${clampScore(scores.content.score)} · ${level.label}`}>
      <ContentGauge score={scores.content.score} />
      {topics.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Sujets, du moins bien couvert au mieux couvert</h3>
          <ul className="space-y-3">
            {topics.map((t) => (
              <TopicScoreRow key={t.topicId} topic={t} brief={brief} />
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Aucun sujet dans le brief : ajoutez-en pour obtenir une note par sujet.</p>
      )}
    </ScoreSection>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. SEO                                                                      */
/* -------------------------------------------------------------------------- */

function SeoCheckRow({ check }: { check: SeoCheck }) {
  return (
    <li className="flex min-w-0 gap-2">
      <span
        aria-hidden
        className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-current text-xs font-semibold", CHECK_STATUS_TEXT_CLASSES[check.status])}
      >
        {checkStatusSymbol(check.status)}
      </span>
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm text-foreground">
          {check.label} <span className={cn("text-xs font-medium", CHECK_STATUS_TEXT_CLASSES[check.status])}>{checkStatusLabel(check.status)}</span>
        </p>
        {check.detail ? <p className="break-words text-xs text-muted-foreground">{check.detail}</p> : null}
      </div>
    </li>
  );
}

export function SeoSection({ scores }: { scores: ContentScores }) {
  const value = clampScore(scores.seo.score);
  const level = gaugeLevel(value);
  return (
    <ScoreSection help="Contrôles de référencement naturel : mot-clé dans le titre, longueur, structure des titres, liens. Chaque contrôle indique ce qu'il faut corriger." title="SEO" summary={`${value}/100`}>
      <p className="text-sm">
        <span className={cn("text-lg font-semibold tabular-nums", GAUGE_TONE_CLASSES[level.tone].text)}>{value}</span>
        <span className="text-muted-foreground"> sur 100 · {level.label} · {checksSummary(scores.seo.checks)}</span>
      </p>
      {scores.seo.checks.length > 0 ? (
        <ul className="space-y-2.5" aria-label="Contrôles SEO">
          {scores.seo.checks.map((c) => (
            <SeoCheckRow key={c.id} check={c} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Aucun contrôle disponible.</p>
      )}
    </ScoreSection>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Lisibilité                                                               */
/* -------------------------------------------------------------------------- */

export function ReadabilitySection({ scores, stats }: { scores: ContentScores; stats?: TextStats | null }) {
  const notice = readabilityNotice(resolveTextStats(scores, stats));
  if (notice) {
    return (
      <ScoreSection help="Indique si les phrases sont faciles à lire pour votre public. Des phrases courtes et simples améliorent la lisibilité." title="Lisibilité" summary="—">
        <p className="text-sm text-muted-foreground">{notice}</p>
      </ScoreSection>
    );
  }
  const r = scores.readability;
  const current = readabilityLevelIndex(r.level);
  const comparison = readabilityComparison(r.index, r.topAverage);
  return (
    <ScoreSection help="Indique si les phrases sont faciles à lire pour votre public. Des phrases courtes et simples améliorent la lisibilité." title="Lisibilité" summary={r.label}>
      <p className="text-sm">
        <span className="text-lg font-semibold tabular-nums text-foreground">{formatIndex(r.index)}</span>
        <span className="text-muted-foreground"> · {r.label}</span>
      </p>
      <dl className="grid min-w-0 grid-cols-2 gap-2 text-xs">
        <div className="min-w-0 rounded-md bg-muted/40 p-2">
          <dt className="text-muted-foreground">Moyenne du top 10</dt>
          <dd className="font-medium tabular-nums text-foreground">{r.topAverage === null ? "—" : formatIndex(r.topAverage)}</dd>
        </div>
        <div className="min-w-0 rounded-md bg-muted/40 p-2">
          <dt className="text-muted-foreground">Indice visé</dt>
          <dd className="font-medium tabular-nums text-foreground">{r.targetIndex === null ? "—" : formatIndex(r.targetIndex)}</dd>
        </div>
      </dl>
      {comparison ? (
        <p className="text-xs text-muted-foreground">{comparison}</p>
      ) : (
        <p className="text-xs text-muted-foreground">Aucune comparaison possible : le brief ne contient aucune page de référence.</p>
      )}
      <div>
        <p className="mb-1 text-xs text-muted-foreground">Échelle, du plus facile au plus difficile</p>
        <ol className="grid grid-cols-6 gap-0.5" aria-label="Niveaux de lisibilité">
          {READABILITY_LEVELS.map((l, i) => {
            const active = i === current;
            return (
              <li
                key={l.id}
                aria-current={active ? "true" : undefined}
                className={cn(
                  "flex min-w-0 flex-col items-center gap-0.5 rounded-sm border px-0.5 py-1 text-center text-[10px] leading-tight",
                  active ? "border-primary bg-primary/15 font-semibold text-foreground" : "border-border text-muted-foreground",
                )}
              >
                <span aria-hidden>{active ? "▲" : "·"}</span>
                <span className="break-words">{l.label}</span>
                {active ? <span className="sr-only"> (niveau actuel)</span> : null}
              </li>
            );
          })}
        </ol>
        <div className="relative mt-1.5 h-1.5 rounded-full bg-muted" aria-hidden>
          <span className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary" style={{ left: `${readabilityCursor(r.index)}%` }} />
          {r.topAverage !== null ? (
            <span className="absolute top-0 h-full w-0.5 bg-info" style={{ left: `${readabilityCursor(r.topAverage)}%` }} />
          ) : null}
        </div>
      </div>
    </ScoreSection>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Ton                                                                      */
/* -------------------------------------------------------------------------- */

export function ToneSection({ scores, stats, onFocusText }: { scores: ContentScores; stats?: TextStats | null; onFocusText?: (text: string) => void }) {
  const notice = toneNotice(resolveTextStats(scores, stats));
  if (notice) {
    return (
      <ScoreSection help="Le registre du texte (familier, neutre, soutenu) comparé au ton visé dans le brief." title="Ton" summary="—">
        <p className="text-sm text-muted-foreground">{notice}</p>
      </ScoreSection>
    );
  }
  const t = scores.tone;
  const conforming = t.level === t.targetLevel;
  return (
    <ScoreSection help="Le registre du texte (familier, neutre, soutenu) comparé au ton visé dans le brief." title="Ton" summary={toneStepLabel(t.level)}>
      <p className="text-sm text-foreground">
        {t.label || toneStepLabel(t.level)}
        <span className="text-muted-foreground"> · visé : {toneStepLabel(t.targetLevel)}</span>
      </p>
      <ol className="grid grid-cols-5 gap-0.5" aria-label="Niveaux de ton">
        {TONE_LEVELS.map((l) => {
          const isCurrent = l.id === t.level;
          const isTarget = l.id === t.targetLevel;
          return (
            <li
              key={l.id}
              aria-current={isCurrent ? "true" : undefined}
              className={cn(
                "flex min-w-0 flex-col items-center gap-0.5 rounded-sm border px-0.5 py-1 text-center text-[10px] leading-tight",
                isCurrent ? "border-primary bg-primary/15 font-semibold text-foreground" : "border-border text-muted-foreground",
              )}
            >
              <span aria-hidden>{l.id}</span>
              <span className="break-words">{l.label}</span>
              {isCurrent ? <span className="text-primary">Actuel</span> : null}
              {isTarget ? <span className="text-info">Visé</span> : null}
            </li>
          );
        })}
      </ol>
      <p className={cn("text-xs font-medium", conforming ? "text-ok" : "text-amber-500")}>
        <span aria-hidden>{conforming ? "✓ " : "! "}</span>
        {toneGapText(t.level, t.targetLevel)}
      </p>
      {t.farSentences.length > 0 ? (
        <div className="space-y-1.5">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Phrases les plus éloignées du ton visé</h3>
          <ul className="space-y-1.5">
            {t.farSentences.map((s, i) => (
              <li key={`${i}-${s.text.slice(0, 24)}`} className="min-w-0">
                <button
                  type="button"
                  title={s.text}
                  onClick={onFocusText ? () => onFocusText(s.text) : undefined}
                  className="block min-h-10 w-full min-w-0 rounded-md border border-border bg-muted/30 px-2 py-1.5 text-left text-xs outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className="line-clamp-3 break-words text-foreground">{s.text}</span>
                  <span className="mt-0.5 block text-muted-foreground">
                    {toneStepLabel(s.level)} · écart de {s.distance} niveau{s.distance > 1 ? "x" : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Aucune phrase ne s&apos;écarte nettement du ton visé.</p>
      )}
    </ScoreSection>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Sujets surlignés                                                         */
/* -------------------------------------------------------------------------- */

export function HighlightSection({
  scores,
  brief,
  showTopics,
  onShowTopicsChange,
}: {
  scores: ContentScores | null;
  brief: Pick<ContentBrief, "topics">;
  showTopics: boolean;
  onShowTopicsChange: (show: boolean) => void;
}) {
  const legend = scores ? buildLegend(brief, scores.topics.sentences) : [];
  return (
    <ScoreSection help="Colore dans le texte les phrases qui traitent chaque sujet du brief, pour voir d'un coup d'œil ce qui est couvert." title="Sujets surlignés">
      <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          role="switch"
          checked={showTopics}
          onChange={(e) => onShowTopicsChange(e.target.checked)}
          className="size-4 shrink-0 accent-primary"
        />
        Surligner les sujets dans le texte
      </label>
      {legend.length > 0 ? (
        <ul className="space-y-1.5" aria-label="Légende des sujets">
          {legend.map((e) => (
            <li key={e.topicId ?? "autres"} className="flex min-w-0 items-center gap-2 text-sm">
              <span
                aria-hidden
                className="size-3 shrink-0 rounded-sm border border-border"
                style={{ backgroundColor: topicColorFor(brief.topics, e.topicId).swatch }}
              />
              <span className="min-w-0 flex-1 break-words text-foreground">{e.label}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{sentenceCountLabel(e.count)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">Aucune phrase rattachée à un sujet pour le moment.</p>
      )}
    </ScoreSection>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. Sujets manquants                                                         */
/* -------------------------------------------------------------------------- */

export function MissingTopicsSection({ scores, brief }: { scores: ContentScores; brief: Pick<ContentBrief, "topics"> }) {
  const missing = resolveMissingTopics(brief, scores.topics.missingTopicIds);
  return (
    <ScoreSection help="Sujets du brief que votre texte n'aborde pas encore. Ajoutez-les pour compléter l'article." title="Sujets manquants" summary={missing.length > 0 ? String(missing.length) : undefined}>
      {missing.length === 0 && brief.topics.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucun sujet dans le brief : il n&apos;y a donc aucun sujet à vérifier.</p>
      ) : missing.length === 0 ? (
        <p className="text-sm text-ok">
          <span aria-hidden>✓ </span>Aucun sujet manquant
        </p>
      ) : (
        <ul className="space-y-2">
          {missing.map((m) => (
            <li key={m.id} className="min-w-0 text-sm">
              <p className="break-words font-medium text-foreground">{m.label}</p>
              {m.terms.length > 0 ? <p className="break-words text-xs text-muted-foreground">Termes suggérés : {m.terms.join(", ")}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </ScoreSection>
  );
}
