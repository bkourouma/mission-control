"use client";

import { Loader2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/seo/sites";
import { InfoTip } from "@/components/seo/ui";
import { AUDIT_BOT_LABELS, AUDIT_BOTS, AUDIT_FREQUENCIES, AUDIT_FREQUENCY_LABELS, DEFAULT_AUDIT_SETTINGS } from "@/lib/seo/audit/types-settings";
import type { AuditBotValue, AuditFrequencyValue, AuditSettingsDto } from "@/lib/seo/audit/types-settings";
import { saveAuditSettings } from "./api";
import {
  buildUpdate,
  effectiveCredentialsAction,
  hasChanges,
  MAX_SPEED_PAGES,
  PAGES_RANGE,
  parseNumber,
  routeServerError,
  DOMAIN_REMINDER,
  REQUESTS_RANGE,
  settingsToForm,
  staggerExplanation,
  startTimeLabel,
  validateForm,
  WEEKDAY_LABELS,
} from "./settings-logic";
import type { AuditFieldKey, AuditFormErrors, AuditFormValues, CredentialsAction } from "./settings-logic";

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);
const deux = (n: number) => String(n).padStart(2, "0");

/** Avertissement visible (rendu JavaScript, robots.txt). */
function Warning({ children }: { children: ReactNode }) {
  return (
    <p role="note" className="flex items-start gap-2 rounded-lg border border-high/40 bg-high/10 px-3 py-2 text-xs text-foreground">
      <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-high" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/** Ligne « interrupteur + libellé + aide » à cible tactile confortable. */
function SwitchRow({
  id,
  label,
  hint,
  help,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  /** Explication du terme technique, affichée dans une infobulle accessible. */
  help?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="relative flex items-start gap-3">
      <Switch id={id} size="sm" className="mt-1" checked={checked} disabled={disabled} onCheckedChange={onChange} />
      <div className="min-w-0 space-y-0.5">
        <div className="flex items-center gap-1">
          <Label htmlFor={id} className="min-h-6 pointer-coarse:min-h-8">
            {label}
          </Label>
          {help && <InfoTip label={label} text={help} />}
        </div>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

/** Bloc titré du formulaire. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="mb-1 text-sm font-semibold">{title}</legend>
      {children}
    </fieldset>
  );
}

export interface AuditSettingsFormProps {
  siteId: string;
  /** Réglages enregistrés au moment du chargement. */
  initial: AuditSettingsDto;
  /** Site archivé : lecture seule. */
  archived?: boolean;
  /** Appelé avec le DTO renvoyé par le serveur après un enregistrement réussi. */
  onSaved?: (dto: AuditSettingsDto) => void;
}

/** Formulaire complet des réglages de l'audit technique d'un site. */
export function AuditSettingsForm({ siteId, initial, archived = false, onSaved }: AuditSettingsFormProps) {
  const [baseline, setBaseline] = useState<AuditSettingsDto>(initial);
  const [values, setValues] = useState<AuditFormValues>(() => settingsToForm(initial));
  const [credMode, setCredMode] = useState<CredentialsAction>("keep");
  const [errors, setErrors] = useState<AuditFormErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const ro = busy || archived;
  const action = effectiveCredentialsAction(baseline.hasCredentials, credMode, values.credUser, values.credPassword);
  const update = buildUpdate(baseline, values, action);
  const dirty = hasChanges(update);

  const set = <K extends keyof AuditFormValues>(key: K, value: AuditFormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setServerError(null);
    setSaved(false);
    // L'erreur d'un champ disparaît dès qu'on le retouche.
    const champ: AuditFieldKey | undefined = (
      { sourceSite: "sources", sourceSitemap: "sources", sourceUrlList: "sources" } as Partial<Record<keyof AuditFormValues, AuditFieldKey>>
    )[key] ?? (key as AuditFieldKey);
    setErrors((e) => (e[champ] ? { ...e, [champ]: undefined } : e));
  };

  const hour = parseNumber(values.hour);
  const minute = parseNumber(values.minute);
  const manual = values.frequency === "MANUAL";
  const weekly = values.frequency === "WEEKLY";

  const reset = () => {
    setValues({ ...settingsToForm({ ...DEFAULT_AUDIT_SETTINGS, hasCredentials: baseline.hasCredentials }) });
    setCredMode("keep");
    setErrors({});
    setServerError(null);
  };

  const submit = async () => {
    const { ok, errors: found } = validateForm(values, action);
    setErrors(found);
    if (!ok) return;
    setBusy(true);
    setServerError(null);
    setSaved(false);
    try {
      const dto = await saveAuditSettings(siteId, update);
      setBaseline(dto);
      setValues(settingsToForm(dto));
      setCredMode("keep");
      setSaved(true);
      toast.success("Réglages de l'audit enregistrés");
      onSaved?.(dto);
    } catch (err) {
      const brut = err instanceof Error && err.message ? err.message : "L'enregistrement a échoué. Réessayez dans un instant.";
      const { field, message } = routeServerError(brut, [values.credPassword, values.credUser]);
      if (field) setErrors((e) => ({ ...e, [field]: message }));
      else setServerError(message);
    } finally {
      setBusy(false);
    }
  };

  const err = (k: AuditFieldKey) => errors[k] ?? null;
  const described = (id: string, k: AuditFieldKey) => (errors[k] ? `${id}-erreur` : undefined);

  const credentialsInputs = (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field id="audit-cred-user" label="Utilisateur" error={err("credUser")}>
        <Input
          id="audit-cred-user"
          value={values.credUser}
          onChange={(e) => set("credUser", e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={200}
          disabled={ro}
          aria-invalid={errors.credUser ? true : undefined}
          aria-describedby={described("audit-cred-user", "credUser")}
        />
      </Field>
      <Field id="audit-cred-password" label="Mot de passe" error={err("credPassword")}>
        <Input
          id="audit-cred-password"
          type="password"
          value={values.credPassword}
          onChange={(e) => set("credPassword", e.target.value)}
          autoComplete="off"
          maxLength={500}
          disabled={ro}
          aria-invalid={errors.credPassword ? true : undefined}
          aria-describedby={described("audit-cred-password", "credPassword")}
        />
      </Field>
    </div>
  );

  return (
    <form
      className="space-y-6"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!ro && dirty) void submit();
      }}
    >
      {archived && (
        <p role="status" className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          Ce site est archivé : les réglages de l&apos;audit sont en lecture seule. Désarchivez-le pour les modifier.
        </p>
      )}

      <Group title="Planification">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="audit-frequence" label="Fréquence" error={err("frequency")}>
            <NativeSelect id="audit-frequence" value={values.frequency} disabled={ro} onChange={(e) => set("frequency", e.target.value as AuditFrequencyValue)}>
              {AUDIT_FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {AUDIT_FREQUENCY_LABELS[f]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {weekly && (
            <Field id="audit-jour" label="Jour de la semaine" error={err("weekday")}>
              <NativeSelect id="audit-jour" value={values.weekday} disabled={ro} onChange={(e) => set("weekday", e.target.value)}>
                {WEEKDAY_LABELS.map((j) => (
                  <option key={j.value} value={String(j.value)}>
                    {j.label.charAt(0).toUpperCase() + j.label.slice(1)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
        </div>
        {manual ? (
          <p className="text-xs text-muted-foreground">Aucun audit automatique : il ne démarre que lorsque vous le lancez vous-même.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
              <Field id="audit-heure" label="Heure" error={err("hour")}>
                <NativeSelect id="audit-heure" value={values.hour} disabled={ro} onChange={(e) => set("hour", e.target.value)}>
                  {HOURS.map((h) => (
                    <option key={h} value={String(h)}>
                      {deux(h)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field id="audit-minute" label="Minute" error={err("minute")}>
                <NativeSelect id="audit-minute" value={values.minute} disabled={ro} onChange={(e) => set("minute", e.target.value)}>
                  {MINUTES.map((m) => (
                    <option key={m} value={String(m)}>
                      {deux(m)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
            <p className="text-sm">
              Lancement à <span className="font-medium">{startTimeLabel(hour, minute)}</span>
            </p>
            <p className="text-xs text-muted-foreground">{staggerExplanation(siteId)}</p>
          </>
        )}
      </Group>

      <Group title="Exploration">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id="audit-robot" label="Robot" hint="Nom sous lequel l'audit se présente à votre site (user-agent)." error={err("bot")}>
            <NativeSelect id="audit-robot" value={values.bot} disabled={ro} aria-describedby={errors.bot ? "audit-robot-erreur" : "audit-robot-aide"} onChange={(e) => set("bot", e.target.value as AuditBotValue)}>
              {AUDIT_BOTS.map((b) => (
                <option key={b} value={b}>
                  {AUDIT_BOT_LABELS[b]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field
            id="audit-vitesse"
            label="Vitesse (requêtes par seconde)"
            hint={`De ${REQUESTS_RANGE.min} à ${REQUESTS_RANGE.max}.`}
            error={err("requestsPerSecond")}
          >
            <Input
              id="audit-vitesse"
              value={values.requestsPerSecond}
              onChange={(e) => set("requestsPerSecond", e.target.value)}
              inputMode="numeric"
              autoComplete="off"
              disabled={ro}
              aria-invalid={errors.requestsPerSecond ? true : undefined}
              aria-describedby={errors.requestsPerSecond ? "audit-vitesse-erreur" : "audit-vitesse-aide"}
            />
          </Field>
          <Field
            id="audit-pages"
            label="Pages au maximum"
            hint={`De ${PAGES_RANGE.min.toLocaleString("fr-FR")} à ${PAGES_RANGE.max.toLocaleString("fr-FR")}.`}
            error={err("maxPages")}
          >
            <Input
              id="audit-pages"
              value={values.maxPages}
              onChange={(e) => set("maxPages", e.target.value)}
              inputMode="numeric"
              autoComplete="off"
              disabled={ro}
              aria-invalid={errors.maxPages ? true : undefined}
              aria-describedby={errors.maxPages ? "audit-pages-erreur" : "audit-pages-aide"}
            />
          </Field>
        </div>

        <div className="space-y-2">
          <SwitchRow id="audit-rendu-js" label="Rendu JavaScript" help="Le robot charge chaque page dans un vrai navigateur, comme un visiteur, pour voir le contenu que JavaScript ajoute après coup. Plus fidèle, mais nettement plus lent." checked={values.renderJs} disabled={ro} onChange={(v) => set("renderJs", v)} />
          {values.renderJs && (
            <Warning>Le rendu JavaScript ouvre un navigateur : il consomme beaucoup de mémoire et ralentit l&apos;audit. À activer seulement si le contenu de votre site dépend de JavaScript.</Warning>
          )}
        </div>

        <div className="space-y-2" role="group" aria-labelledby="audit-sources-titre" aria-describedby={errors.sources ? "audit-sources-erreur" : undefined}>
          <p id="audit-sources-titre" className="text-sm font-medium">
            Sources des pages à explorer
          </p>
          {(
            [
              ["sourceSite", "audit-src-site", "Le site (en suivant les liens)"],
              ["sourceSitemap", "audit-src-sitemap", "Le sitemap"],
              ["sourceUrlList", "audit-src-liste", "Une liste d'adresses"],
            ] as const
          ).map(([cle, id, libelle]) => (
            <div key={id} className="flex items-center gap-2.5">
              <Checkbox id={id} checked={values[cle]} disabled={ro} aria-invalid={errors.sources ? true : undefined} onCheckedChange={(v) => set(cle, v === true)} />
              <Label htmlFor={id} className="min-h-6 py-1 pointer-coarse:min-h-10">
                {libelle}
              </Label>
            </div>
          ))}
          {errors.sources && (
            <p id="audit-sources-erreur" role="alert" className="text-xs text-destructive">
              {errors.sources}
            </p>
          )}
        </div>

        {values.sourceUrlList && (
          <Field id="audit-liste-urls" label="Liste d'adresses" hint={`Une adresse par ligne, en commençant par https://. ${DOMAIN_REMINDER}`} error={err("urlList")}>
            <Textarea
              id="audit-liste-urls"
              rows={5}
              value={values.urlList}
              onChange={(e) => set("urlList", e.target.value)}
              placeholder="https://exemple.com/page"
              spellCheck={false}
              autoCapitalize="none"
              disabled={ro}
              aria-invalid={errors.urlList ? true : undefined}
              aria-describedby={described("audit-liste-urls", "urlList")}
            />
          </Field>
        )}
      </Group>

      <Group title="Règles d'exploration">
        <Field id="audit-inclusion" label="Règles d'inclusion" optional hint="Une règle par ligne, par exemple « /blog/* ». Vide : toutes les pages." error={err("includeRules")}>
          <Textarea
            id="audit-inclusion"
            rows={3}
            value={values.includeRules}
            onChange={(e) => set("includeRules", e.target.value)}
            placeholder="/blog/*"
            spellCheck={false}
            autoCapitalize="none"
            disabled={ro}
            aria-invalid={errors.includeRules ? true : undefined}
            aria-describedby={described("audit-inclusion", "includeRules")}
          />
        </Field>
        <Field id="audit-exclusion" label="Règles d'exclusion" optional hint="Une règle par ligne, par exemple « /panier/* »." error={err("excludeRules")}>
          <Textarea
            id="audit-exclusion"
            rows={3}
            value={values.excludeRules}
            onChange={(e) => set("excludeRules", e.target.value)}
            placeholder="/panier/*"
            spellCheck={false}
            autoCapitalize="none"
            disabled={ro}
            aria-invalid={errors.excludeRules ? true : undefined}
            aria-describedby={described("audit-exclusion", "excludeRules")}
          />
        </Field>
        <Field id="audit-params" label="Paramètres d'URL à retirer" optional hint="Un paramètre par ligne, par exemple « utm_source ». Ils sont retirés des adresses avant l'exploration." error={err("stripParams")}>
          <Textarea
            id="audit-params"
            rows={3}
            value={values.stripParams}
            onChange={(e) => set("stripParams", e.target.value)}
            placeholder="utm_source"
            spellCheck={false}
            autoCapitalize="none"
            disabled={ro}
            aria-invalid={errors.stripParams ? true : undefined}
            aria-describedby={described("audit-params", "stripParams")}
          />
        </Field>

        <div className="space-y-2">
          <SwitchRow id="audit-robots" label="Respecter robots.txt" help="robots.txt est le fichier de votre site qui indique aux robots les pages à ne pas visiter. Respecté, l'audit ne verra pas ces pages." checked={values.respectRobots} disabled={ro} onChange={(v) => set("respectRobots", v)} />
          {!values.respectRobots && (
            <Warning>Ne désactivez ce respect que pour vos propres sites. Ignorer robots.txt sur un site qui n&apos;est pas le vôtre peut être contraire à ses conditions d&apos;utilisation.</Warning>
          )}
        </div>
      </Group>

      <Group title="Identifiants HTTP (pages protégées)">
        <p className="text-xs text-muted-foreground">À renseigner seulement si le site demande un identifiant et un mot de passe pour être consulté (par exemple un site en préproduction).</p>
        {baseline.hasCredentials ? (
          credMode === "keep" ? (
            <div className="flex flex-wrap items-center gap-2">
              <p role="status" className="mr-1 text-sm font-medium">
                Identifiants configurés
              </p>
              <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-10" disabled={ro} onClick={() => setCredMode("replace")}>
                Remplacer
              </Button>
              <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-10" disabled={ro} onClick={() => setCredMode("clear")}>
                Effacer
              </Button>
            </div>
          ) : credMode === "clear" ? (
            <div className="flex flex-wrap items-center gap-2">
              <p role="status" className="mr-1 text-sm">
                Les identifiants HTTP seront effacés à l&apos;enregistrement.
              </p>
              <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-10" disabled={ro} onClick={() => setCredMode("keep")}>
                Annuler
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {credentialsInputs}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="pointer-coarse:min-h-10"
                disabled={ro}
                onClick={() => {
                  setCredMode("keep");
                  setValues((v) => ({ ...v, credUser: "", credPassword: "" }));
                  setErrors((e) => ({ ...e, credUser: undefined, credPassword: undefined }));
                }}
              >
                Annuler le remplacement
              </Button>
            </div>
          )
        ) : (
          credentialsInputs
        )}
      </Group>

      <Group title="Pages de vitesse">
        <Field
          id="audit-vitesse-pages"
          label="Pages à mesurer"
          optional
          hint={`Une adresse par ligne, ${MAX_SPEED_PAGES} au plus. ${DOMAIN_REMINDER} Laissez vide pour mesurer l'accueil et vos ${MAX_SPEED_PAGES} pages les plus visitées.`}
          error={err("speedPages")}
        >
          <Textarea
            id="audit-vitesse-pages"
            rows={4}
            value={values.speedPages}
            onChange={(e) => set("speedPages", e.target.value)}
            placeholder="https://exemple.com/offres"
            spellCheck={false}
            autoCapitalize="none"
            disabled={ro}
            aria-invalid={errors.speedPages ? true : undefined}
            aria-describedby={errors.speedPages ? "audit-vitesse-pages-erreur" : "audit-vitesse-pages-aide"}
          />
        </Field>
      </Group>

      {serverError && (
        <p role="alert" className="text-sm text-destructive">
          {serverError}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" className="pointer-coarse:min-h-10" disabled={ro || !dirty} aria-busy={busy || undefined}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          Enregistrer
        </Button>
        <Button type="button" variant="outline" className="pointer-coarse:min-h-10" disabled={ro} onClick={reset}>
          Rétablir les valeurs par défaut
        </Button>
        <span role="status" className={saved ? "text-sm text-ok" : "text-xs text-muted-foreground"}>
          {saved ? "Réglages enregistrés." : !archived && !dirty ? "Aucune modification à enregistrer." : ""}
        </span>
      </div>
    </form>
  );
}
