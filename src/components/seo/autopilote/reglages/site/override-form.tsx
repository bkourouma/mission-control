"use client";

import { ChevronDown, Loader2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { useActionLock } from "@/components/seo/actions/action-lock";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_EDITORIAL_RULES_PATHS, NEVER_AUTO_APPROVED_KINDS, POLICY_LIMITS } from "@/lib/seo/autopilote/types";
import {
  EFFORT_LABELS,
  PRIORITY_LABELS,
  RECOMMENDATION_EFFORTS,
  RECOMMENDATION_KINDS,
  RECOMMENDATION_PRIORITIES,
  RECOMMENDATION_SOURCES,
  SOURCE_LABELS,
} from "@/lib/seo/superviseur/types";
import { saveSitePolicy } from "../api";
import { KIND_DISPLAY, PATTERN_HELP } from "../labels";
import type { SitePolicyResponse } from "../types";
import { BoolChoice, CheckList, OverrideShell } from "./override-field";
import type { CheckOption } from "./override-field";
import {
  buildSitePatch,
  draftFromResponse,
  ENABLED_ANCHOR,
  FIELD_LABELS,
  hasDraftChanges,
  inheritedText,
  isNeverAutoSource,
  validateDraft,
} from "./logic";
import type { DraftErrors, Field, FieldKey, SiteDraft } from "./logic";

const KIND_OPTIONS: CheckOption<(typeof RECOMMENDATION_KINDS)[number]>[] = RECOMMENDATION_KINDS.map((k) => ({
  value: k,
  label: KIND_DISPLAY[k],
  lockedNote: (NEVER_AUTO_APPROVED_KINDS as readonly string[]).includes(k) ? "Toujours à faire par vous" : undefined,
}));
const SOURCE_OPTIONS: CheckOption<(typeof RECOMMENDATION_SOURCES)[number]>[] = RECOMMENDATION_SOURCES.map((v) => ({
  value: v,
  label: SOURCE_LABELS[v],
  lockedNote: isNeverAutoSource(v) ? "Toujours à faire par vous" : undefined,
}));
const PRIORITY_OPTIONS = RECOMMENDATION_PRIORITIES.map((v) => ({ value: v, label: PRIORITY_LABELS[v] }));
const EFFORT_OPTIONS = RECOMMENDATION_EFFORTS.map((v) => ({ value: v, label: EFFORT_LABELS[v] }));

const ADVANCED_KEYS: FieldKey[] = ["protectedPaths", "editorialRulesPaths", "keyPages", "deployWorkflow"];

const range = (l: { min: number; max: number }) => `entre ${l.min} et ${l.max}`;

export interface OverrideFormProps {
  siteId: string;
  data: SitePolicyResponse;
  archived: boolean;
  /** Réponse du serveur après un enregistrement réussi. */
  onSaved: (resp: SitePolicyResponse) => void;
}

/** Formulaire des surcharges du site : chaque réglage hérite du général ou est propre au site. */
export function OverrideForm({ siteId, data, archived, onSaved }: OverrideFormProps) {
  const initial = useMemo(() => draftFromResponse(data), [data]);
  const [draft, setDraft] = useState<SiteDraft>(initial);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const advancedId = useId();
  const lock = useActionLock();
  const [showAdvanced, setShowAdvanced] = useState(false);

  const dirty = hasDraftChanges(initial, draft);
  const disabled = busy || archived;

  const patchField = <K extends FieldKey>(key: K, change: Partial<Field<SiteDraft[K]["value"]>>) => {
    setDraft((d) => ({ ...d, [key]: { ...d[key], ...change } }));
    setServerError(null);
    setErrors((e) => (e[key] ? { ...e, [key]: undefined } : e));
  };

  const reset = () => {
    setDraft(initial);
    setErrors({});
    setServerError(null);
  };

  const submit = async () => {
    const found = validateDraft(draft);
    setErrors(found);
    if (Object.values(found).some(Boolean)) {
      // Une erreur dans les réglages avancés : on les déplie pour qu'elle soit visible.
      if (ADVANCED_KEYS.some((k) => found[k])) setShowAdvanced(true);
      return;
    }
    if (!lock.acquire()) return;
    setBusy(true);
    setServerError(null);
    try {
      const resp = await saveSitePolicy(siteId, buildSitePatch(initial, draft));
      setDraft(draftFromResponse(resp));
      toast.success("Réglages de l'autopilote enregistrés pour ce site");
      onSaved(resp);
    } catch (err) {
      // La saisie est conservée : seul le message est affiché.
      setServerError(messageEchec(err, "L'enregistrement a échoué. Réessayez dans un instant."));
    } finally {
      lock.release();
      setBusy(false);
    }
  };

  /** Bloc d'un réglage oui/non. */
  const boolField = (key: "enabled" | "mergeEnabled" | "weeklyAnalysis", yes: string, no: string, hint?: string) => (
    <OverrideShell
      risky={key === "mergeEnabled"}
      anchorId={key === "enabled" ? ENABLED_ANCHOR : undefined}
      label={FIELD_LABELS[key]}
      hint={hint}
      inherited={inheritedText(key, data)}
      custom={draft[key].custom}
      disabled={disabled}
      error={errors[key]}
      onCustomChange={(custom) => patchField(key, { custom })}
    >
      <BoolChoice yesLabel={yes} noLabel={no} value={draft[key].value} disabled={disabled} onChange={(value) => patchField(key, { value })} />
    </OverrideShell>
  );

  /** Bloc d'un réglage numérique. */
  const numberField = (key: "maxApprovalsPerDay" | "maxOpenPrs" | "maxMergesPerDay" | "monthlyBudgetUsd", hint: string, limit: { min: number; max: number }, unit?: string) => (
    <NumberOverride
      label={FIELD_LABELS[key]}
      hint={`${hint} (${range(limit)}${unit ? ` ${unit}` : ""}).`}
      inherited={inheritedText(key, data)}
      field={draft[key]}
      disabled={disabled}
      error={errors[key]}
      onCustomChange={(custom) => patchField(key, { custom })}
      onValueChange={(value) => patchField(key, { value })}
      decimal={key === "monthlyBudgetUsd"}
    />
  );

  const listField = (key: "protectedPaths" | "editorialRulesPaths" | "keyPages", hint: string, placeholder?: string) => (
    <OverrideShell
      label={FIELD_LABELS[key]}
      hint={hint}
      inherited={inheritedText(key, data)}
      custom={draft[key].custom}
      disabled={disabled}
      error={errors[key]}
      onCustomChange={(custom) => patchField(key, { custom })}
    >
      <TextLines value={draft[key].value} disabled={disabled} placeholder={placeholder} label={FIELD_LABELS[key]} invalid={Boolean(errors[key])} onChange={(value) => patchField(key, { value })} />
    </OverrideShell>
  );

  return (
    <form
      className="space-y-4"
      aria-label="Réglages de l'autopilote pour ce site"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && !disabled) void submit();
      }}
    >
      {archived && (
        <p role="note" className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          Ce site est archivé : ses réglages de l&apos;autopilote sont en lecture seule. Désarchivez-le pour les modifier.
        </p>
      )}

      <div className="space-y-2">
        <h3 className="type-section-title">Réglages propres à ce site</h3>
        <p className="text-sm text-muted-foreground">
          Chaque réglage suit le réglage général, sauf si vous le personnalisez pour ce site.
        </p>
        <Alert variant="warning" role="none" title="Ces réglages décident de ce que l'autopilote fait sans vous">
          Ils ne concernent que ce site et ne s&apos;appliquent qu&apos;après « Enregistrer les réglages du site ».
        </Alert>
      </div>

      {boolField("enabled", "Activé pour ce site", "Coupé pour ce site", "Coupé, l'autopilote ne fait plus rien sur ce site (la surveillance des fusions déjà faites continue).")}
      {boolField("mergeEnabled", "Fusions autorisées", "Fusions interdites", "Autorisées, et si les fusions sont en marche dans les réglages généraux, une modification vérifiée est mise en ligne sur ce site public sans vous demander. Interdites, les modifications restent à fusionner par vous.")}

      <OverrideShell
        label={FIELD_LABELS.autoApproveKinds}
        hint="Les types de propositions que l'autopilote peut approuver seul."
        inherited={inheritedText("autoApproveKinds", data)}
        custom={draft.autoApproveKinds.custom}
        disabled={disabled}
        error={errors.autoApproveKinds}
        onCustomChange={(custom) => patchField("autoApproveKinds", { custom })}
      >
        <CheckList options={KIND_OPTIONS} value={draft.autoApproveKinds.value} disabled={disabled} onChange={(value) => patchField("autoApproveKinds", { value })} />
      </OverrideShell>

      <OverrideShell
        label={FIELD_LABELS.autoApproveSources}
        hint="D'où doit venir une proposition pour être approuvée seule."
        inherited={inheritedText("autoApproveSources", data)}
        custom={draft.autoApproveSources.custom}
        disabled={disabled}
        error={errors.autoApproveSources}
        onCustomChange={(custom) => patchField("autoApproveSources", { custom })}
      >
        <CheckList options={SOURCE_OPTIONS} value={draft.autoApproveSources.value} disabled={disabled} onChange={(value) => patchField("autoApproveSources", { value })} />
      </OverrideShell>

      <OverrideShell
        label={FIELD_LABELS.autoApprovePriorities}
        inherited={inheritedText("autoApprovePriorities", data)}
        custom={draft.autoApprovePriorities.custom}
        disabled={disabled}
        error={errors.autoApprovePriorities}
        onCustomChange={(custom) => patchField("autoApprovePriorities", { custom })}
      >
        <CheckList options={PRIORITY_OPTIONS} value={draft.autoApprovePriorities.value} disabled={disabled} onChange={(value) => patchField("autoApprovePriorities", { value })} />
      </OverrideShell>

      <OverrideShell
        label={FIELD_LABELS.autoApproveEfforts}
        hint="Plus l'effort est grand, plus la modification est importante."
        inherited={inheritedText("autoApproveEfforts", data)}
        custom={draft.autoApproveEfforts.custom}
        disabled={disabled}
        error={errors.autoApproveEfforts}
        onCustomChange={(custom) => patchField("autoApproveEfforts", { custom })}
      >
        <CheckList options={EFFORT_OPTIONS} value={draft.autoApproveEfforts.value} disabled={disabled} onChange={(value) => patchField("autoApproveEfforts", { value })} />
      </OverrideShell>

      {numberField("maxApprovalsPerDay", "Combien de propositions l'autopilote approuve au plus chaque jour", POLICY_LIMITS.maxApprovalsPerDay)}
      {numberField("maxOpenPrs", "Combien de propositions de modification (PR), c'est-à-dire de modifications en attente de mise en ligne, peuvent exister en même temps", POLICY_LIMITS.maxOpenPrs)}
      {numberField("maxMergesPerDay", "Combien de modifications sont fusionnées (mises en ligne) au plus chaque jour", POLICY_LIMITS.maxMergesPerDay)}
      {numberField("monthlyBudgetUsd", "Ce que l'IA peut dépenser au plus chaque mois pour ce site", POLICY_LIMITS.monthlyBudgetUsd, "dollars")}

      {boolField("weeklyAnalysis", "Analyse chaque semaine", "Pas d'analyse automatique", "Une analyse complète du site lancée automatiquement.")}

      <section className="rounded-lg border border-border">
        <h3 className="m-0">
          <button
            type="button"
            className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            aria-expanded={showAdvanced}
            aria-controls={advancedId}
            onClick={() => setShowAdvanced((v) => !v)}
          >
            Réglages avancés
            <ChevronDown className={`size-4 shrink-0 transition-transform ${showAdvanced ? "rotate-180" : ""}`} aria-hidden />
          </button>
        </h3>
        <div id={advancedId} hidden={!showAdvanced} className="space-y-4 px-3 pb-3">
          {listField(
            "protectedPaths",
            `Les fichiers ou dossiers de ce dépôt qu'aucune modification automatique ne peut toucher sans vous, en plus de ceux déjà protégés. ${PATTERN_HELP}`,
            "src/lib/tarifs/**",
          )}
          {listField(
            "editorialRulesPaths",
            `Les fichiers où l'IA doit trouver ce qu'elle a le droit d'affirmer sur le site. Sans réglage, les fichiers habituels sont cherchés : ${DEFAULT_EDITORIAL_RULES_PATHS.join(", ")}. ${PATTERN_HELP}`,
            "docs/seo/regles-editoriales.md",
          )}
          {listField("keyPages", "Les pages contrôlées après la mise en ligne d'une modification : la page d'accueil est toujours contrôlée. Une valeur par ligne (exemple : /tarifs).", "/tarifs")}
          <OverrideShell
            label={FIELD_LABELS.deployWorkflow}
            hint="Le nom du fichier technique, dans le dépôt du site, qui met le site en ligne après une fusion (exemple : deploy.yml). Sans réglage, l'autopilote le trouve tout seul."
            inherited={inheritedText("deployWorkflow", data)}
            custom={draft.deployWorkflow.custom}
            disabled={disabled}
            error={errors.deployWorkflow}
            onCustomChange={(custom) => patchField("deployWorkflow", { custom })}
          >
            <Input
              aria-label={FIELD_LABELS.deployWorkflow}
              aria-invalid={errors.deployWorkflow ? true : undefined}
              value={draft.deployWorkflow.value}
              maxLength={200}
              disabled={disabled}
              placeholder="deploy.yml"
              onChange={(e) => patchField("deployWorkflow", { value: e.target.value })}
            />
          </OverrideShell>
        </div>
      </section>

      {serverError && (
        <p role="alert" className="break-words rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {serverError}
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button type="submit" className="w-full sm:w-auto" disabled={!dirty || disabled}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          Enregistrer les réglages du site
        </Button>
        <Button type="button" variant="outline" className="w-full sm:w-auto" disabled={!dirty || disabled} onClick={reset}>
          Annuler les modifications
        </Button>
        {dirty && (
          <p role="status" className="text-sm text-muted-foreground">
            Modifications non enregistrées.
          </p>
        )}
      </div>
    </form>
  );
}

function NumberOverride({
  label,
  hint,
  inherited,
  field,
  disabled,
  error,
  decimal,
  onCustomChange,
  onValueChange,
}: {
  label: string;
  hint: string;
  inherited: string;
  field: Field<string>;
  disabled: boolean;
  error?: string;
  decimal: boolean;
  onCustomChange: (custom: boolean) => void;
  onValueChange: (value: string) => void;
}) {
  return (
    <OverrideShell label={label} hint={hint} inherited={inherited} custom={field.custom} disabled={disabled} error={error} onCustomChange={onCustomChange}>
      <Input
        aria-label={label}
        aria-invalid={error ? true : undefined}
        className="w-full sm:w-40"
        inputMode={decimal ? "decimal" : "numeric"}
        autoComplete="off"
        value={field.value}
        disabled={disabled}
        onChange={(e) => onValueChange(e.target.value)}
      />
    </OverrideShell>
  );
}

function TextLines({
  value,
  label,
  disabled,
  invalid,
  placeholder,
  onChange,
}: {
  value: string;
  label: string;
  disabled: boolean;
  invalid: boolean;
  placeholder?: string;
  onChange: (v: string) => void;
}) {
  return (
    <Textarea
      aria-label={`${label} (une valeur par ligne)`}
      aria-invalid={invalid ? true : undefined}
      rows={4}
      spellCheck={false}
      autoCapitalize="off"
      className="font-mono text-xs"
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
