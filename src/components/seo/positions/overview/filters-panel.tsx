"use client";

import { Plus, X } from "lucide-react";
import { useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  EMPTY_FILTERS,
  RANK_FILTER_TYPES,
  RANK_FILTER_TYPE_LABELS,
  SERP_FILTER_LABELS,
  VARIATION_KINDS,
  VARIATION_LABELS,
  activeRules,
  describeRule,
  newRule,
  type RankFilterRule,
  type RankFilterSet,
  type RankFilterType,
  type SerpFilterState,
} from "@/lib/seo/rank-filters";
import { KEYWORD_INTENTS, KEYWORD_INTENT_LABELS, SERP_FEATURES, SERP_FEATURE_LABELS, type SerpFeature } from "@/lib/seo/rank-types";
import { ToggleChip } from "./toggle-chip";

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

/** Champ numérique facultatif : vide = pas de borne. */
function NumberField({ label, value, onChange, step }: { label: string; value: number | null; onChange: (v: number | null) => void; step?: number }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-1 basis-28 flex-col gap-1">
      <label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </label>
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        step={step}
        value={value ?? ""}
        onChange={(e) => {
          const raw = e.target.value.trim();
          const n = raw === "" ? null : Number(raw);
          onChange(n !== null && Number.isFinite(n) ? n : null);
        }}
        className="pointer-coarse:h-10"
      />
    </div>
  );
}

function RuleEditor({ rule, onChange, tagOptions }: { rule: RankFilterRule; onChange: (r: RankFilterRule) => void; tagOptions: string[] }) {
  const selectId = useId();
  const stateId = useId();
  switch (rule.type) {
    case "volume":
    case "difficulty":
    case "cpc":
      return (
        <div className="flex flex-wrap gap-2">
          <NumberField label="Minimum" value={rule.min} onChange={(min) => onChange({ ...rule, min })} step={rule.type === "cpc" ? 0.01 : 1} />
          <NumberField label="Maximum" value={rule.max} onChange={(max) => onChange({ ...rule, max })} step={rule.type === "cpc" ? 0.01 : 1} />
        </div>
      );
    case "position":
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <NumberField label="Position minimum" value={rule.min} onChange={(min) => onChange({ ...rule, min })} />
            <NumberField label="Position maximum" value={rule.max} onChange={(max) => onChange({ ...rule, max })} />
          </div>
          <div className="flex flex-wrap gap-2">
            <ToggleChip pressed={rule.unranked} onClick={() => onChange({ ...rule, unranked: !rule.unranked })}>
              Hors top 100
            </ToggleChip>
            <ToggleChip pressed={rule.unchecked} onClick={() => onChange({ ...rule, unchecked: !rule.unchecked })}>
              Pas encore relevé
            </ToggleChip>
          </div>
        </div>
      );
    case "variation":
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {VARIATION_KINDS.map((kind) => (
              <ToggleChip key={kind} pressed={rule.kinds.includes(kind)} onClick={() => onChange({ ...rule, kinds: toggle(rule.kinds, kind) })}>
                {VARIATION_LABELS[kind]}
              </ToggleChip>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <NumberField label="Places gagnées, au moins (négatif = perdues)" value={rule.minPlaces} onChange={(minPlaces) => onChange({ ...rule, minPlaces })} />
            <NumberField label="Places gagnées, au plus" value={rule.maxPlaces} onChange={(maxPlaces) => onChange({ ...rule, maxPlaces })} />
          </div>
        </div>
      );
    case "intent":
      return (
        <div className="flex flex-wrap gap-2">
          {KEYWORD_INTENTS.map((intent) => (
            <ToggleChip key={intent} pressed={rule.intents.includes(intent)} onClick={() => onChange({ ...rule, intents: toggle(rule.intents, intent) })}>
              {KEYWORD_INTENT_LABELS[intent]}
            </ToggleChip>
          ))}
        </div>
      );
    case "serp":
      return (
        <div className="flex flex-wrap gap-2">
          <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
            <label htmlFor={selectId} className="text-xs text-muted-foreground">
              Élément
            </label>
            <NativeSelect id={selectId} value={rule.feature ?? ""} onChange={(e) => onChange({ ...rule, feature: (e.target.value || null) as SerpFeature | null })}>
              <option value="">Choisir…</option>
              {SERP_FEATURES.map((f) => (
                <option key={f} value={f}>
                  {SERP_FEATURE_LABELS[f]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
            <label htmlFor={stateId} className="text-xs text-muted-foreground">
              État
            </label>
            <NativeSelect id={stateId} value={rule.state} onChange={(e) => onChange({ ...rule, state: e.target.value as SerpFilterState })}>
              {(Object.keys(SERP_FILTER_LABELS) as SerpFilterState[]).map((s) => (
                <option key={s} value={s}>
                  {SERP_FILTER_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
      );
    case "tags":
      return tagOptions.length === 0 ? (
        <p className="text-xs text-muted-foreground">Aucune étiquette n&apos;existe encore sur vos mots-clés.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {tagOptions.map((tag) => (
            <ToggleChip key={tag} pressed={rule.tags.includes(tag)} onClick={() => onChange({ ...rule, tags: toggle(rule.tags, tag) })}>
              {tag}
            </ToggleChip>
          ))}
        </div>
      );
  }
}

/** Pastilles des règles actives (avec retrait d'un clic) et « Effacer les filtres ». */
export function FilterPills({ filters, onChange }: { filters: RankFilterSet; onChange: (next: RankFilterSet) => void }) {
  const active = activeRules(filters);
  if (active.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtres actifs">
      {active.map((rule) => (
        <span key={rule.id} className="inline-flex min-h-8 items-center gap-1 rounded-md bg-muted py-0.5 pr-0.5 pl-2.5 text-xs pointer-coarse:min-h-10">
          {describeRule(rule)}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            className="pointer-coarse:size-9"
            aria-label={`Retirer le filtre : ${describeRule(rule)}`}
            onClick={() => onChange({ ...filters, rules: filters.rules.filter((r) => r.id !== rule.id) })}
          >
            <X aria-hidden />
          </Button>
        </span>
      ))}
      <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ ...EMPTY_FILTERS, combinator: filters.combinator })}>
        Effacer les filtres
      </Button>
    </div>
  );
}

/** Panneau « Filtres » : liste de règles à modifier, bascule ET / OU, ajout d'une règle. */
export function FiltersPanel({ id, filters, onChange, tagOptions }: { id: string; filters: RankFilterSet; onChange: (next: RankFilterSet) => void; tagOptions: string[] }) {
  const counter = useRef(0);
  const addId = useId();

  function add(type: RankFilterType) {
    counter.current += 1;
    onChange({ ...filters, rules: [...filters.rules, newRule(type, `r${Date.now().toString(36)}${counter.current}`)] });
  }
  const replace = (next: RankFilterRule) => onChange({ ...filters, rules: filters.rules.map((r) => (r.id === next.id ? next : r)) });

  return (
    <div id={id} className="space-y-4 rounded-lg border border-border bg-background/60 p-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="group" aria-label="Combinaison des conditions" className="flex flex-wrap gap-2">
          <ToggleChip pressed={filters.combinator === "and"} onClick={() => onChange({ ...filters, combinator: "and" })}>
            Toutes les conditions (ET)
          </ToggleChip>
          <ToggleChip pressed={filters.combinator === "or"} onClick={() => onChange({ ...filters, combinator: "or" })}>
            Au moins une (OU)
          </ToggleChip>
        </div>
        <div className="flex items-center gap-2 sm:ml-auto">
          <label htmlFor={addId} className="sr-only">
            Ajouter une condition
          </label>
          <Plus className="size-4 text-muted-foreground" aria-hidden />
          <NativeSelect
            id={addId}
            value=""
            onChange={(e) => {
              if (e.target.value) add(e.target.value as RankFilterType);
            }}
            className="w-auto min-w-44"
          >
            <option value="">Ajouter une condition…</option>
            {RANK_FILTER_TYPES.map((t) => (
              <option key={t} value={t}>
                {RANK_FILTER_TYPE_LABELS[t]}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      {filters.rules.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucune condition. Ajoutez-en une pour réduire la liste (par exemple : volume d&apos;au moins 100 ET position entre 4 et 20).</p>
      ) : (
        <ul className="space-y-3">
          {filters.rules.map((rule) => (
            <li key={rule.id} className="space-y-2 rounded-md border border-border bg-card p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">{RANK_FILTER_TYPE_LABELS[rule.type]}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => onChange({ ...filters, rules: filters.rules.filter((r) => r.id !== rule.id) })}
                  aria-label={`Supprimer la condition « ${RANK_FILTER_TYPE_LABELS[rule.type]} »`}
                >
                  <X data-icon="inline-start" aria-hidden /> Retirer
                </Button>
              </div>
              <RuleEditor rule={rule} onChange={replace} tagOptions={tagOptions} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
