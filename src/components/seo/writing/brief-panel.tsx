"use client";

import { useId, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, ChevronRight, Loader2, Plus, Search, Trash2, TriangleAlert, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import { safeHttpUrl } from "@/lib/seo/safe-url";
import type { BriefQuoteView } from "@/lib/seo/writing/brief-quote";
import { questionDetailsFor } from "@/lib/seo/writing/brief-questions";
import { fragileMessage, pageStatusLabel, readingSummary } from "@/lib/seo/writing/brief-reading";
import { TONE_LEVELS, WORDS_PER_OUTLINE_ITEM, type BriefPageState, type BriefReading, type ContentBrief, type BriefTopic } from "@/lib/seo/writing/types";
import {
  BRIEF_TEXT_LIMITS,
  MAX_TERM_OCCURRENCES,
  WORD_COUNT_FIELD_LABELS,
  addOutlineItem,
  addQuestion,
  addTerm,
  addTopicTerm,
  briefQuoteConfirmLabel,
  briefQuoteLines,
  briefSummary,
  confirmBriefQuote,
  failedBuildReading,
  isBriefEmpty,
  moveOutlineItem,
  moveQuestion,
  questionOriginLabel,
  readabilityTargetLabel,
  removeOutlineItem,
  removeQuestion,
  removeTerm,
  removeTopicTerm,
  renameOutlineItem,
  renameTopic,
  requestBriefQuote,
  setOutlineLevel,
  setTone,
  setWordCount,
  sortTermsByWeight,
  updateTerm,
  type BriefBuild,
  type BriefEdit,
  type BriefQuoteState,
  type WordCountField,
} from "./brief-logic";
import type { WritingApi } from "./api-types";
import { isAbortError } from "./service-error";
import { ServiceNotice } from "./service-notice";
import { topicColorFor } from "./topic-colors";

export interface BriefPanelProps {
  brief: ContentBrief;
  onChange: (brief: ContentBrief) => void;
  /**
   * Lance la construction, après confirmation du devis (`maxCostUsd` : total confirmé). La promesse rejetée par un 409
   * `cost_changed` réaffiche le devis à jour ; les autres erreurs passent par `buildError`.
   */
  onBuild: BriefBuild;
  building: boolean;
  buildError?: unknown;
  validated: boolean;
  onValidate: () => void;
  siteId: string;
  /** Lecture du devis (`quoteBrief`) ; en démonstration (`demo`), aucun appel. */
  api: Pick<WritingApi, "demo" | "quoteBrief">;
  /** Document du brief. */
  documentId: string;
  /** État initial du devis (affichage, tests). */
  initialQuoteState?: BriefQuoteState;
  className?: string;
}

const nf = new Intl.NumberFormat("fr-FR");

/** Niveaux d'importance proposés à l'ajout d'un terme (poids de 0 à 1). */
const WEIGHT_CHOICES: readonly { label: string; weight: number }[] = [
  { label: "Faible", weight: 0.25 },
  { label: "Moyenne", weight: 0.5 },
  { label: "Forte", weight: 0.75 },
  { label: "Essentielle", weight: 1 },
];

function formatReadDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" }).format(date);
}

type Apply = (key: string, edit: BriefEdit) => boolean;
type Errors = Record<string, string | undefined>;

interface SectionProps {
  brief: ContentBrief;
  apply: Apply;
  errors: Errors;
  clearError: (key: string) => void;
}

/* -------------------------------------------------------------------------- */
/* Éléments communs                                                            */
/* -------------------------------------------------------------------------- */

function SectionShell({ title, summary, defaultOpen, children }: { title: string; summary?: string; defaultOpen?: boolean; children: ReactNode }) {
  return (
    <details open={defaultOpen} className="group min-w-0 rounded-lg border border-border bg-card">
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
        <span className="min-w-0 flex-1">{title}</span>
        {summary && <span className="shrink-0 text-xs font-normal text-muted-foreground">{summary}</span>}
      </summary>
      <div className="min-w-0 space-y-3 border-t border-border p-3">{children}</div>
    </details>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="flex items-start gap-1 text-xs text-destructive">
      <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">{message}</span>
    </p>
  );
}

function EmptyLine({ children }: { children: ReactNode }) {
  return <p className="rounded-md border border-dashed border-border p-2.5 text-xs text-muted-foreground">{children}</p>;
}

/** Texte modifiable sur place : validé à la sortie du champ ou avec Entrée ; le message d'erreur reste sous le champ. */
function EditableText({
  value,
  label,
  maxLength,
  onCommit,
  error,
  className,
}: {
  value: string;
  label: string;
  maxLength: number;
  onCommit: (text: string) => boolean;
  error?: string;
  className?: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const errorId = `${id}-err`;
  const commit = () => {
    if (draft === null) return;
    if (draft === value || onCommit(draft)) setDraft(null);
  };
  return (
    <div className={cn("min-w-0", className)}>
      <Input
        aria-label={label}
        value={draft ?? value}
        maxLength={maxLength}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            setDraft(null);
          }
        }}
        className="pointer-coarse:h-10"
      />
      <FieldError id={errorId} message={error} />
    </div>
  );
}

/** Ligne d'ajout : champ + bouton. `onAdd` renvoie un message d'erreur, ou nul si l'ajout a réussi (le champ est alors vidé). */
function AddField({
  label,
  placeholder,
  buttonLabel,
  maxLength,
  onAdd,
  error,
  children,
}: {
  label: string;
  placeholder: string;
  buttonLabel: string;
  maxLength: number;
  onAdd: (value: string) => boolean;
  error?: string;
  children?: ReactNode;
}) {
  const id = useId();
  const [value, setValue] = useState("");
  const errorId = `${id}-err`;
  const submit = () => {
    if (onAdd(value)) setValue("");
  };
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 basis-40">
          <label htmlFor={id} className="sr-only">
            {label}
          </label>
          <Input
            id={id}
            value={value}
            placeholder={placeholder}
            maxLength={maxLength}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              }
            }}
            className="pointer-coarse:h-10"
          />
        </div>
        {children}
        <Button type="button" variant="outline" onClick={submit} aria-label={buttonLabel}>
          <Plus aria-hidden />
          Ajouter
        </Button>
      </div>
      <FieldError id={errorId} message={error} />
    </div>
  );
}

function MoveButtons({ index, count, onMove, noun }: { index: number; count: number; onMove: (direction: -1 | 1) => void; noun: string }) {
  return (
    <>
      <Button type="button" variant="ghost" size="icon-sm" disabled={index === 0} onClick={() => onMove(-1)} aria-label={`Monter ${noun}`}>
        <ArrowUp aria-hidden />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" disabled={index === count - 1} onClick={() => onMove(1)} aria-label={`Descendre ${noun}`}>
        <ArrowDown aria-hidden />
      </Button>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Longueur                                                                    */
/* -------------------------------------------------------------------------- */

const WORD_FIELDS: readonly WordCountField[] = ["min", "target", "max"];
const WORD_FIELD_SHORT: Record<WordCountField, string> = { min: "Minimum", target: "Cible", max: "Maximum" };

function LengthSection({ brief, apply, errors, clearError }: SectionProps) {
  const baseId = useId();
  const [drafts, setDrafts] = useState<Partial<Record<WordCountField, string>>>({});
  const change = (field: WordCountField, text: string) => {
    setDrafts((d) => ({ ...d, [field]: text }));
    const trimmed = text.trim();
    if (!trimmed) {
      apply(`wc-${field}`, { ok: false, error: `Saisissez un nombre entier de mots pour la ${WORD_COUNT_FIELD_LABELS[field].toLowerCase()}.` });
      return;
    }
    if (apply(`wc-${field}`, setWordCount(brief, field, Number(trimmed)))) {
      setDrafts((d) => ({ ...d, [field]: undefined }));
    }
  };
  return (
    <SectionShell title="Longueur" summary={`${nf.format(brief.wordCount.target)} mots`}>
      <div className="grid min-w-0 grid-cols-3 gap-2">
        {WORD_FIELDS.map((field) => {
          const id = `${baseId}-${field}`;
          const error = errors[`wc-${field}`];
          return (
            <div key={field} className="min-w-0">
              <label htmlFor={id} className="mb-1 block text-xs text-muted-foreground">
                {WORD_FIELD_SHORT[field]}
              </label>
              <Input
                id={id}
                type="number"
                inputMode="numeric"
                value={drafts[field] ?? String(brief.wordCount[field])}
                aria-label={WORD_COUNT_FIELD_LABELS[field]}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}-err` : undefined}
                onChange={(e) => change(field, e.target.value)}
                onBlur={() => {
                  setDrafts((d) => ({ ...d, [field]: undefined }));
                  clearError(`wc-${field}`);
                }}
                className="pointer-coarse:h-10"
              />
            </div>
          );
        })}
      </div>
      {WORD_FIELDS.map((field) => (
        <FieldError key={field} id={`${baseId}-${field}-err`} message={errors[`wc-${field}`]} />
      ))}
      <p className="text-xs text-muted-foreground">Nombre de mots de l&apos;article, du plus court au plus long. La cible doit rester entre les deux.</p>
      {brief.reading?.prudentWordCount && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-500" aria-hidden />
          <span>
            Fourchette prudente : trop peu de pages du top 10 traitent le mot-clé pour en mesurer la longueur.
            {brief.reading.wordCountFromOutline ? ` La cible suit le plan proposé (environ ${WORDS_PER_OUTLINE_ITEM} mots par intertitre).` : ""}
          </span>
        </p>
      )}
    </SectionShell>
  );
}

/* -------------------------------------------------------------------------- */
/* Termes                                                                      */
/* -------------------------------------------------------------------------- */

function TermsSection({ brief, apply, errors, clearError }: SectionProps) {
  const [weight, setWeight] = useState(0.5);
  const [occurrences, setOccurrences] = useState("1");
  const sorted = sortTermsByWeight(brief.terms);
  const weightId = useId();
  const occId = useId();
  return (
    <SectionShell title="Termes à employer" summary={String(brief.terms.length)} defaultOpen>
      {sorted.length === 0 ? (
        <EmptyLine>Aucun terme pour l&apos;instant. Construisez le brief ou ajoutez vos propres termes ci-dessous.</EmptyLine>
      ) : (
        <ul className="space-y-2" aria-label="Termes triés du plus important au moins important">
          {sorted.map((t) => {
            const index = brief.terms.indexOf(t);
            const percent = Math.round(t.weight * 100);
            const key = `term-${index}`;
            const occError = errors[key];
            const occId2 = `occ-${index}`;
            return (
              <li key={t.term} className="min-w-0 space-y-1 rounded-md border border-border/60 p-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 break-words text-sm font-medium">{t.term}</span>
                  <Button type="button" variant="ghost" size="icon-sm" onClick={() => apply(key, removeTerm(brief, index))} aria-label={`Retirer le terme « ${t.term} »`}>
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <div className="flex min-w-24 flex-1 items-center gap-2">
                    <div
                      role="img"
                      aria-label={`Importance : ${percent} %`}
                      className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
                    >
                      <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
                    </div>
                    <span className="w-9 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{percent} %</span>
                  </div>
                  <label htmlFor={occId2} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    Occurrences
                    <Input
                      id={occId2}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={MAX_TERM_OCCURRENCES}
                      value={t.occurrences}
                      aria-invalid={occError ? true : undefined}
                      aria-describedby={occError ? `${occId2}-err` : undefined}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (e.target.value.trim() === "") return;
                        apply(key, updateTerm(brief, index, { occurrences: n }));
                      }}
                      onBlur={() => clearError(key)}
                      className="h-7 w-16 px-1.5 text-sm pointer-coarse:h-10"
                    />
                  </label>
                </div>
                <FieldError id={`${occId2}-err`} message={occError} />
              </li>
            );
          })}
        </ul>
      )}
      <AddField
        label="Nouveau terme"
        placeholder="Ajouter un terme"
        buttonLabel="Ajouter ce terme"
        maxLength={BRIEF_TEXT_LIMITS.term}
        error={errors["term-add"]}
        onAdd={(value) => {
          const n = Number(occurrences);
          return apply("term-add", addTerm(brief, value, weight, occurrences.trim() === "" ? Number.NaN : n));
        }}
      >
        <div className="flex min-w-0 flex-wrap items-end gap-2">
          <div className="min-w-0">
            <label htmlFor={weightId} className="mb-0.5 block text-xs text-muted-foreground">
              Importance
            </label>
            <NativeSelect id={weightId} value={String(weight)} onChange={(e) => setWeight(Number(e.target.value))}>
              {WEIGHT_CHOICES.map((c) => (
                <option key={c.weight} value={String(c.weight)}>
                  {c.label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="min-w-0">
            <label htmlFor={occId} className="mb-0.5 block text-xs text-muted-foreground">
              Occurrences
            </label>
            <Input id={occId} type="number" inputMode="numeric" min={0} value={occurrences} onChange={(e) => setOccurrences(e.target.value)} className="w-16 pointer-coarse:h-10" />
          </div>
        </div>
      </AddField>
    </SectionShell>
  );
}

/* -------------------------------------------------------------------------- */
/* Questions                                                                   */
/* -------------------------------------------------------------------------- */

function QuestionsSection({ brief, apply, errors }: SectionProps) {
  const details = questionDetailsFor(brief.questions, brief.questionDetails);
  return (
    <SectionShell title="Questions à traiter" summary={String(brief.questions.length)}>
      {brief.questions.length === 0 ? (
        <EmptyLine>Aucune question. Ajoutez celles que vos lecteurs se posent.</EmptyLine>
      ) : (
        <ol className="space-y-1.5">
          {brief.questions.map((q, i) => (
            <li key={`${q}-${i}`} className="flex min-w-0 items-center gap-1 rounded-md border border-border/60 py-1 pl-2 pr-1">
              <span className="min-w-0 flex-1 break-words text-sm">{q}</span>
              <Badge variant={details[i]!.origin === "google" ? "secondary" : "outline"} className="shrink-0 font-normal">
                {questionOriginLabel(details[i]!)}
              </Badge>
              <MoveButtons index={i} count={brief.questions.length} noun={`la question ${i + 1}`} onMove={(d) => apply("question-row", moveQuestion(brief, i, d))} />
              <Button type="button" variant="ghost" size="icon-sm" onClick={() => apply("question-row", removeQuestion(brief, i))} aria-label={`Retirer la question ${i + 1}`}>
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ol>
      )}
      <FieldError id="question-row-err" message={errors["question-row"]} />
      <AddField
        label="Nouvelle question"
        placeholder="Ajouter une question"
        buttonLabel="Ajouter cette question"
        maxLength={BRIEF_TEXT_LIMITS.question}
        error={errors["question-add"]}
        onAdd={(value) => apply("question-add", addQuestion(brief, value))}
      />
    </SectionShell>
  );
}

/* -------------------------------------------------------------------------- */
/* Plan                                                                        */
/* -------------------------------------------------------------------------- */

function OutlineSection({ brief, apply, errors }: SectionProps) {
  const [level, setLevel] = useState<2 | 3>(2);
  const levelId = useId();
  return (
    <SectionShell title="Plan de l'article" summary={String(brief.outline.length)} defaultOpen>
      {brief.outline.length === 0 ? (
        <EmptyLine>Le plan est vide. Construisez le brief ou ajoutez vos intertitres ci-dessous.</EmptyLine>
      ) : (
        <ol className="space-y-1.5" aria-label="Plan de l'article">
          {brief.outline.map((item, i) => {
            const key = `outline-${i}`;
            const other = item.level === 2 ? 3 : 2;
            return (
              <li key={i} className={cn("min-w-0 rounded-md border border-border/60 p-1.5", item.level === 3 && "ml-5")}>
                <div className="flex min-w-0 items-start gap-1.5">
                  <span className="mt-1.5 shrink-0 rounded bg-muted px-1.5 py-0.5 text-[0.7rem] font-semibold tabular-nums text-muted-foreground pointer-coarse:mt-2.5">H{item.level}</span>
                  <EditableText
                    value={item.title}
                    label={`Intertitre ${i + 1}`}
                    maxLength={BRIEF_TEXT_LIMITS.outlineTitle}
                    error={errors[key]}
                    onCommit={(text) => apply(key, renameOutlineItem(brief, i, text))}
                    className="flex-1"
                  />
                </div>
                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
                  <MoveButtons index={i} count={brief.outline.length} noun={`l'intertitre ${i + 1}`} onMove={(d) => apply(key, moveOutlineItem(brief, i, d))} />
                  <Button type="button" variant="outline" size="xs" onClick={() => apply(key, setOutlineLevel(brief, i, other))}>
                    Passer en H{other}
                  </Button>
                  <Button type="button" variant="ghost" size="icon-sm" onClick={() => apply(key, removeOutlineItem(brief, i))} aria-label={`Retirer l'intertitre ${i + 1}`}>
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <AddField
        label="Nouvel intertitre"
        placeholder="Ajouter un intertitre"
        buttonLabel="Ajouter cet intertitre"
        maxLength={BRIEF_TEXT_LIMITS.outlineTitle}
        error={errors["outline-add"]}
        onAdd={(value) => apply("outline-add", addOutlineItem(brief, level, value))}
      >
        <div className="min-w-0">
          <label htmlFor={levelId} className="sr-only">
            Niveau du nouvel intertitre
          </label>
          <NativeSelect id={levelId} value={String(level)} onChange={(e) => setLevel(e.target.value === "3" ? 3 : 2)}>
            <option value="2">H2</option>
            <option value="3">H3</option>
          </NativeSelect>
        </div>
      </AddField>
    </SectionShell>
  );
}

/* -------------------------------------------------------------------------- */
/* Sujets du top 10                                                            */
/* -------------------------------------------------------------------------- */

function TopicCard({ brief, topic, apply, errors }: { brief: ContentBrief; topic: BriefTopic } & Pick<SectionProps, "apply" | "errors">) {
  const color = topicColorFor(brief.topics, topic.id);
  const labelKey = `topic-${topic.id}-label`;
  const addKey = `topic-${topic.id}-add`;
  const rowKey = `topic-${topic.id}-row`;
  return (
    <li className="min-w-0 space-y-2 rounded-md border border-border/60 p-2">
      <div className="flex min-w-0 items-start gap-2">
        <span
          className="mt-2.5 size-3 shrink-0 rounded-full border border-border pointer-coarse:mt-3.5"
          style={{ backgroundColor: color.swatch }}
          title={color.label}
          aria-hidden
        />
        <EditableText
          value={topic.label}
          label={`Nom du sujet (couleur ${color.label.toLowerCase()})`}
          maxLength={BRIEF_TEXT_LIMITS.topicLabel}
          error={errors[labelKey]}
          onCommit={(text) => apply(labelKey, renameTopic(brief, topic.id, text))}
          className="flex-1"
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {color.label} · {topic.pageCount > 1 ? `${nf.format(topic.pageCount)} pages` : `${nf.format(topic.pageCount)} page`} du top 10
      </p>
      {topic.terms.length > 0 && (
        <ul className="flex min-w-0 flex-wrap gap-1.5" aria-label={`Termes du sujet ${topic.label}`}>
          {topic.terms.map((term, i) => (
            <li key={`${term}-${i}`} className="inline-flex max-w-full items-center gap-0.5 rounded-full bg-muted py-0.5 pl-2.5 pr-0.5 text-xs">
              <span className="min-w-0 break-words">{term}</span>
              <button
                type="button"
                onClick={() => apply(rowKey, removeTopicTerm(brief, topic.id, i))}
                aria-label={`Retirer « ${term} » du sujet`}
                className="inline-flex size-5 shrink-0 items-center justify-center rounded-full outline-none hover:bg-background focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:size-8"
              >
                <X className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <FieldError id={`${rowKey}-err`} message={errors[rowKey]} />
      <AddField
        label={`Nouveau terme du sujet ${topic.label}`}
        placeholder="Ajouter un terme au sujet"
        buttonLabel="Ajouter ce terme au sujet"
        maxLength={BRIEF_TEXT_LIMITS.term}
        error={errors[addKey]}
        onAdd={(value) => apply(addKey, addTopicTerm(brief, topic.id, value))}
      />
    </li>
  );
}

function TopicsSection({ brief, apply, errors }: SectionProps) {
  return (
    <SectionShell title="Sujets du top 10" summary={String(brief.topics.length)}>
      {brief.topics.length === 0 ? (
        <EmptyLine>Les sujets apparaissent quand le brief est construit à partir des 10 premiers résultats.</EmptyLine>
      ) : (
        <ul className="space-y-2">
          {brief.topics.map((topic) => (
            <TopicCard key={topic.id} brief={brief} topic={topic} apply={apply} errors={errors} />
          ))}
        </ul>
      )}
    </SectionShell>
  );
}

/* -------------------------------------------------------------------------- */
/* Ton                                                                         */
/* -------------------------------------------------------------------------- */

function ToneSection({ brief, apply, errors }: SectionProps) {
  const name = useId();
  const current = TONE_LEVELS.find((t) => t.id === brief.tone) ?? TONE_LEVELS[2];
  return (
    <SectionShell title="Ton visé" summary={current.label}>
      <fieldset className="min-w-0 space-y-2">
        <legend className="sr-only">Ton visé pour l&apos;article, de très familier à très soutenu</legend>
        <div className="grid min-w-0 grid-cols-1 gap-1.5 min-[22rem]:grid-cols-2">
          {TONE_LEVELS.map((tone) => {
            const id = `${name}-${tone.id}`;
            const checked = tone.id === brief.tone;
            return (
              <div key={tone.id} className="min-w-0">
                <input
                  id={id}
                  type="radio"
                  name={name}
                  value={tone.id}
                  checked={checked}
                  onChange={() => apply("tone", setTone(brief, tone.id))}
                  className="peer sr-only"
                />
                <label
                  htmlFor={id}
                  className="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 text-sm hover:bg-muted peer-checked:border-primary peer-checked:bg-primary/10 peer-checked:font-medium peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50 pointer-coarse:min-h-10"
                >
                  <span className="tabular-nums text-xs text-muted-foreground">{tone.id}</span>
                  <span className="min-w-0 flex-1 break-words">{tone.label}</span>
                  {checked && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                </label>
              </div>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">{current.description}</p>
        <FieldError id="tone-err" message={errors.tone} />
      </fieldset>
    </SectionShell>
  );
}

/* -------------------------------------------------------------------------- */
/* Pages lues                                                                  */
/* -------------------------------------------------------------------------- */

function SourcesSection({ brief }: { brief: ContentBrief }) {
  const others = (brief.reading?.pages ?? []).filter((p) => p.status !== "read");
  const considered = (brief.reading?.pages ?? []).filter((p) => p.status !== "skipped").length;
  // Ancien brief (sans bilan) : le nombre de pages lues seul.
  const summary = brief.reading ? `${nf.format(brief.sources.length)} sur ${nf.format(considered)}` : String(brief.sources.length);
  return (
    <SectionShell title="Pages lues" summary={summary} defaultOpen={Boolean(brief.reading?.fragile)}>
      {brief.reading && <p className="text-xs text-muted-foreground">{readingSummary(brief.reading)}.</p>}
      {brief.sources.length === 0 ? (
        <EmptyLine>Aucune page lue. Les pages du top 10 apparaissent ici après la construction du brief.</EmptyLine>
      ) : (
        <ul className="space-y-2">
          {brief.sources.map((source, i) => {
            const href = safeHttpUrl(source.url);
            const title = source.title.trim() || source.url;
            return (
              <li key={`${source.url}-${i}`} className="min-w-0 rounded-md border border-border/60 p-2 text-sm">
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer" className="break-words font-medium underline underline-offset-2 hover:text-foreground">
                    {title}
                    <span className="sr-only"> (s&apos;ouvre dans un nouvel onglet)</span>
                  </a>
                ) : (
                  <span className="break-words font-medium">{title}</span>
                )}
                <p className="mt-0.5 break-all text-xs text-muted-foreground">{href ?? "Adresse indisponible"}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {nf.format(source.wordCount)} {source.wordCount > 1 ? "mots" : "mot"} · lue le {formatReadDate(source.readAt)}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {others.length > 0 && (
        <div className="min-w-0 space-y-1.5">
          <h4 className="text-xs font-medium text-muted-foreground">Adresses non retenues</h4>
          <PageStateList pages={others} label="Adresses du top 10 non retenues" />
        </div>
      )}
    </SectionShell>
  );
}

/** Adresses du top 10 avec leur état (lue, écartée, en échec) et la raison éventuelle. */
function PageStateList({ pages, label }: { pages: BriefPageState[]; label: string }) {
  return (
    <ul className="space-y-1.5" aria-label={label}>
      {pages.map((page, i) => {
        const href = safeHttpUrl(page.url);
        return (
          <li key={`${page.url}-${i}`} className="min-w-0 rounded-md border border-dashed border-border p-2 text-xs">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {page.position !== null && <span className="tabular-nums text-muted-foreground">#{page.position}</span>}
              <Badge variant="outline" className="shrink-0 font-normal">
                {pageStatusLabel(page)}
              </Badge>
              <span className="min-w-0 break-all text-muted-foreground">{href ?? page.url}</span>
            </div>
            {page.reason && <p className="mt-1 break-words text-muted-foreground">{page.reason}</p>}
          </li>
        );
      })}
    </ul>
  );
}

/** Bilan de lecture d'une construction qui a échoué à l'étape IA : les pages ont été lues, le brief affiché n'a pas changé. */
function FailedBuildReading({ reading }: { reading: BriefReading }) {
  return (
    <div className="min-w-0 space-y-1.5 rounded-md border border-border p-2" role="group" aria-label="Pages lues lors de la tentative">
      <h4 className="text-xs font-medium">Pages lues lors de cette tentative</h4>
      <p className="text-xs text-muted-foreground">{readingSummary(reading)}.</p>
      <PageStateList pages={reading.pages} label="Adresses du top 10 lues lors de la tentative" />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Devis                                                                       */
/* -------------------------------------------------------------------------- */

function QuoteBox({ quote, notice, onConfirm, onCancel }: { quote: BriefQuoteView; notice?: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="min-w-0 rounded-md border border-border bg-muted/30 p-3" role="group" aria-label="Devis du brief">
      <h3 className="text-sm font-semibold">Devis du brief</h3>
      {notice && (
        <p role="alert" className="mt-2 flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
          <span className="min-w-0 break-words">{notice}</span>
        </p>
      )}
      <dl className="mt-2 grid min-w-0 grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {briefQuoteLines(quote).map((line) => (
          <div key={line.label} className="contents">
            <dt className="text-muted-foreground">{line.label}</dt>
            <dd className="min-w-0 break-words tabular-nums">{line.value}</dd>
          </div>
        ))}
      </dl>
      {quote.block && (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{quote.block.message}</span>
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" onClick={onConfirm} disabled={quote.block !== null} className="pointer-coarse:h-10">
          {briefQuoteConfirmLabel(quote)}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} className="pointer-coarse:h-10">
          Annuler
        </Button>
      </div>
    </div>
  );
}

/** Démonstration : la confirmation est demandée, sans devis ni appel. */
function DemoQuoteBox({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="min-w-0 rounded-md border border-border bg-muted/30 p-3" role="group" aria-label="Devis du brief">
      <h3 className="text-sm font-semibold">Devis du brief</h3>
      <p className="mt-2 text-sm text-muted-foreground">Démonstration : aucun appel payant.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" onClick={onConfirm} className="pointer-coarse:h-10">
          Confirmer et lancer
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} className="pointer-coarse:h-10">
          Annuler
        </Button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Panneau                                                                     */
/* -------------------------------------------------------------------------- */

/** Panneau du brief de contenu : devis, construction, validation et modification de chaque partie. */
export function BriefPanel({
  brief,
  onChange,
  onBuild,
  building,
  buildError,
  validated,
  onValidate,
  siteId,
  api,
  documentId,
  initialQuoteState,
  className,
}: BriefPanelProps) {
  const [errors, setErrors] = useState<Errors>({});
  const [quoteState, setQuoteState] = useState<BriefQuoteState>(initialQuoteState ?? { kind: "idle" });
  const loadQuote = () => api.quoteBrief(documentId);
  const empty = isBriefEmpty(brief);
  const warning = fragileMessage(brief.reading);
  const failedReading = buildError !== undefined && buildError !== null && !isAbortError(buildError) ? failedBuildReading(buildError) : null;

  const clearError = (key: string) => setErrors((e) => (e[key] === undefined ? e : { ...e, [key]: undefined }));
  const apply: Apply = (key, edit) => {
    if (edit.ok) {
      setErrors((e) => (e[key] === undefined ? e : { ...e, [key]: undefined }));
      onChange(edit.brief);
      return true;
    }
    setErrors((e) => ({ ...e, [key]: edit.error }));
    return false;
  };
  const section: SectionProps = { brief, apply, errors, clearError };
  const askQuote = () => void requestBriefQuote({ demo: api.demo, loadQuote, onBuild, setState: setQuoteState });
  const confirm = () => void confirmBriefQuote({ state: quoteState, onBuild, setState: setQuoteState, loadQuote });
  const cancelQuote = () => setQuoteState({ kind: "idle" });
  const quoteOpen = quoteState.kind === "ready" || quoteState.kind === "loading" || quoteState.kind === "demo";

  return (
    <section aria-label="Brief de contenu" className={cn("min-w-0 max-w-full space-y-3", className)}>
      <div className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button type="button" onClick={askQuote} disabled={building || quoteOpen} aria-busy={building || quoteState.kind === "loading" || undefined}>
            {building || quoteState.kind === "loading" ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />}
            Construire le brief
          </Button>
          {validated ? (
            <p role="status" className="inline-flex items-center gap-1.5 rounded-lg border border-ok/40 bg-ok/10 px-2.5 py-1 text-sm font-medium text-ok">
              <Check className="size-4" aria-hidden />
              Brief validé
            </p>
          ) : (
            <Button type="button" variant="secondary" onClick={onValidate} disabled={empty || building}>
              <Check aria-hidden />
              Valider le brief
            </Button>
          )}
        </div>
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-500" aria-hidden />
          <span>Cette action lit les 10 premiers résultats de Google et utilise l&apos;IA : un coût s&apos;applique. Le devis s&apos;affiche avant tout lancement.</span>
        </p>
        <div role="status" aria-live="polite" className="min-h-4 text-xs text-muted-foreground">
          {building ? "Lecture du top 10 en cours…" : quoteState.kind === "loading" ? "Calcul du devis…" : null}
        </div>
        {quoteState.kind === "ready" && !building && <QuoteBox quote={quoteState.quote} notice={quoteState.notice} onConfirm={confirm} onCancel={cancelQuote} />}
        {quoteState.kind === "demo" && !building && <DemoQuoteBox onConfirm={confirm} onCancel={cancelQuote} />}
        {quoteState.kind === "error" && !isAbortError(quoteState.error) && <ServiceNotice error={quoteState.error} service="ai" siteId={siteId} />}
        {buildError !== undefined && buildError !== null && !isAbortError(buildError) && <ServiceNotice error={buildError} service="ai" siteId={siteId} />}
        {failedReading && !building && <FailedBuildReading reading={failedReading} />}
        {warning && (
          <p role="note" className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
            <span className="min-w-0 break-words">{warning}</span>
          </p>
        )}
        {!empty && (
          <p className="text-xs text-muted-foreground">
            {briefSummary(brief)} · Lisibilité visée : {readabilityTargetLabel(brief)}
          </p>
        )}
      </div>

      {empty && (
        <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
          Le brief est vide. « Construire le brief » lit les pages les mieux placées sur Google pour proposer les termes à employer, les questions à traiter et un
          plan. Vous pouvez aussi remplir les sections ci-dessous à la main.
        </p>
      )}

      <div className="space-y-2">
        <LengthSection {...section} />
        <TermsSection {...section} />
        <QuestionsSection {...section} />
        <OutlineSection {...section} />
        <TopicsSection {...section} />
        <ToneSection {...section} />
        <SourcesSection brief={brief} />
      </div>
    </section>
  );
}
