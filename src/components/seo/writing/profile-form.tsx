"use client";

import { Loader2, X } from "lucide-react";
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import { Panel } from "@/components/seo/rank/panel";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import { Textarea } from "@/components/ui/textarea";
import { PROFILE_LIMITS, TONE_LEVELS, type SiteWritingProfile } from "@/lib/seo/writing/types";
import { cn } from "@/lib/utils";
import { createWritingApi } from "./api-source";
import type { WritingApi, WritingScreenContext } from "./api-types";
import { DemoBanner } from "./demo-banner";
import {
  addAvoidWords,
  avoidCountText,
  fieldCounter,
  isProfileDirty,
  profileToForm,
  removeAvoidWord,
  savedMessage,
  validateProfile,
  type CountedField,
  type ProfileErrors,
  type ProfileFormValues,
} from "./profile-logic";
import { isAbortError } from "./service-error";
import { ServiceNotice } from "./service-notice";

type LoadState = { phase: "loading" } | { phase: "error"; error: unknown } | { phase: "ready"; saved: SiteWritingProfile };

function Counter({ form, field }: { form: ProfileFormValues; field: CountedField }) {
  const c = fieldCounter(form, field);
  return (
    <p className={cn("text-right text-xs tabular-nums", c.over ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
      <span aria-hidden>{c.text}</span>
      <span className="sr-only">{c.announce}</span>
    </p>
  );
}

export function ProfileForm({ context, api }: { context: WritingScreenContext; api?: WritingApi }) {
  const defaultApi = useMemo(() => createWritingApi(context.siteId), [context.siteId]);
  const writing = api ?? defaultApi;
  const ids = useId();

  const [state, setState] = useState<LoadState>({ phase: "loading" });
  const [form, setForm] = useState<ProfileFormValues | null>(null);
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [draft, setDraft] = useState("");
  const [avoidNotice, setAvoidNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    writing
      .getProfile()
      .then((saved) => {
        if (cancelled) return;
        setState({ phase: "ready", saved });
        setForm(profileToForm(saved));
      })
      .catch((error: unknown) => {
        if (!cancelled && !isAbortError(error)) setState({ phase: "error", error });
      });
    return () => {
      cancelled = true;
    };
  }, [writing, attempt]);

  const saved = state.phase === "ready" ? state.saved : null;
  const dirty = !!form && !!saved && isProfileDirty(form, saved);

  // Avertit avant de quitter la page avec des modifications non enregistrées.
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  function update<K extends keyof ProfileFormValues>(key: K, value: ProfileFormValues[K]) {
    setForm((f) => (f ? { ...f, [key]: value } : f));
    setErrors((e) => ({ ...e, [key]: undefined }));
    setSavedAt(null);
  }

  function commitDraft() {
    if (!form || !draft.trim()) return;
    const result = addAvoidWords(form.avoidWords, draft);
    update("avoidWords", result.words);
    setAvoidNotice(result.notice);
    setDraft("");
  }

  function onDraftKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commitDraft();
    } else if (event.key === "Backspace" && draft === "" && form && form.avoidWords.length > 0) {
      update("avoidWords", form.avoidWords.slice(0, -1));
    }
  }

  async function save() {
    if (!form || saving) return;
    // Un mot en cours de saisie est pris en compte avant l'enregistrement.
    let current = form;
    if (draft.trim()) {
      const result = addAvoidWords(form.avoidWords, draft);
      current = { ...form, avoidWords: result.words };
      setForm(current);
      setAvoidNotice(result.notice);
      setDraft("");
    }
    const validation = validateProfile(current);
    if (!validation.ok) {
      setErrors(validation.errors);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const stored = await writing.saveProfile(validation.profile);
      setState({ phase: "ready", saved: stored });
      setForm(profileToForm(stored));
      setErrors({});
      setSavedAt(new Date());
      toast.success("Fiche du site enregistrée");
    } catch (error) {
      if (!isAbortError(error)) setSaveError(error);
    } finally {
      setSaving(false);
    }
  }

  const fieldError = (field: keyof ProfileFormValues) =>
    errors[field] ? (
      <p id={`${ids}-${field}-error`} role="alert" className="text-xs text-destructive">
        {errors[field]}
      </p>
    ) : null;
  const describedBy = (field: keyof ProfileFormValues, extra?: string) => [errors[field] ? `${ids}-${field}-error` : null, extra].filter(Boolean).join(" ") || undefined;

  return (
    <div className="w-full min-w-0 max-w-3xl space-y-4">
      <SectionHeader
        as="h2"
        title="Fiche du site"
        description="Ce que l'IA doit savoir de votre site pour écrire des textes qui lui ressemblent."
      />

      {writing.demo && <DemoBanner what="La fiche affichée est un exemple : elle n'est pas enregistrée dans votre site." />}

      <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
        Cette fiche est envoyée à l&apos;IA avec chaque demande (génération d&apos;article, commandes sur une sélection, titres et descriptions). Soyez
        concret et évitez toute information confidentielle.
      </p>

      {state.phase === "error" && (
        <div className="space-y-2">
          <ServiceNotice error={state.error} service="ai" siteId={context.siteId} />
          <Button type="button" variant="outline" size="sm" onClick={() => { setState({ phase: "loading" }); setAttempt((n) => n + 1); }}>
            Réessayer
          </Button>
        </div>
      )}

      {state.phase === "loading" && (
        <div role="status" aria-busy="true" className="space-y-3">
          <span className="sr-only">Chargement de la fiche…</span>
          <Skeleton className="h-48 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      )}

      {form && saved && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          noValidate
          className="space-y-4"
        >
          <Panel title="Votre activité">
            <div className="space-y-4">
              <div className="space-y-1">
                <Label htmlFor={`${ids}-activity`}>Activité</Label>
                <Textarea
                  id={`${ids}-activity`}
                  value={form.activity}
                  onChange={(e) => update("activity", e.target.value)}
                  rows={3}
                  placeholder="Ex. : boutique en ligne de matériel de course à pied"
                  aria-invalid={!!errors.activity}
                  aria-describedby={describedBy("activity")}
                />
                <Counter form={form} field="activity" />
                {fieldError("activity")}
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${ids}-audience`}>Public visé</Label>
                <Textarea
                  id={`${ids}-audience`}
                  value={form.audience}
                  onChange={(e) => update("audience", e.target.value)}
                  rows={3}
                  placeholder="Ex. : coureurs débutants qui préparent un premier 10 km"
                  aria-invalid={!!errors.audience}
                  aria-describedby={describedBy("audience")}
                />
                <Counter form={form} field="audience" />
                {fieldError("audience")}
              </div>
            </div>
          </Panel>

          <Panel title="Style d'écriture">
            <div className="space-y-4">
              <fieldset className="space-y-2" aria-describedby={describedBy("tone")}>
                <legend className="text-sm font-medium">Ton</legend>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                  {TONE_LEVELS.map((level) => {
                    const checked = form.tone === level.id;
                    return (
                      <label
                        key={level.id}
                        className={cn(
                          "flex min-w-0 cursor-pointer flex-col gap-1 rounded-lg border p-2.5 text-sm has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
                          checked ? "border-primary bg-primary/10" : "border-border hover:bg-muted/50",
                        )}
                      >
                        <span className="flex items-center gap-2 font-medium">
                          <input
                            type="radio"
                            name={`${ids}-tone`}
                            value={level.id}
                            checked={checked}
                            onChange={() => update("tone", level.id)}
                            className="size-4 accent-primary"
                          />
                          <span>
                            {level.id}. {level.label}
                          </span>
                        </span>
                        <span className="text-xs text-muted-foreground">{level.description}</span>
                      </label>
                    );
                  })}
                </div>
                {fieldError("tone")}
              </fieldset>

              <div className="space-y-1">
                <Label htmlFor={`${ids}-avoid`}>Mots à éviter</Label>
                <p id={`${ids}-avoid-help`} className="text-xs text-muted-foreground">
                  Saisissez un mot ou une expression, puis Entrée ou virgule pour l&apos;ajouter ({avoidCountText(form.avoidWords.length)}, {PROFILE_LIMITS.avoidWordLength} caractères au plus
                  chacun).
                </p>
                {form.avoidWords.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5" aria-label="Mots à éviter déjà saisis">
                    {form.avoidWords.map((word) => (
                      <li key={word} className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-muted px-2 py-1 text-sm">
                        <span className="min-w-0 break-words">{word}</span>
                        <button
                          type="button"
                          onClick={() => update("avoidWords", removeAvoidWord(form.avoidWords, word))}
                          aria-label={`Retirer « ${word} »`}
                          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none pointer-coarse:size-8"
                        >
                          <X className="size-3.5" aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <Input
                  id={`${ids}-avoid`}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={onDraftKey}
                  onBlur={commitDraft}
                  placeholder="Ex. : pas cher"
                  autoComplete="off"
                  aria-describedby={describedBy("avoidWords", `${ids}-avoid-help`)}
                  aria-invalid={!!errors.avoidWords}

                />
                {avoidNotice && (
                  <p role="alert" className="text-xs text-warning">
                    {avoidNotice}
                  </p>
                )}
                {fieldError("avoidWords")}
              </div>

              <div className="space-y-1">
                <Label htmlFor={`${ids}-instructions`}>Consignes particulières</Label>
                <Textarea
                  id={`${ids}-instructions`}
                  value={form.instructions}
                  onChange={(e) => update("instructions", e.target.value)}
                  rows={5}
                  placeholder="Ex. : vouvoyer le lecteur, terminer chaque article par une question"
                  aria-invalid={!!errors.instructions}
                  aria-describedby={describedBy("instructions")}
                />
                <Counter form={form} field="instructions" />
                {fieldError("instructions")}
              </div>
            </div>
          </Panel>

          <Panel title="Auteur par défaut" description="Ces valeurs sont copiées dans chaque nouveau document ; vous pouvez les modifier article par article.">
            <div className="space-y-4">
              <div className="space-y-1">
                <Label htmlFor={`${ids}-authorName`}>Nom de l&apos;auteur</Label>
                <Input
                  id={`${ids}-authorName`}
                  value={form.authorName}
                  onChange={(e) => update("authorName", e.target.value)}
                  autoComplete="off"
                  placeholder="Ex. : Awa Koné"
                  aria-invalid={!!errors.authorName}
                  aria-describedby={describedBy("authorName")}

                />
                <Counter form={form} field="authorName" />
                {fieldError("authorName")}
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${ids}-authorBio`}>Biographie</Label>
                <Textarea
                  id={`${ids}-authorBio`}
                  value={form.authorBio}
                  onChange={(e) => update("authorBio", e.target.value)}
                  rows={3}
                  placeholder="Ex. : Conseillère en assurance depuis 10 ans"
                  aria-invalid={!!errors.authorBio}
                  aria-describedby={describedBy("authorBio")}
                />
                <Counter form={form} field="authorBio" />
                {fieldError("authorBio")}
              </div>
              <p className="text-xs text-muted-foreground">Laissez les deux champs vides pour ne pas définir d&apos;auteur par défaut.</p>
            </div>
          </Panel>

          {saveError !== null && <ServiceNotice error={saveError} service="ai" siteId={context.siteId} />}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={!dirty || saving}>
              {saving && <Loader2 className="animate-spin" aria-hidden />} {saving ? "Enregistrement…" : "Enregistrer"}
            </Button>
            {dirty && !saving && <span className="text-sm text-warning">Modifications non enregistrées</span>}
            <p role="status" aria-live="polite" className="text-sm text-ok">
              {savedAt && !dirty ? `✓ ${savedMessage(savedAt)}` : ""}
            </p>
          </div>
        </form>
      )}
    </div>
  );
}
