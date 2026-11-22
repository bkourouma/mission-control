"use client";

import { Plus, X } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import {
  AUDIT_PAGE_FIELDS,
  OPERATOR_LABELS,
  VALUELESS_OPERATORS,
  getPageField,
  isFilterGroup,
  type FilterCondition,
  type FilterGroup,
  type FilterOperator,
} from "@/lib/seo/audit/types-filter";
import type { AuditPageData } from "@/lib/seo/audit/types";
import {
  addCondition,
  addGroup,
  canAddCondition,
  canAddGroup,
  createDefaultFilter,
  WILDCARD_HELP,
  describeFilter,
  isWildcardRestricted,
  removeNode,
  setCombinator,
  setConditionField,
  setConditionOperator,
  setConditionValue,
  validateFilter,
  type FilterEditResult,
  type FilterPath,
} from "./filter-builder-logic";
import { filterUrlError } from "./filter-url";

export type FilterBuilderProps = {
  /** Filtre courant ; null = aucun filtre. */
  value: FilterGroup | null;
  onChange: (next: FilterGroup | null) => void;
  /** Si fourni, affiche le bouton « Appliquer » (désactivé tant que le filtre est invalide). */
  onApply?: (filter: FilterGroup) => void;
  /**
   * Un filtre trop long pour l'adresse de la page n'est plus une erreur bloquante : un avertissement s'affiche et
   * « Appliquer » reste actif (l'appelant l'applique alors sans le mettre dans l'adresse).
   */
  allowLongFilter?: boolean;
  disabled?: boolean;
  className?: string;
};

type Ctx = {
  root: FilterGroup;
  idBase: string;
  disabled: boolean;
  commit: (next: FilterGroup) => void;
};

function PathKey(path: FilterPath): string {
  return path.length === 0 ? "racine" : path.join("-");
}

function ConditionRow({ condition, path, index, ctx }: { condition: FilterCondition; path: FilterPath; index: number; ctx: Ctx }) {
  const field = getPageField(condition.field);
  const id = `${ctx.idBase}-${PathKey(path)}`;
  const valueless = VALUELESS_OPERATORS.includes(condition.op);
  const wildcardHelp = !valueless && (field?.type === "text" || field?.type === "list") && isWildcardRestricted(condition.op);
  const operators = field?.operators ?? [];
  return (
    <div role="group" aria-label={`Condition ${index + 1}`} className="flex flex-wrap items-end gap-2 rounded-lg border border-border/60 bg-background/40 p-2">
      <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
        <label htmlFor={`${id}-champ`} className="text-xs text-muted-foreground">
          Champ
        </label>
        <NativeSelect
          id={`${id}-champ`}
          value={condition.field}
          disabled={ctx.disabled}
          onChange={(e) => ctx.commit(setConditionField(ctx.root, path, e.target.value as keyof AuditPageData))}
        >
          {AUDIT_PAGE_FIELDS.map((f) => (
            <option key={f.key} value={f.key}>
              {f.label}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
        <label htmlFor={`${id}-op`} className="text-xs text-muted-foreground">
          Opérateur
        </label>
        <NativeSelect
          id={`${id}-op`}
          value={condition.op}
          disabled={ctx.disabled}
          onChange={(e) => ctx.commit(setConditionOperator(ctx.root, path, e.target.value as FilterOperator))}
        >
          {operators.map((op) => (
            <option key={op} value={op}>
              {OPERATOR_LABELS[op]}
            </option>
          ))}
        </NativeSelect>
      </div>
      {valueless ? null : (
        <div className="flex min-w-0 flex-1 basis-36 flex-col gap-1">
          <label htmlFor={`${id}-valeur`} className="text-xs text-muted-foreground">
            Valeur
          </label>
          {field?.type === "boolean" ? (
            <NativeSelect
              id={`${id}-valeur`}
              value={condition.value === false ? "false" : "true"}
              disabled={ctx.disabled}
              onChange={(e) => ctx.commit(setConditionValue(ctx.root, path, e.target.value === "true"))}
            >
              <option value="true">Oui</option>
              <option value="false">Non</option>
            </NativeSelect>
          ) : field?.type === "number" ? (
            <Input
              id={`${id}-valeur`}
              type="number"
              inputMode="decimal"
              step="any"
              value={typeof condition.value === "number" ? condition.value : ""}
              disabled={ctx.disabled}
              onChange={(e) => ctx.commit(setConditionValue(ctx.root, path, e.target.value))}
              className="pointer-coarse:h-10"
            />
          ) : (
            <Input
              id={`${id}-valeur`}
              type="text"
              maxLength={500}
              value={typeof condition.value === "string" ? condition.value : ""}
              aria-describedby={wildcardHelp ? `${id}-aide` : undefined}
              disabled={ctx.disabled}
              onChange={(e) => ctx.commit(setConditionValue(ctx.root, path, e.target.value))}
              className="pointer-coarse:h-10"
            />
          )}
          {wildcardHelp ? (
            <p id={`${id}-aide`} className="text-xs text-muted-foreground">
              {WILDCARD_HELP}
            </p>
          ) : null}
        </div>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon" className="pointer-coarse:size-10"
        aria-label="Retirer la condition"
        title="Retirer la condition"
        disabled={ctx.disabled}
        onClick={() => ctx.commit(removeNode(ctx.root, path))}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

function GroupEditor({ group, path, index, ctx }: { group: FilterGroup; path: FilterPath; index: number; ctx: Ctx }) {
  const isRoot = path.length === 0;
  const mot = group.combinator === "and" ? "ET" : "OU";
  const tentative = (r: FilterEditResult) => {
    if (r.ok) ctx.commit(r.filter);
  };
  return (
    <div
      role="group"
      aria-label={isRoot ? `Groupe principal, combiné par ${mot}` : `Sous-groupe ${index + 1}, combiné par ${mot}`}
      className={cn("space-y-2", !isRoot && "rounded-lg border border-l-2 border-border border-l-primary/60 bg-muted/20 p-2 pl-3")}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Combinaison des conditions du groupe" className="inline-flex overflow-hidden rounded-lg border border-border">
          {(
            [
              ["and", "ET", "Toutes les conditions doivent être vraies (ET)"],
              ["or", "OU", "Au moins une condition doit être vraie (OU)"],
            ] as const
          ).map(([valeur, court, long]) => (
            <button
              key={valeur}
              type="button"
              aria-pressed={group.combinator === valeur}
              aria-label={long}
              title={long}
              disabled={ctx.disabled}
              onClick={() => ctx.commit(setCombinator(ctx.root, path, valeur))}
              className={cn(
                "h-8 min-w-12 px-3 text-xs font-semibold outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 pointer-coarse:h-10",
                group.combinator === valeur ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {court}
            </button>
          ))}
        </div>
        <span className="text-xs text-muted-foreground">{group.combinator === "and" ? "Toutes les conditions" : "Au moins une condition"}</span>
        {isRoot ? null : (
          <Button type="button" variant="ghost" size="sm" className="ml-auto pointer-coarse:min-h-10" disabled={ctx.disabled} onClick={() => ctx.commit(removeNode(ctx.root, path))}>
            <X aria-hidden="true" />
            Retirer le groupe
          </Button>
        )}
      </div>
      {group.children.map((child, i) => {
        const childPath = [...path, i];
        return isFilterGroup(child) ? (
          <GroupEditor key={i} group={child} path={childPath} index={i} ctx={ctx} />
        ) : (
          <ConditionRow key={i} condition={child} path={childPath} index={i} ctx={ctx} />
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="pointer-coarse:min-h-10"
          disabled={ctx.disabled || !canAddCondition(ctx.root)}
          onClick={() => tentative(addCondition(ctx.root, path))}
        >
          <Plus aria-hidden="true" />
          Ajouter une condition
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="pointer-coarse:min-h-10"
          disabled={ctx.disabled || !canAddGroup(ctx.root, path)}
          onClick={() => tentative(addGroup(ctx.root, path))}
        >
          <Plus aria-hidden="true" />
          Ajouter un groupe
        </Button>
      </div>
    </div>
  );
}

/** Constructeur visuel de filtres ET / OU de l'explorateur de pages (composant contrôlé). */
export function FilterBuilder({ value, onChange, onApply, allowLongFilter = false, disabled = false, className }: FilterBuilderProps) {
  const idBase = useId();
  const validation = value ? validateFilter(value) : null;
  const urlError = value ? filterUrlError(value) : null;
  const error = value ? (validation && !validation.ok ? validation.error : allowLongFilter ? null : urlError) : null;
  const longWarning = value && allowLongFilter && !error ? urlError : null;
  const ctx: Ctx = { root: value ?? createDefaultFilter(), idBase, disabled, commit: onChange };
  return (
    <section aria-label="Filtre des pages" className={cn("space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4", className)}>
      {value ? (
        <GroupEditor group={value} path={[]} index={0} ctx={ctx} />
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">Aucun filtre : toutes les pages sont affichées.</p>
          <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-10" disabled={disabled} onClick={() => onChange(createDefaultFilter())}>
            <Plus aria-hidden="true" />
            Ajouter une condition
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {longWarning ? (
        <p role="status" className="text-sm text-muted-foreground">
          Ce filtre est trop long pour être conservé dans l&apos;adresse de la page : il sera appliqué sans partage d&apos;adresse (le lien de la page ne le contiendra pas).
        </p>
      ) : null}
      {value && !error ? (
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Résumé : </span>
          {describeFilter(value)}
        </p>
      ) : null}
      {value || onApply ? (
        <div className="flex flex-wrap justify-end gap-2">
          {value ? (
            <Button type="button" variant="ghost" className="pointer-coarse:min-h-10" disabled={disabled} onClick={() => onChange(null)}>
              Effacer
            </Button>
          ) : null}
          {onApply ? (
            <Button type="button" className="pointer-coarse:min-h-10" disabled={disabled || !value || Boolean(error)} onClick={() => value && !error && onApply(value)}>
              Appliquer
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
