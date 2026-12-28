"use client";

import { ChevronRight, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api-client";
import { EMPTY_SITE_FORM, SITE_SCOPE_OPTIONS } from "@/lib/seo/sites-types";
import type { FolderDto, SiteDto, SiteFormValues } from "@/lib/seo/sites-types";
import type { SiteScope } from "@/lib/seo/types";
import { Field } from "./field";
import {
  buildCreateBody,
  buildPatchBody,
  checkSiteForm,
  duplicateDomainQuestion,
  duplicateDomainSiteName,
  COUNTRY_OPTIONS,
  GENERAL_KEYS,
  guessErrorField,
  isListedCode,
  LANGUAGE_OPTIONS,
  OTHER_CODE,
  scopeNeedsValue,
  scopeValueHelp,
  siteToFormValues,
  type CodeOption,
  type SiteFormKey,
  withDuplicateConfirmation,
} from "./site-form-logic";
import { SourcesFields } from "./sources-fields";

export interface SiteFormProps {
  /** Dossiers proposés (création uniquement). */
  folders: FolderDto[];
  /** Site à modifier : active le mode édition (section « Général »). */
  site?: SiteDto;
  /** Appelé après l'enregistrement ; en création, remplace la redirection vers la fiche du site. */
  onSaved?: (site: SiteDto) => void;
  submitLabel?: string;
  mode?: "create" | "edit";
}

/** Liste de codes ISO (pays, langue) avec « Autre code ISO… » qui ouvre une saisie libre de 2 lettres. */
function CodeSelect({
  id,
  label,
  options,
  value,
  onChange,
  error,
  hint,
  disabled,
}: {
  id: string;
  label: string;
  options: CodeOption[];
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  hint?: string;
  disabled?: boolean;
}) {
  const [custom, setCustom] = useState(() => value !== "" && !isListedCode(options, value));
  return (
    <Field id={id} label={label} error={error} hint={custom ? "Code ISO à deux lettres, par exemple gh." : hint}>
      <NativeSelect
        id={id}
        value={custom ? OTHER_CODE : value}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        onChange={(e) => {
          if (e.target.value === OTHER_CODE) {
            setCustom(true);
            onChange("");
          } else {
            setCustom(false);
            onChange(e.target.value);
          }
        }}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label} ({o.value})
          </option>
        ))}
        <option value={OTHER_CODE}>Autre code ISO…</option>
      </NativeSelect>
      {custom && (
        <Input
          id={`${id}-autre`}
          aria-label={`${label} : code ISO à deux lettres`}
          value={value}
          onChange={(e) => onChange(e.target.value.toLowerCase().replace(/[^a-z]/g, "").slice(0, 2))}
          maxLength={2}
          placeholder="gh"
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          disabled={disabled}
          aria-invalid={error ? true : undefined}
        />
      )}
    </Field>
  );
}

/** Groupe de champs titré : le formulaire se lit par blocs. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 border-b border-border pb-5">
      <legend className="type-card-title mb-3">{title}</legend>
      <div className="grid gap-4 md:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export function SiteForm({ folders, site, onSaved, submitLabel, mode }: SiteFormProps) {
  const router = useRouter();
  const editing = (mode ?? (site ? "edit" : "create")) === "edit" && Boolean(site);
  const [baseline, setBaseline] = useState<SiteFormValues>(() => (site ? siteToFormValues(site) : EMPTY_SITE_FORM));
  const [values, setValues] = useState<SiteFormValues>(baseline);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ field: SiteFormKey | null; message: string } | null>(null);
  const [duplicateOf, setDuplicateOf] = useState<string | null>(null);

  const set = <K extends SiteFormKey>(key: K, value: SiteFormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setProblem(null);
    setDuplicateOf(null);
  };
  const fieldError = (key: SiteFormKey) => (problem?.field === key ? problem.message : null);

  const patch = editing ? buildPatchBody(baseline, values, GENERAL_KEYS) : {};
  const dirty = Object.keys(patch).length > 0;
  const needsValue = scopeNeedsValue(values.scope);
  const scopeHelp = scopeValueHelp(values.scope);
  const scopeHint = SITE_SCOPE_OPTIONS.find((o) => o.value === values.scope)?.hint;

  const submit = async (confirmDuplicate = false) => {
    const found = checkSiteForm(values, editing ? "edit" : "create");
    if (found) return setProblem(found);
    setBusy(true);
    setProblem(null);
    setDuplicateOf(null);
    try {
      if (editing && site) {
        const saved = await api<SiteDto>(`/api/seo/sites/${site.id}`, { method: "PATCH", body: patch });
        const next = siteToFormValues(saved);
        setBaseline(next);
        setValues((v) => ({ ...v, ...Object.fromEntries(GENERAL_KEYS.map((k) => [k, next[k]])) }));
        toast.success("Modifications enregistrées");
        onSaved?.(saved);
        router.refresh();
        setBusy(false);
      } else {
        const created = await api<SiteDto>("/api/seo/sites", { method: "POST", body: confirmDuplicate ? withDuplicateConfirmation(buildCreateBody(values)) : buildCreateBody(values) });
        toast.success("Site créé");
        if (onSaved) {
          onSaved(created);
          setBusy(false);
        } else {
          router.push(`/seo/${created.id}`); // le bouton reste occupé jusqu'au changement de page
        }
      }
    } catch (err) {
      const duplicate = duplicateDomainSiteName(err);
      if (duplicate) {
        setDuplicateOf(duplicate);
        setBusy(false);
        return;
      }
      const message = (err as Error).message;
      setProblem({ field: guessErrorField(message), message });
      setBusy(false);
    }
  };

  const idp = editing ? "general" : "nouveau";
  const globalError = problem && !problem.field ? problem.message : null;

  return (
    <form
      className="space-y-4"
      noValidate
      aria-busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Group title="Le site">
        <Field id={`${idp}-nom`} label="Nom" optional hint="Par défaut : le domaine." error={fieldError("name")}>
          <Input
            id={`${idp}-nom`}
            value={values.name}
            onChange={(e) => set("name", e.target.value)}
            maxLength={80}
            placeholder="Mon site"
            disabled={busy}
            aria-invalid={fieldError("name") ? true : undefined}
          />
        </Field>
        <Field id={`${idp}-domaine`} label="Domaine ou adresse du site" hint="Exemple : exemple.com ou https://www.exemple.com. Le protocole et « www. » sont retirés." error={fieldError("domain")}>
          <Input
            id={`${idp}-domaine`}
            value={values.domain}
            onChange={(e) => set("domain", e.target.value)}
            placeholder="exemple.com"
            required
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
            inputMode="url"
            autoFocus={!editing}
            disabled={busy}
            aria-invalid={fieldError("domain") ? true : undefined}
          />
        </Field>
        <Field id={`${idp}-portee`} label="Portée suivie" hint={scopeHint}>
          <NativeSelect id={`${idp}-portee`} value={values.scope} disabled={busy} onChange={(e) => set("scope", e.target.value as SiteScope)}>
            {SITE_SCOPE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {needsValue && (
          <Field id={`${idp}-portee-valeur`} label={scopeHelp.label} hint={values.scope === "URL" ? "Adresse complète, avec https://." : "Chemin du site, par exemple /blog."} error={fieldError("scopeValue")}>
            <Input
              id={`${idp}-portee-valeur`}
              value={values.scopeValue}
              onChange={(e) => set("scopeValue", e.target.value)}
              placeholder={scopeHelp.placeholder}
              spellCheck={false}
              autoCapitalize="none"
              autoComplete="off"
              disabled={busy}
              aria-invalid={fieldError("scopeValue") ? true : undefined}
            />
          </Field>
        )}
      </Group>

      <Group title="Le marché visé">
        <CodeSelect
          id={`${idp}-pays`}
          label="Pays"
          options={COUNTRY_OPTIONS}
          value={values.country}
          onChange={(v) => set("country", v)}
          error={fieldError("country")}
          hint="Le marché visé par les positions Google."
          disabled={busy}
        />
        <CodeSelect
          id={`${idp}-langue`}
          label="Langue"
          options={LANGUAGE_OPTIONS}
          value={values.language}
          onChange={(v) => set("language", v)}
          error={fieldError("language")}
          hint="La langue des contenus du site."
          disabled={busy}
        />
        <Field id={`${idp}-ville`} label="Ville cible" optional hint="Pour des positions locales, par exemple Abidjan." error={fieldError("city")}>
          <Input id={`${idp}-ville`} value={values.city} onChange={(e) => set("city", e.target.value)} maxLength={80} placeholder="Abidjan" disabled={busy} />
        </Field>
      </Group>

      {!editing && (
        <Group title="Rangement">
          <Field id={`${idp}-dossier`} label="Dossier" optional hint={folders.length === 0 ? "Aucun dossier pour l'instant : le site sera créé sans dossier." : undefined}>
            <NativeSelect id={`${idp}-dossier`} value={values.folderId} disabled={busy} onChange={(e) => set("folderId", e.target.value)}>
              <option value="">Sans dossier</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </Group>
      )}

      {!editing && (
        <details className="group rounded-lg border border-border">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:py-3 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
            Sources de données (facultatif)
          </summary>
          <div className="space-y-3 border-t border-border p-3">
            <p className="text-xs text-muted-foreground">Vous pourrez les renseigner ou les modifier plus tard dans les paramètres du site.</p>
            <SourcesFields
              idPrefix={idp}
              values={values}
              domain={values.domain}
              onChange={(key, value) => set(key, value)}
              errors={{ gscProperty: fieldError("gscProperty"), ga4PropertyId: fieldError("ga4PropertyId"), umamiWebsiteId: fieldError("umamiWebsiteId") }}
              disabled={busy}
            />
          </div>
        </details>
      )}

      {globalError && (
        <Alert variant="error">{globalError}</Alert>
      )}

      {duplicateOf && (
        <Alert
          variant="warning"
          action={
            <>
              <Button type="button" size="sm" disabled={busy} onClick={() => void submit(true)}>
                Créer quand même
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setDuplicateOf(null)}>
                Annuler
              </Button>
            </>
          }
        >
          {duplicateDomainQuestion(duplicateOf)}
        </Alert>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || (editing && !dirty)}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          {submitLabel ?? (editing ? "Enregistrer" : "Créer le site")}
        </Button>
        {editing && !dirty && <span className="text-xs text-muted-foreground">Aucune modification à enregistrer.</span>}
      </div>
    </form>
  );
}
