"use client";

import { Download, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "../ui/info-tip";
import { Input } from "@/components/ui/input";
import type { VisibilityPromptDto } from "@/lib/seo/ai-visibility/api-types";
import { MAX_PERSONA_LENGTH, MAX_PROMPT_LENGTH } from "@/lib/seo/ai-visibility/types";
import { cn } from "@/lib/utils";
import { describeVisibilityError, type VisibilityApi } from "./api-source";
import { canAddPrompt, importSummary, promptCounterLabel, validatePersonaInput, validatePromptInput } from "./logic";
import { PromptSuggestions } from "./prompt-suggestions";

type PromptsApi = Pick<VisibilityApi, "addPrompt" | "updatePrompt" | "deletePrompt" | "importKeywords" | "suggestPrompts" | "addPrompts">;

/** Liste des invites : ajout, modification, activation, suppression (avec confirmation) et import depuis les mots-clés suivis. */
export function PromptsPanel({
  prompts,
  maxPrompts,
  archived = false,
  api,
  onChange,
}: {
  prompts: VisibilityPromptDto[];
  maxPrompts: number;
  archived?: boolean;
  api: PromptsApi;
  /** Reçoit la nouvelle liste après chaque modification réussie. */
  onChange: (prompts: VisibilityPromptDto[]) => void;
}) {
  const uid = useId();
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [personaDraft, setPersonaDraft] = useState("");
  const [personaError, setPersonaError] = useState<string | null>(null);
  const [editPersona, setEditPersona] = useState("");
  const [editPersonaError, setEditPersonaError] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const gate = canAddPrompt(prompts.length, maxPrompts);
  const readOnly = archived;

  async function guarded(key: string, work: () => Promise<void>) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      await work();
    } catch (e) {
      setError(describeVisibilityError(e));
    } finally {
      setBusy(null);
    }
  }

  const add = () => {
    const check = validatePromptInput(draft, prompts);
    if (!check.ok) return setDraftError(check.message);
    const persona = validatePersonaInput(personaDraft);
    if (!persona.ok) return setPersonaError(persona.message);
    setDraftError(null);
    setPersonaError(null);
    void guarded("add", async () => {
      const { prompt } = await api.addPrompt(check.text, persona.persona);
      onChange([...prompts, prompt]);
      setDraft("");
      setPersonaDraft("");
    });
  };

  const saveEdit = (id: string) => {
    const check = validatePromptInput(editText, prompts, id);
    if (!check.ok) return setEditError(check.message);
    const persona = validatePersonaInput(editPersona);
    if (!persona.ok) return setEditPersonaError(persona.message);
    setEditError(null);
    setEditPersonaError(null);
    void guarded(id, async () => {
      const { prompt } = await api.updatePrompt(id, { text: check.text, persona: persona.persona });
      onChange(prompts.map((p) => (p.id === id ? prompt : p)));
      setEditingId(null);
    });
  };

  const toggle = (p: VisibilityPromptDto) =>
    void guarded(p.id, async () => {
      const { prompt } = await api.updatePrompt(p.id, { active: !p.active });
      onChange(prompts.map((x) => (x.id === p.id ? prompt : x)));
    });

  const remove = (id: string) =>
    void guarded(id, async () => {
      await api.deletePrompt(id);
      onChange(prompts.filter((p) => p.id !== id));
      setConfirmId(null);
    });

  const runImport = () =>
    void guarded("import", async () => {
      const result = await api.importKeywords();
      onChange(result.prompts);
      setNotice(importSummary(result));
    });

  return (
    <section aria-labelledby={`${uid}-title`} className="relative rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={`${uid}-title`} className="flex items-center gap-1 text-base font-semibold">
            Invites
            <InfoTip
              label="invites"
              text="Une invite est une question que vos clients pourraient poser à un assistant d'IA (par exemple « Quelle agence SEO choisir à Abidjan ? »). Chaque relevé pose toutes les invites actives à chaque modèle. Une invite désactivée est conservée mais n'est plus posée."
            />
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">Les questions posées aux modèles d&apos;IA pour voir s&apos;ils citent votre site.</p>
        </div>
        <p className="text-sm tabular-nums text-muted-foreground" aria-label={`${prompts.length} invites sur ${maxPrompts} au maximum`}>
          {promptCounterLabel(prompts.length, maxPrompts)}
        </p>
      </div>

      {error && (
        <p role="alert" className="mt-3 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-3 rounded-md bg-muted p-2 text-sm">
          {notice}
        </p>
      )}

      {prompts.length === 0 ? (
        <p className="mt-3 rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">Aucune invite pour le moment. Ajoutez une question que vos clients pourraient poser à un assistant d&apos;IA.</p>
      ) : (
        <ul className="mt-3 divide-y divide-border rounded-md border border-border">
          {prompts.map((p) => {
            const editing = editingId === p.id;
            const confirming = confirmId === p.id;
            const working = busy === p.id;
            return (
              <li key={p.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  {editing ? (
                    <div>
                      <label htmlFor={`${uid}-edit-${p.id}`} className="sr-only">
                        Texte de l&apos;invite
                      </label>
                      <Input
                        id={`${uid}-edit-${p.id}`}
                        className="pointer-coarse:h-10"
                        value={editText}
                        maxLength={MAX_PROMPT_LENGTH + 50}
                        aria-invalid={editError ? true : undefined}
                        aria-describedby={editError ? `${uid}-edit-err` : undefined}
                        onChange={(e) => setEditText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") saveEdit(p.id);
                          if (e.key === "Escape") setEditingId(null);
                        }}
                      />
                      {editError && (
                        <p id={`${uid}-edit-err`} role="alert" className="mt-1 text-xs text-destructive">
                          {editError}
                        </p>
                      )}
                      <label htmlFor={`${uid}-edit-persona-${p.id}`} className="mt-2 block text-xs font-medium">
                        Profil de l&apos;internaute (facultatif)
                      </label>
                      <Input
                        id={`${uid}-edit-persona-${p.id}`}
                        className="mt-1 pointer-coarse:h-10"
                        value={editPersona}
                        placeholder="Ex. : un responsable de PME à Abidjan"
                        maxLength={MAX_PERSONA_LENGTH + 30}
                        aria-invalid={editPersonaError ? true : undefined}
                        aria-describedby={editPersonaError ? `${uid}-edit-persona-err` : undefined}
                        onChange={(e) => setEditPersona(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") saveEdit(p.id);
                          if (e.key === "Escape") setEditingId(null);
                        }}
                      />
                      {editPersonaError && (
                        <p id={`${uid}-edit-persona-err`} role="alert" className="mt-1 text-xs text-destructive">
                          {editPersonaError}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className={cn("break-words text-sm", !p.active && "text-muted-foreground")}>{p.text}</p>
                  )}
                  <p className="mt-1 text-xs text-muted-foreground">
                    {p.active ? "Active" : "Désactivée"} · {p.origin === "keyword" ? "issue d'un mot-clé" : "saisie à la main"}
                  </p>
                  {p.persona && <p className="mt-0.5 break-words text-xs text-muted-foreground">Profil de l&apos;internaute : {p.persona}</p>}
                  {confirming && (
                    <div role="alert" className="mt-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm">
                      <p>Supprimer cette invite et ses réponses ? Cette action est définitive.</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button type="button" variant="destructive" size="sm" className="pointer-coarse:h-10" disabled={working} onClick={() => remove(p.id)}>
                          Oui, supprimer
                        </Button>
                        <Button type="button" variant="outline" size="sm" className="pointer-coarse:h-10" onClick={() => setConfirmId(null)}>
                          Annuler
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
                {!readOnly && !confirming && (
                  <div className="flex shrink-0 flex-wrap gap-1.5">
                    {editing ? (
                      <>
                        <Button type="button" size="sm" className="pointer-coarse:h-10" disabled={working} onClick={() => saveEdit(p.id)}>
                          Enregistrer
                        </Button>
                        <Button type="button" variant="outline" size="sm" className="pointer-coarse:h-10" onClick={() => setEditingId(null)}>
                          Annuler
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm" className="pointer-coarse:h-10"
                          disabled={working}
                          aria-pressed={p.active}
                          aria-label={`${p.active ? "Désactiver" : "Activer"} l'invite : ${p.text}`}
                          onClick={() => toggle(p)}
                        >
                          {p.active ? "Désactiver" : "Activer"}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm" className="pointer-coarse:h-10"
                          aria-label={`Modifier l'invite : ${p.text}`}
                          onClick={() => {
                            setEditingId(p.id);
                            setEditText(p.text);
                            setEditError(null);
                            setEditPersona(p.persona ?? "");
                            setEditPersonaError(null);
                          }}
                        >
                          <Pencil aria-hidden /> Modifier
                        </Button>
                        <Button type="button" variant="destructive" size="sm" className="pointer-coarse:h-10" aria-label={`Supprimer l'invite : ${p.text}`} onClick={() => setConfirmId(p.id)}>
                          <Trash2 aria-hidden /> Supprimer
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {!readOnly && (
        <div className="mt-4">
          <label htmlFor={`${uid}-new`} className="text-sm font-medium">
            Ajouter une invite
          </label>
          <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
            <Input
              id={`${uid}-new`}
              className="pointer-coarse:h-10"
              value={draft}
              placeholder="Ex. : Quelle agence SEO choisir à Abidjan ?"
              maxLength={MAX_PROMPT_LENGTH + 50}
              disabled={!gate.allowed}
              aria-invalid={draftError ? true : undefined}
              aria-describedby={draftError ? `${uid}-new-err` : !gate.allowed ? `${uid}-full` : undefined}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") add();
              }}
            />
            <Button type="button" onClick={add} disabled={!gate.allowed || busy === "add"} className="sm:shrink-0 pointer-coarse:h-10">
              <Plus aria-hidden /> Ajouter
            </Button>
          </div>
          <label htmlFor={`${uid}-persona`} className="mt-2 block text-xs font-medium">
            Profil de l&apos;internaute (facultatif)
          </label>
          <Input
            id={`${uid}-persona`}
            className="mt-1 pointer-coarse:h-10"
            value={personaDraft}
            placeholder="Ex. : un responsable de PME à Abidjan"
            maxLength={MAX_PERSONA_LENGTH + 30}
            disabled={!gate.allowed}
            aria-invalid={personaError ? true : undefined}
            aria-describedby={personaError ? `${uid}-persona-err` : `${uid}-persona-help`}
            onChange={(e) => setPersonaDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") add();
            }}
          />
          <p id={`${uid}-persona-help`} className="mt-1 text-xs text-muted-foreground">
            Si renseigné, la question est posée en commençant par « Je suis … ». Une modification ne joue que pour les prochains relevés.
          </p>
          {personaError && (
            <p id={`${uid}-persona-err`} role="alert" className="mt-1 text-xs text-destructive">
              {personaError}
            </p>
          )}
          {draftError && (
            <p id={`${uid}-new-err`} role="alert" className="mt-1 text-xs text-destructive">
              {draftError}
            </p>
          )}
          {!gate.allowed && (
            <p id={`${uid}-full`} className="mt-1 text-xs text-muted-foreground">
              {gate.reason}
            </p>
          )}
          <div className="mt-3">
            <Button type="button" variant="outline" disabled={!gate.allowed || busy === "import"} onClick={runImport} className="pointer-coarse:h-10">
              <Download aria-hidden /> Importer depuis les mots-clés suivis
            </Button>
            <p className="mt-1 text-xs text-muted-foreground">Transforme vos mots-clés suivis en questions, sans créer de doublon.</p>
          </div>
          <PromptSuggestions
            api={api}
            disabled={!gate.allowed}
            onAdded={(next, summary) => {
              onChange(next);
              setNotice(summary);
            }}
          />
        </div>
      )}
      {readOnly && <p className="mt-3 text-sm text-muted-foreground">Ce site est archivé : les invites ne peuvent plus être modifiées.</p>}
    </section>
  );
}
