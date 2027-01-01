"use client";

import { useId, useMemo, useState, type ReactNode } from "react";
import { isAbortError } from "@/components/seo/writing/service-error";
import { useActionLock } from "@/components/seo/actions/action-lock";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import {
  ALERT_RULE_CONDITIONS,
  ALERT_RULE_CONDITION_LABELS,
  ALERT_RULE_TARGETS,
  ALERT_RULE_TARGET_LABELS,
  type AlertRuleCreate,
  type AlertRuleTarget,
  type AlertRuleUpdate,
  type SeoAlertRuleDto,
} from "@/lib/seo/alerts/types";
import type { KeywordChoice } from "./api-types";
import {
  RULE_DEVICE_OPTIONS,
  buildRuleCreate,
  buildRuleUpdate,
  emptyRuleForm,
  previewRule,
  ruleFormChanged,
  ruleToForm,
  withTarget,
  type RuleDeviceChoice,
  type RuleErrors,
  type RuleForm,
} from "./rules-logic";

const SAVE_ERROR = "La règle n'a pas pu être enregistrée. Réessayez dans un instant.";

function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && (
        <p id={`${id}-h`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      <FieldError id={`${id}-e`}>{error}</FieldError>
    </div>
  );
}

const describedBy = (id: string, hint: boolean, error: boolean) => [hint ? `${id}-h` : "", error ? `${id}-e` : ""].filter(Boolean).join(" ") || undefined;

/**
 * Formulaire d'une règle personnalisée (création si `rule` est nul, sinon modification). Il affiche un aperçu en direct
 * de la règle ; la validation est celle du contrat, les messages sont rangés près des champs. `onSubmit` enregistre
 * et lève une erreur dont le message (français) est affiché.
 */
export function AlertRuleForm({
  rule,
  keywords,
  tags,
  onSubmit,
  onCancel,
}: {
  rule: SeoAlertRuleDto | null;
  keywords: readonly KeywordChoice[];
  tags: readonly string[];
  onSubmit: (input: AlertRuleCreate | AlertRuleUpdate) => Promise<void>;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<RuleForm>(() => (rule ? ruleToForm(rule) : emptyRuleForm()));
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState("");
  const lock = useActionLock();
  const base = useId();
  const ids = { name: `${base}-name`, target: `${base}-target`, keyword: `${base}-kw`, tag: `${base}-tag`, condition: `${base}-cond`, threshold: `${base}-thr`, device: `${base}-dev`, enabled: `${base}-en` };

  const built = useMemo(() => (rule ? buildRuleUpdate(rule, form) : buildRuleCreate(form)), [rule, form]);
  const errors: RuleErrors = submitted && !built.ok ? built.errors : {};
  const preview = useMemo(() => previewRule(form, keywords), [form, keywords]);
  const unchanged = rule ? !ruleFormChanged(rule, form) : false;

  // Le mot-clé ou l'étiquette actuels d'une règle restent choisissables même s'ils ne figurent plus dans les listes.
  const keywordOptions = useMemo(
    () => (form.keywordId && !keywords.some((k) => k.id === form.keywordId) ? [...keywords, { id: form.keywordId, keyword: "Mot-clé actuel" }] : keywords),
    [keywords, form.keywordId],
  );
  const tagOptions = useMemo(() => (form.tag && !tags.includes(form.tag) ? [...tags, form.tag] : tags), [tags, form.tag]);

  const set = <K extends keyof RuleForm>(key: K, value: RuleForm[K]) => {
    setServerError("");
    setForm((f) => ({ ...f, [key]: value }));
  };

  async function submit() {
    setSubmitted(true);
    if (!built.ok || saving || !lock.acquire()) return;
    setSaving(true);
    setServerError("");
    try {
      await onSubmit(built.input);
    } catch (e) {
      if (!isAbortError(e)) setServerError(messageEchec(e, SAVE_ERROR));
      setSaving(false);
    } finally {
      lock.release();
    }
  }

  const title = rule ? "Modifier la règle" : "Nouvelle règle";

  return (
    <form
      aria-label={title}
      noValidate
      className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-3 sm:p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h3 className="type-card-title">{title}</h3>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field id={ids.name} label="Nom de la règle" error={errors.name} hint="80 caractères au plus.">
            <Input
              id={ids.name}
              type="text"
              autoComplete="off"
              maxLength={80}
              autoFocus
              value={form.name}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={describedBy(ids.name, true, !!errors.name)}
              onChange={(e) => set("name", e.target.value)}
            />
          </Field>
        </div>

        <Field id={ids.target} label="Cible" error={errors.target}>
          <NativeSelect id={ids.target} value={form.target} aria-invalid={errors.target ? true : undefined} aria-describedby={describedBy(ids.target, false, !!errors.target)} onChange={(e) => setForm((f) => withTarget(f, e.target.value as AlertRuleTarget))}>
            {ALERT_RULE_TARGETS.map((t) => (
              <option key={t} value={t}>
                {ALERT_RULE_TARGET_LABELS[t]}
              </option>
            ))}
          </NativeSelect>
        </Field>

        {form.target === "keyword" ? (
          <Field id={ids.keyword} label="Mot-clé" error={errors.keywordId}>
            <NativeSelect id={ids.keyword} value={form.keywordId} aria-invalid={errors.keywordId ? true : undefined} aria-describedby={describedBy(ids.keyword, false, !!errors.keywordId)} onChange={(e) => set("keywordId", e.target.value)}>
              <option value="">Choisir un mot-clé…</option>
              {keywordOptions.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.keyword}
                </option>
              ))}
            </NativeSelect>
          </Field>
        ) : (
          <Field id={ids.tag} label="Étiquette" error={errors.tag}>
            <NativeSelect id={ids.tag} value={form.tag} aria-invalid={errors.tag ? true : undefined} aria-describedby={describedBy(ids.tag, false, !!errors.tag)} onChange={(e) => set("tag", e.target.value)}>
              <option value="">Choisir une étiquette…</option>
              {tagOptions.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}

        <Field id={ids.condition} label="Condition" error={errors.condition}>
          <NativeSelect id={ids.condition} value={form.condition} aria-invalid={errors.condition ? true : undefined} aria-describedby={describedBy(ids.condition, false, !!errors.condition)} onChange={(e) => set("condition", e.target.value as RuleForm["condition"])}>
            {ALERT_RULE_CONDITIONS.map((c) => (
              <option key={c} value={c}>
                {ALERT_RULE_CONDITION_LABELS[c]}
              </option>
            ))}
          </NativeSelect>
        </Field>

        <Field id={ids.threshold} label="Seuil (N)" error={errors.threshold} hint="Un nombre entier de 1 à 100.">
          <Input
            id={ids.threshold}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={form.threshold}
            className="sm:max-w-32"
            aria-invalid={errors.threshold ? true : undefined}
            aria-describedby={describedBy(ids.threshold, true, !!errors.threshold)}
            onChange={(e) => set("threshold", e.target.value)}
          />
        </Field>

        <Field id={ids.device} label="Appareil" error={errors.device}>
          <NativeSelect id={ids.device} value={form.device} aria-invalid={errors.device ? true : undefined} aria-describedby={describedBy(ids.device, false, !!errors.device)} onChange={(e) => set("device", e.target.value as RuleDeviceChoice)}>
            {RULE_DEVICE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </Field>

        <div className="flex items-center gap-2 self-end pb-1 pointer-coarse:min-h-11">
          <Checkbox id={ids.enabled} checked={form.enabled} onCheckedChange={(v) => set("enabled", v === true)} />
          <Label htmlFor={ids.enabled}>Règle active</Label>
        </div>
      </div>

      <div aria-live="polite" data-testid="rule-preview" className="rounded-lg border border-dashed border-border bg-muted/40 p-3 text-sm">
        <p className="text-xs font-medium text-muted-foreground">Aperçu de la règle</p>
        <p className="mt-1 break-words">
          <span className="font-medium">{preview.sentence ?? "Saisissez un seuil entre 1 et 100"}</span> <span className="text-muted-foreground">{preview.targetText}</span>
        </p>
      </div>

      {errors.form && (
        <p className="text-sm text-destructive" role="alert">
          {errors.form}
        </p>
      )}
      {serverError && (
        <p className="text-sm break-words text-destructive" role="alert">
          {serverError}
        </p>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Annuler
        </Button>
        <Button type="submit" loading={saving} disabled={unchanged}>
          {saving ? "Enregistrement…" : rule ? "Enregistrer" : "Créer la règle"}
        </Button>
      </div>
    </form>
  );
}
