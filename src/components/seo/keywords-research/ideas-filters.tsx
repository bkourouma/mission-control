"use client";

import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { ChevronDown, ChevronUp, SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import {
  DIFFICULTY_LEVELS,
  KEYWORD_INTENT_LABELS,
  MAX_FILTER_WORDS,
  SERP_FEATURE_LABELS,
  SERP_FEATURE_MODE_LABELS,
  SERP_FEATURE_MODES,
  type KeywordFilter,
  type SerpFeatureMode,
} from "@/lib/seo/keywords-research/types";
import { INDICATOR_HELP } from "./explorer-logic";
import {
  EMPTY_FILTER,
  EMPTY_FORM,
  INTENT_ORDER,
  SERP_FEATURE_ORDER,
  addWords,
  countActiveFilters,
  filterSignature,
  filterToForm,
  formToFilter,
  removeWord,
  toggleInList,
  type IdeasFilterErrors,
  type IdeasFilterField,
  type IdeasFilterForm,
  type NumericField,
} from "./ideas-filters-logic";

type WordField = "include" | "exclude";
type Drafts = Record<WordField, string>;

const EMPTY_DRAFTS: Drafts = { include: "", exclude: "" };

/** Champ numérique en texte (virgule décimale et espaces des milliers acceptés). */
function NumberField({
  uid,
  field,
  label,
  hint,
  form,
  errors,
  onChange,
}: {
  uid: string;
  field: NumericField;
  label: string;
  hint: string;
  form: IdeasFilterForm;
  errors: IdeasFilterErrors;
  onChange: (field: NumericField, value: string) => void;
}) {
  const id = `${uid}-${field}`;
  const error = errors[field];
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-xs text-muted-foreground">
        {label}
      </label>
      <Input
        id={id}
        name={field}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder={hint}
        value={form[field]}
        onChange={(e) => onChange(field, e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Intervalle min / max d'un critère numérique. */
function RangeGroup({
  uid,
  legend,
  minField,
  maxField,
  hintMin,
  hintMax,
  note,
  help,
  form,
  errors,
  onChange,
}: {
  help?: string;
  uid: string;
  legend: string;
  minField: NumericField;
  maxField: NumericField;
  hintMin: string;
  hintMax: string;
  note?: string;
  form: IdeasFilterForm;
  errors: IdeasFilterErrors;
  onChange: (field: NumericField, value: string) => void;
}) {
  return (
    <fieldset className="relative min-w-0">
      <legend className="mb-1.5 text-sm font-medium">
        {legend}
        {help && <InfoTip label={legend} text={help} className="ml-1 align-middle" />}
      </legend>
      <div className="grid grid-cols-2 gap-2">
        <NumberField uid={uid} field={minField} label="Minimum" hint={hintMin} form={form} errors={errors} onChange={onChange} />
        <NumberField uid={uid} field={maxField} label="Maximum" hint={hintMax} form={form} errors={errors} onChange={onChange} />
      </div>
      {note ? <p className="mt-1 text-xs text-muted-foreground">{note}</p> : null}
    </fieldset>
  );
}

/** Saisie par puces : Entrée ou virgule ajoute le mot, la croix le retire. */
function WordsField({
  uid,
  field,
  label,
  hint,
  words,
  draft,
  error,
  onDraftChange,
  onCommit,
  onRemove,
}: {
  uid: string;
  field: WordField;
  label: string;
  hint: string;
  words: string[];
  draft: string;
  error?: string;
  onDraftChange: (field: WordField, text: string) => void;
  onCommit: (field: WordField, text: string) => void;
  onRemove: (field: WordField, word: string) => void;
}) {
  const id = `${uid}-${field}`;
  const full = words.length >= MAX_FILTER_WORDS;
  const describedBy = [`${id}-help`, error ? `${id}-error` : null].filter(Boolean).join(" ");

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      // Entrée ne doit pas valider tout le formulaire : elle ajoute seulement le mot.
      e.preventDefault();
      onCommit(field, draft);
    } else if (e.key === "Backspace" && draft === "" && words.length > 0) {
      onRemove(field, words[words.length - 1]);
    }
  };

  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        name={field}
        type="text"
        autoComplete="off"
        value={draft}
        disabled={full}
        placeholder={full ? "Limite atteinte" : hint}
        onChange={(e) => onDraftChange(field, e.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          if (draft.trim()) onCommit(field, draft);
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
      />
      <p id={`${id}-help`} className="mt-1 text-xs text-muted-foreground">
        Entrée ou virgule pour ajouter · {words.length} sur {MAX_FILTER_WORDS}
      </p>
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {words.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={`${label} : mots saisis`}>
          {words.map((word) => (
            <li key={word} className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-muted/40 py-0.5 pr-0.5 pl-2 text-xs">
              <span className="min-w-0 truncate">{word}</span>
              <button
                type="button"
                onClick={() => onRemove(field, word)}
                aria-label={`Retirer le mot « ${word} »`}
                className="inline-flex size-5 items-center justify-center rounded text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:-my-2 pointer-coarse:size-11"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export interface IdeasFiltersViewProps {
  /** Formulaire en cours de saisie (pas encore appliqué). */
  form: IdeasFilterForm;
  drafts: Drafts;
  errors: IdeasFilterErrors;
  /** Nombre de filtres actuellement appliqués. */
  activeCount: number;
  open: boolean;
  onToggleOpen: () => void;
  onField: (field: NumericField, value: string) => void;
  onIntent: (intent: (typeof INTENT_ORDER)[number]) => void;
  onFeature: (feature: (typeof SERP_FEATURE_ORDER)[number]) => void;
  onMode: (mode: SerpFeatureMode) => void;
  onDraftChange: (field: WordField, text: string) => void;
  onCommitWord: (field: WordField, text: string) => void;
  onRemoveWord: (field: WordField, word: string) => void;
  onSubmit: () => void;
  onReset: () => void;
  className?: string;
}

/** Présentation du panneau, sans état : l'état vit dans `IdeasFilters` (et se teste ici en rendu statique). */
export function IdeasFiltersView(props: IdeasFiltersViewProps) {
  const { form, drafts, errors, activeCount, open, className } = props;
  const uid = useId();
  const panelId = `${uid}-panel`;
  const hasErrors = Object.keys(errors).length > 0;

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    props.onSubmit();
  };

  return (
    <section aria-label="Filtres des idées" className={cn("rounded-xl border border-border bg-card", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 p-3 lg:hidden">
        <Button type="button" variant="outline" onClick={props.onToggleOpen} aria-expanded={open} aria-controls={panelId}>
          <SlidersHorizontal aria-hidden />
          Filtres ({activeCount})
          {open ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
        </Button>
        <p className="text-xs text-muted-foreground">Affinez par volume, difficulté, intention, coût ou mots.</p>
      </div>

      <form
        id={panelId}
        onSubmit={handleSubmit}
        noValidate
        className={cn("space-y-4 border-t border-border p-3 lg:block lg:border-t-0 lg:p-4", open ? "block" : "hidden")}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            Filtres{" "}
            <span role="status" className="font-normal text-muted-foreground">
              {activeCount === 0 ? "· aucun actif" : activeCount === 1 ? "· 1 actif" : `· ${activeCount} actifs`}
            </span>
          </h3>
          <Button type="button" variant="ghost" size="sm" onClick={props.onReset} disabled={activeCount === 0 && !hasErrors}>
            Réinitialiser
          </Button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <RangeGroup
            uid={uid}
            legend="Volume mensuel"
            help={INDICATOR_HELP.volume}
            minField="volumeMin"
            maxField="volumeMax"
            hintMin="Ex. 100"
            hintMax="Ex. 10 000"
            form={form}
            errors={errors}
            onChange={props.onField}
          />
          <RangeGroup
            uid={uid}
            legend="Difficulté (0 à 100)"
            help={INDICATOR_HELP.difficulty}
            minField="difficultyMin"
            maxField="difficultyMax"
            hintMin="0"
            hintMax="100"
            note={DIFFICULTY_LEVELS.map((l) => `${l.min}-${l.max} ${l.label.toLowerCase()}`).join(" · ")}
            form={form}
            errors={errors}
            onChange={props.onField}
          />
          <RangeGroup
            uid={uid}
            legend="Coût par clic (en $)"
            help={INDICATOR_HELP.cpc}
            minField="cpcMin"
            maxField="cpcMax"
            hintMin="Ex. 0,50"
            hintMax="Ex. 5"
            form={form}
            errors={errors}
            onChange={props.onField}
          />
          <RangeGroup
            uid={uid}
            legend="Nombre de mots"
            minField="wordsMin"
            maxField="wordsMax"
            hintMin="1"
            hintMax="Ex. 5"
            form={form}
            errors={errors}
            onChange={props.onField}
          />
        </div>

        <fieldset className="relative min-w-0">
          <legend className="mb-1.5 text-sm font-medium">
            Intention de recherche
            <InfoTip label="Intention de recherche" text={INDICATOR_HELP.intent} className="ml-1 align-middle" />
          </legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {INTENT_ORDER.map((intent) => {
              const id = `${uid}-intent-${intent}`;
              return (
                <label key={intent} htmlFor={id} className="inline-flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-10">
                  <input
                    id={id}
                    type="checkbox"
                    checked={form.intents.includes(intent)}
                    onChange={() => props.onIntent(intent)}
                    className="size-4 accent-primary"
                  />
                  {KEYWORD_INTENT_LABELS[intent]}
                </label>
              );
            })}
          </div>
          {errors.intents ? (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {errors.intents}
            </p>
          ) : null}
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <WordsField
            uid={uid}
            field="include"
            label="Mots à inclure"
            hint="Ex. prix"
            words={form.include}
            draft={drafts.include}
            error={errors.include}
            onDraftChange={props.onDraftChange}
            onCommit={props.onCommitWord}
            onRemove={props.onRemoveWord}
          />
          <WordsField
            uid={uid}
            field="exclude"
            label="Mots à exclure"
            hint="Ex. gratuit"
            words={form.exclude}
            draft={drafts.exclude}
            error={errors.exclude}
            onDraftChange={props.onDraftChange}
            onCommit={props.onCommitWord}
            onRemove={props.onRemoveWord}
          />
        </div>

        <fieldset className="min-w-0">
          <legend className="mb-1.5 text-sm font-medium">Éléments de la page de résultats</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {SERP_FEATURE_ORDER.map((feature) => {
              const id = `${uid}-feature-${feature}`;
              return (
                <label key={feature} htmlFor={id} className="inline-flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-10">
                  <input
                    id={id}
                    type="checkbox"
                    checked={form.serpFeatures.includes(feature)}
                    onChange={() => props.onFeature(feature)}
                    className="size-4 accent-primary"
                  />
                  {SERP_FEATURE_LABELS[feature]}
                </label>
              );
            })}
          </div>
          <div className="mt-2 max-w-xs">
            <label htmlFor={`${uid}-mode`} className="mb-1 block text-xs text-muted-foreground">
              Correspondance
            </label>
            <NativeSelect
              id={`${uid}-mode`}
              value={form.serpFeaturesMode}
              disabled={form.serpFeatures.length === 0}
              onChange={(e) => props.onMode(e.target.value as SerpFeatureMode)}
            >
              {SERP_FEATURE_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {SERP_FEATURE_MODE_LABELS[mode]}
                </option>
              ))}
            </NativeSelect>
          </div>
          {errors.serpFeatures ? (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {errors.serpFeatures}
            </p>
          ) : null}
        </fieldset>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit">Appliquer</Button>
          {hasErrors ? (
            <p role="alert" className="text-xs text-destructive">
              Corrigez les champs signalés pour appliquer les filtres.
            </p>
          ) : null}
        </div>
      </form>
    </section>
  );
}

/**
 * Panneau de filtres des idées. Le formulaire garde son propre état ; le filtre n'est transmis à `onChange`
 * qu'au clic sur « Appliquer » (ou Entrée dans un champ numérique), une fois validé : une saisie en cours
 * ne relance donc jamais le calcul et une valeur invalide n'est jamais appliquée. Quand `value` change depuis
 * l'extérieur (réinitialisation, nouvelle recherche), le formulaire est resynchronisé.
 */
export function IdeasFilters({ value, onChange, className }: { value: KeywordFilter; onChange: (filter: KeywordFilter) => void; className?: string }) {
  const [form, setForm] = useState<IdeasFilterForm>(() => filterToForm(value));
  const [drafts, setDrafts] = useState<Drafts>(EMPTY_DRAFTS);
  const [errors, setErrors] = useState<IdeasFilterErrors>({});
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(() => filterSignature(value));

  // Resynchronisation quand le filtre change depuis l'extérieur (ajustement pendant le rendu, sans effet).
  const signature = filterSignature(value);
  if (signature !== seen) {
    setSeen(signature);
    setForm(filterToForm(value));
    setDrafts(EMPTY_DRAFTS);
    setErrors({});
  }

  const clearError = (field: IdeasFilterField) => setErrors((prev) => (field in prev ? { ...prev, [field]: undefined } : prev));

  const commitWord = (field: WordField, text: string) => {
    setForm((prev) => ({ ...prev, [field]: addWords(prev[field], text) }));
    setDrafts((prev) => ({ ...prev, [field]: "" }));
    clearError(field);
  };

  const submit = () => {
    // Un mot saisi mais pas encore validé par Entrée est pris en compte.
    const current: IdeasFilterForm = {
      ...form,
      include: addWords(form.include, drafts.include),
      exclude: addWords(form.exclude, drafts.exclude),
    };
    const result = formToFilter(current);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    setForm(current);
    setDrafts(EMPTY_DRAFTS);
    setSeen(filterSignature(result.filter));
    onChange(result.filter);
  };

  const reset = () => {
    setForm(EMPTY_FORM);
    setDrafts(EMPTY_DRAFTS);
    setErrors({});
    setSeen(filterSignature(EMPTY_FILTER));
    onChange(EMPTY_FILTER);
  };

  return (
    <IdeasFiltersView
      className={className}
      form={form}
      drafts={drafts}
      errors={errors}
      activeCount={countActiveFilters(value)}
      open={open}
      onToggleOpen={() => setOpen((o) => !o)}
      onField={(field, text) => {
        setForm((prev) => ({ ...prev, [field]: text }));
        clearError(field);
      }}
      onIntent={(intent) => setForm((prev) => ({ ...prev, intents: toggleInList(prev.intents, intent, INTENT_ORDER) }))}
      onFeature={(feature) => setForm((prev) => ({ ...prev, serpFeatures: toggleInList(prev.serpFeatures, feature, SERP_FEATURE_ORDER) }))}
      onMode={(mode) => setForm((prev) => ({ ...prev, serpFeaturesMode: mode }))}
      onDraftChange={(field, text) => setDrafts((prev) => ({ ...prev, [field]: text }))}
      onCommitWord={commitWord}
      onRemoveWord={(field, word) => setForm((prev) => ({ ...prev, [field]: removeWord(prev[field], word) }))}
      onSubmit={submit}
      onReset={reset}
    />
  );
}
