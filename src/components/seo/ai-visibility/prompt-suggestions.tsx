"use client";

import { Loader2, Sparkles } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ImportPromptsResult, PromptSuggestionsDto, VisibilityPromptDto } from "@/lib/seo/ai-visibility/api-types";
import { describeVisibilityError, type VisibilityApi } from "./api-source";
import { importSummary, suggestionTemplateLabel } from "./logic";

type SuggestionsApi = Pick<VisibilityApi, "suggestPrompts" | "addPrompts">;

type Phase = { phase: "idle" } | { phase: "loading" } | { phase: "error"; message: string } | { phase: "ready"; data: PromptSuggestionsDto };

/**
 * Générateur d'invites : propose des questions à partir des mots-clés suivis, des concurrents et de la fiche du site.
 * Rien n'est enregistré avant que l'utilisateur coche et valide.
 */
export function PromptSuggestions({
  api,
  disabled = false,
  onAdded,
}: {
  api: SuggestionsApi;
  disabled?: boolean;
  /** Reçoit la liste complète des invites et le résumé de l'ajout. */
  onAdded: (prompts: VisibilityPromptDto[], summary: string) => void;
}) {
  const uid = useId();
  const [state, setState] = useState<Phase>({ phase: "idle" });
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setState({ phase: "loading" });
    setError(null);
    try {
      const data = await api.suggestPrompts();
      setChecked(new Set());
      setState({ phase: "ready", data });
    } catch (e) {
      setState({ phase: "error", message: describeVisibilityError(e) });
    }
  }

  async function addSelected(data: PromptSuggestionsDto) {
    const items = data.suggestions.filter((_, i) => checked.has(i)).map((s) => ({ text: s.text, origin: s.origin }));
    if (items.length === 0) return;
    setAdding(true);
    setError(null);
    try {
      const result: ImportPromptsResult = await api.addPrompts(items);
      onAdded(result.prompts, importSummary(result));
      setState({ phase: "idle" });
      setChecked(new Set());
    } catch (e) {
      setError(describeVisibilityError(e));
    } finally {
      setAdding(false);
    }
  }

  const toggle = (i: number) =>
    setChecked((cur) => {
      const next = new Set(cur);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  return (
    <div className="mt-3">
      <Button type="button" variant="outline" disabled={disabled || state.phase === "loading"} onClick={() => void load()} className="pointer-coarse:h-10">
        {state.phase === "loading" ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />} Proposer des invites
      </Button>
      <p className="mt-1 text-xs text-muted-foreground">Propose des questions à partir de vos mots-clés suivis, de vos concurrents et de la fiche du site. Rien n&apos;est ajouté sans votre accord.</p>

      {state.phase === "loading" && (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          Préparation des propositions…
        </p>
      )}
      {state.phase === "error" && (
        <p role="alert" className="mt-2 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
          {state.message}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {state.phase === "ready" && (
        <div className="mt-3 rounded-md border border-border p-3">
          {state.data.suggestions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {state.data.room === 0
                ? `Limite atteinte : ${state.data.maxPrompts} invites au plus par site. Supprimez-en une pour en ajouter.`
                : "Aucune nouvelle proposition : toutes les idées possibles sont déjà dans vos invites. Ajoutez des mots-clés suivis ou des concurrents pour en obtenir d'autres."}
            </p>
          ) : (
            <>
              <fieldset>
                <legend className="text-sm font-medium">
                  Cochez les invites à ajouter ({state.data.suggestions.length} proposition{state.data.suggestions.length > 1 ? "s" : ""}, {state.data.room} place{state.data.room > 1 ? "s" : ""} restante{state.data.room > 1 ? "s" : ""})
                </legend>
                <ul className="mt-2 space-y-1.5">
                  {state.data.suggestions.map((s, i) => (
                    <li key={s.text}>
                      <label htmlFor={`${uid}-s${i}`} className="flex items-start gap-2 rounded-md p-1 text-sm hover:bg-muted/50 pointer-coarse:min-h-10">
                        <input id={`${uid}-s${i}`} type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary pointer-coarse:size-5" checked={checked.has(i)} onChange={() => toggle(i)} />
                        <span className="min-w-0 break-words">
                          {s.text}
                          <span className="block text-xs text-muted-foreground">
                            {suggestionTemplateLabel(s.template)}
                            {s.basis ? ` · ${s.basis}` : ""}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" size="sm" className="pointer-coarse:h-10" disabled={adding || checked.size === 0} onClick={() => void addSelected(state.data)}>
                  Ajouter la sélection ({checked.size})
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="pointer-coarse:h-10"
                  onClick={() => setChecked(checked.size === state.data.suggestions.length ? new Set() : new Set(state.data.suggestions.map((_, i) => i)))}
                >
                  {checked.size === state.data.suggestions.length ? "Tout décocher" : "Tout cocher"}
                </Button>
                <Button type="button" variant="ghost" size="sm" className="pointer-coarse:h-10" onClick={() => setState({ phase: "idle" })}>
                  Fermer
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
