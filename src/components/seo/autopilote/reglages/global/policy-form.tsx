"use client";

import type { FormEvent, ReactNode } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { AUTH_MODES, RESOLVED_AUTH_MODE_LABELS, type AuthMode, type ResolvedAuthMode } from "@/lib/seo/autopilote/types";
import {
  EFFORT_LABELS,
  PRIORITY_LABELS,
  RECOMMENDATION_EFFORTS,
  RECOMMENDATION_KINDS,
  RECOMMENDATION_PRIORITIES,
  RECOMMENDATION_SOURCES,
  SOURCE_LABELS,
} from "@/lib/seo/superviseur/types";
import { Input } from "@/components/ui/input";
import { AUTH_MODE_DISPLAY, KIND_DISPLAY } from "../labels";
import { CheckGroup, FieldError, NumberField, SwitchField } from "./form-fields";
import { apiUntilEditable, formatDay, formatSpent, isNeverAutoSource, type FormErrors, type FormField, type FormState } from "./logic";
import { FIELD_HELP, GROUP_HELP, KIND_HELP, NEVER_AUTO_SOURCE_NOTE, NEVER_AUTO_SOURCE_NOTES } from "./texts";
import { NEVER_AUTO_APPROVED_KINDS } from "@/lib/seo/autopilote/types";

const ADVANCED_FIELDS: FormField[] = ["weeklyAnalysisIntervalDays", "deployTimeoutMinutes", "postDeploySettleSeconds", "protectedPaths"];

/** Vrai si une erreur concerne la zone « réglages avancés » (elle s'ouvre alors d'elle-même). */
export const hasAdvancedError = (errors: FormErrors) => ADVANCED_FIELDS.some((f) => errors[f]);

function Group({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-titre`} className="space-y-4 border-t pt-6">
      <div>
        <h3 id={`${id}-titre`} className="type-section-title">
          {title}
        </h3>
        {description && <p className="mt-0.5 max-w-prose text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

export interface PolicyFormProps {
  draft: FormState;
  errors: FormErrors;
  /** Dépense IA du mois ; null = non mesurable. */
  spentThisMonthUsd: number | null;
  currentAuthMode: ResolvedAuthMode | null;
  /** Date de la dernière bascule (ISO), si connue. */
  authSwitchedAt: string | null;
  dirty: boolean;
  saving: boolean;
  serverError: string | null;
  advancedOpen: boolean;
  onToggleAdvanced: () => void;
  onChange: (patch: Partial<FormState>) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

/** Formulaire « Ce que l'autopilote peut approuver seul », plafonds, budget, mode de l'IA, rythme et réglages avancés. */
export function PolicyForm(props: PolicyFormProps) {
  const { draft, errors, onChange } = props;
  const advancedOpen = props.advancedOpen || hasAdvancedError(errors);
  const editableDate = apiUntilEditable(draft.authMode);
  const switched = props.authSwitchedAt ? formatDay(props.authSwitchedAt.slice(0, 10)) : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    props.onSubmit();
  };

  return (
    <form onSubmit={submit} noValidate aria-labelledby="formulaire-titre" className="space-y-8 rounded-xl border bg-card p-4 md:p-5">
      <div>
        <h2 id="formulaire-titre" className="type-section-title">
          Ce que l&apos;autopilote peut approuver seul
        </h2>
        <p className="mt-0.5 max-w-prose text-sm text-muted-foreground">
          Une recommandation n&apos;est approuvée seule que si elle remplit tous les critères ci-dessous. Sinon, elle vous attend.
        </p>
      </div>

      <Alert variant="warning" role="none" title="Ces cases autorisent l'autopilote à agir sans vous">
        Une recommandation qui remplit tous les critères cochés peut être approuvée puis traitée sans vous demander, sur tous les sites qui suivent ces réglages
        généraux. Les changements ne s&apos;appliquent qu&apos;après « Enregistrer les réglages ».
      </Alert>

      <Group id="criteres" title="Critères d'approbation" description="Plus vous cochez de cases, plus l'autopilote agit seul.">
        <CheckGroup
          legend="Types d'actions"
          help={GROUP_HELP.kinds}
          idPrefix="type"
          selected={draft.kinds}
          options={RECOMMENDATION_KINDS.map((k) => ({
            value: k,
            label: KIND_DISPLAY[k],
            hint: KIND_HELP[k],
            locked: (NEVER_AUTO_APPROVED_KINDS as readonly string[]).includes(k),
          }))}
          onChange={(kinds) => onChange({ kinds })}
        />
        <CheckGroup
          legend="Origines de la recommandation"
          help={GROUP_HELP.sources}
          idPrefix="source"
          selected={draft.sources}
          options={RECOMMENDATION_SOURCES.map((s) => ({
            value: s,
            label: SOURCE_LABELS[s],
            locked: isNeverAutoSource(s),
            hint: isNeverAutoSource(s) ? (NEVER_AUTO_SOURCE_NOTES[s] ?? NEVER_AUTO_SOURCE_NOTE) : undefined,
          }))}
          onChange={(sources) => onChange({ sources })}
        />
        <CheckGroup
          legend="Priorités"
          help={GROUP_HELP.priorities}
          idPrefix="priorite"
          selected={draft.priorities}
          options={RECOMMENDATION_PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] }))}
          onChange={(priorities) => onChange({ priorities })}
        />
        <CheckGroup
          legend="Efforts"
          help={GROUP_HELP.efforts}
          idPrefix="effort"
          selected={draft.efforts}
          options={RECOMMENDATION_EFFORTS.map((e) => ({ value: e, label: EFFORT_LABELS[e] }))}
          onChange={(efforts) => onChange({ efforts })}
        />
      </Group>

      <Group id="plafonds" title="Plafonds" description="Des limites par jour, valables pour chaque site.">
        <div className="grid gap-5 md:grid-cols-3">
          <NumberField id="ap-maxApprovalsPerDay" label="Approbations par jour et par site" help={FIELD_HELP.maxApprovalsPerDay} value={draft.maxApprovalsPerDay} error={errors.maxApprovalsPerDay} onChange={(v) => onChange({ maxApprovalsPerDay: v })} />
          <NumberField id="ap-maxOpenPrs" label="Propositions de modification (PR) ouvertes en même temps, par site" help={FIELD_HELP.maxOpenPrs} value={draft.maxOpenPrs} error={errors.maxOpenPrs} onChange={(v) => onChange({ maxOpenPrs: v })} />
          <NumberField id="ap-maxMergesPerDay" label="Fusions (mises en ligne) par jour et par site" help={FIELD_HELP.maxMergesPerDay} value={draft.maxMergesPerDay} error={errors.maxMergesPerDay} onChange={(v) => onChange({ maxMergesPerDay: v })} />
        </div>
      </Group>

      <Group id="budget" title="Budget de l'IA" description="Montants en dollars, par mois. Quand un plafond est atteint, l'autopilote s'arrête de lui-même.">
        <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm" aria-live="polite">
          <span className="text-muted-foreground">Dépense de l&apos;IA ce mois-ci : </span>
          <span className="font-medium">{formatSpent(props.spentThisMonthUsd)}</span>
        </p>
        <div className="grid gap-5 md:grid-cols-3">
          <NumberField id="ap-siteMonthlyBudgetUsd" label="Budget mensuel par site" help={FIELD_HELP.siteMonthlyBudgetUsd} unit="$" decimal value={draft.siteMonthlyBudgetUsd} error={errors.siteMonthlyBudgetUsd} onChange={(v) => onChange({ siteMonthlyBudgetUsd: v })} />
          <NumberField id="ap-monthlyBudgetUsd" label="Budget mensuel global (clé API)" help={FIELD_HELP.monthlyBudgetUsd} unit="$" decimal value={draft.monthlyBudgetUsd} error={errors.monthlyBudgetUsd} onChange={(v) => onChange({ monthlyBudgetUsd: v })} />
          <NumberField id="ap-subscriptionMonthlyBudgetUsd" label="Plafond mensuel (abonnement)" help={FIELD_HELP.subscriptionMonthlyBudgetUsd} unit="$" decimal value={draft.subscriptionMonthlyBudgetUsd} error={errors.subscriptionMonthlyBudgetUsd} onChange={(v) => onChange({ subscriptionMonthlyBudgetUsd: v })} />
        </div>
      </Group>

      <Group id="auth" title="Comment l'IA est payée" description="Choisissez d'où vient l'argent qui paie le travail de l'IA.">
        <div className="space-y-1.5">
          <Label htmlFor="ap-authMode">Mode de paiement de l&apos;IA</Label>
          <NativeSelect id="ap-authMode" value={draft.authMode} aria-describedby="ap-authMode-aide" className="md:max-w-md" onChange={(e) => onChange({ authMode: e.target.value as AuthMode })}>
            {AUTH_MODES.map((m) => (
              <option key={m} value={m}>
                {AUTH_MODE_DISPLAY[m]}
              </option>
            ))}
          </NativeSelect>
          <p id="ap-authMode-aide" className="max-w-prose text-xs text-muted-foreground">
            {FIELD_HELP.authMode}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ap-apiUntil">Date de bascule vers l&apos;abonnement</Label>
          <Input
            id="ap-apiUntil"
            type="date"
            value={draft.apiUntil}
            disabled={!editableDate}
            aria-invalid={errors.apiUntil ? true : undefined}
            aria-describedby={["ap-apiUntil-aide", errors.apiUntil ? "ap-apiUntil-erreur" : null].filter(Boolean).join(" ")}
            className="h-10 w-full md:h-8 md:w-48"
            onChange={(e) => onChange({ apiUntil: e.target.value })}
          />
          <p id="ap-apiUntil-aide" className="max-w-prose text-xs text-muted-foreground">
            {FIELD_HELP.apiUntil}
          </p>
          <FieldError id="ap-apiUntil-erreur" message={errors.apiUntil} />
        </div>
        <p className="text-sm" role="status" aria-label="Mode en cours">
          <span className="text-muted-foreground">Mode en cours : </span>
          <span className="font-medium">{props.currentAuthMode ? RESOLVED_AUTH_MODE_LABELS[props.currentAuthMode] : "pas encore déterminé"}</span>
          {switched && <span className="text-muted-foreground"> (bascule effectuée le {switched})</span>}
        </p>
      </Group>

      <Group id="rythme" title="Rythme" description="À quelle fréquence l'autopilote repasse sur un site.">
        <NumberField id="ap-eventMinIntervalMinutes" label="Délai minimal entre deux passages déclenchés par un événement" help={FIELD_HELP.eventMinIntervalMinutes} unit="minutes" value={draft.eventMinIntervalMinutes} error={errors.eventMinIntervalMinutes} onChange={(v) => onChange({ eventMinIntervalMinutes: v })} />
      </Group>

      <section aria-labelledby="avance-titre" className="space-y-4 border-t pt-4">
        <h3 id="avance-titre" className="type-section-title">
          <button
            type="button"
            aria-expanded={advancedOpen}
            aria-controls="avance-contenu"
            onClick={props.onToggleAdvanced}
            className="flex min-h-10 w-full items-center gap-2 rounded-lg text-left pointer-coarse:min-h-11 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <ChevronDown className={`size-4 shrink-0 transition-transform ${advancedOpen ? "" : "-rotate-90"}`} aria-hidden />
            Réglages avancés
          </button>
        </h3>
        {advancedOpen && (
          <div id="avance-contenu" className="space-y-5">
            <SwitchField id="ap-weeklyAnalysis" label="Analyse automatique de chaque site" help={FIELD_HELP.weeklyAnalysis} checked={draft.weeklyAnalysis} onChange={(v) => onChange({ weeklyAnalysis: v })} />
            <div className="grid gap-5 md:grid-cols-3">
              <NumberField id="ap-weeklyAnalysisIntervalDays" label="Jours entre deux analyses" help={FIELD_HELP.weeklyAnalysisIntervalDays} unit="jours" disabled={!draft.weeklyAnalysis} value={draft.weeklyAnalysisIntervalDays} error={errors.weeklyAnalysisIntervalDays} onChange={(v) => onChange({ weeklyAnalysisIntervalDays: v })} />
              <NumberField id="ap-deployTimeoutMinutes" label="Attente maximale de la mise en ligne" help={FIELD_HELP.deployTimeoutMinutes} unit="minutes" value={draft.deployTimeoutMinutes} error={errors.deployTimeoutMinutes} onChange={(v) => onChange({ deployTimeoutMinutes: v })} />
              <NumberField id="ap-postDeploySettleSeconds" label="Pause avant le contrôle en ligne" help={FIELD_HELP.postDeploySettleSeconds} unit="secondes" value={draft.postDeploySettleSeconds} error={errors.postDeploySettleSeconds} onChange={(v) => onChange({ postDeploySettleSeconds: v })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ap-protectedPaths">Chemins protégés supplémentaires</Label>
              <Textarea
                id="ap-protectedPaths"
                rows={5}
                value={draft.protectedPaths}
                spellCheck={false}
                autoCapitalize="off"
                aria-invalid={errors.protectedPaths ? true : undefined}
                aria-describedby={["ap-protectedPaths-aide", errors.protectedPaths ? "ap-protectedPaths-erreur" : null].filter(Boolean).join(" ")}
                className="font-mono text-sm"
                onChange={(e) => onChange({ protectedPaths: e.target.value })}
              />
              <p id="ap-protectedPaths-aide" className="max-w-prose text-xs text-muted-foreground">
                {FIELD_HELP.protectedPaths}
              </p>
              <FieldError id="ap-protectedPaths-erreur" message={errors.protectedPaths} />
            </div>
          </div>
        )}
      </section>

      <div className="space-y-3 border-t pt-4">
        {props.serverError && (
          <p role="alert" className="break-words text-sm text-destructive">
            {props.serverError}
          </p>
        )}
        <p aria-live="polite" className="text-sm text-muted-foreground">
          {props.dirty ? "Vous avez des modifications non enregistrées." : "Aucune modification en attente."}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" className="h-10 w-full sm:w-auto" disabled={!props.dirty || props.saving} aria-busy={props.saving || undefined}>
            {props.saving && <Loader2 className="animate-spin" aria-hidden />}
            Enregistrer les réglages
          </Button>
          <Button type="button" variant="outline" className="h-10 w-full sm:w-auto" disabled={!props.dirty || props.saving} onClick={props.onCancel}>
            Annuler les modifications
          </Button>
        </div>
      </div>
    </form>
  );
}
