"use client";

import { Sparkles } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { MAX_SEEDS, type ContentStrategyRequest } from "@/lib/seo/keywords-research/types";
import { cn } from "@/lib/utils";
import { languageChoices, locationChoices } from "./search-bar-logic";
import { parseSeeds, seedsCounterLabel, validateStrategyInput } from "./strategy-logic";

/**
 * Formulaire de la stratégie de contenu : 1 à 5 mots-clés de départ (un par ligne), pays et langue.
 * La saisie est validée ici (message sous le champ) ; `onSubmit` reçoit une requête normalisée.
 */
export function SeedsForm({
  defaultLocationCode,
  defaultLanguageCode,
  defaultSeeds = "",
  initialError = null,
  busy = false,
  onSubmit,
  className,
}: {
  defaultLocationCode: number;
  defaultLanguageCode: string;
  /** Mots-clés proposés au départ (un par ligne). */
  defaultSeeds?: string;
  /** Message affiché dès le départ sous le champ (par exemple après un refus du serveur). */
  initialError?: string | null;
  busy?: boolean;
  onSubmit: (request: ContentStrategyRequest) => void;
  className?: string;
}) {
  const uid = useId();
  const [text, setText] = useState(defaultSeeds);
  const [locationCode, setLocationCode] = useState(defaultLocationCode);
  const [languageCode, setLanguageCode] = useState(defaultLanguageCode);
  const [error, setError] = useState<string | null>(initialError);

  const seedsId = `${uid}-seeds`;
  const helpId = `${uid}-help`;
  const counterId = `${uid}-counter`;
  const errorId = `${uid}-error`;
  const count = parseSeeds(text).seeds.length;
  const over = count > MAX_SEEDS;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = validateStrategyInput({ text, locationCode, languageCode });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    onSubmit(result.request);
  }

  const describedBy = [helpId, counterId, error ? errorId : null].filter(Boolean).join(" ");

  return (
    <form onSubmit={handleSubmit} noValidate className={cn("min-w-0 space-y-4", className)}>
      <div className="space-y-1.5">
        <label htmlFor={seedsId} className="text-sm font-medium">
          Mots-clés de départ
        </label>
        <Textarea
          id={seedsId}
          name="seeds"
          rows={5}
          value={text}
          placeholder={"audit seo\nagence seo\nréférencement naturel"}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => {
            setText(e.target.value);
            if (error) setError(null);
          }}
        />
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <p id={helpId} className="min-w-0 max-w-prose text-xs text-muted-foreground">
            Un mot-clé par ligne (ou séparés par des virgules), de 1 à {MAX_SEEDS}.
          </p>
          <p id={counterId} className={cn("shrink-0 text-xs tabular-nums", over ? "font-medium text-destructive" : "text-muted-foreground")}>
            <span className="sr-only">Mots-clés saisis : </span>
            {seedsCounterLabel(count)}
            {over ? " (trop nombreux)" : ""}
          </p>
        </div>
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-3">
            Comment la stratégie est construite
          </summary>
          <p className="max-w-prose pt-1">
            Pour chaque mot-clé de départ, la stratégie cherche des idées de mots-clés, puis lit les 10 premiers résultats de chacun. Les idées hors sujet (par
            rapport à vos mots-clés et à la fiche du site) sont écartées ; les autres sont regroupées en sujets (mots communs, résultats qui se recoupent), avec
            une page pilier (la page principale) dès 3 mots-clés et des sous-pages.
          </p>
        </details>
      </div>

      <div className="grid min-w-0 gap-3 sm:grid-cols-[11rem_9rem] sm:items-end">
        <div className="min-w-0 space-y-1.5">
          <label htmlFor={`${uid}-location`} className="text-sm font-medium">
            Pays
          </label>
          <NativeSelect id={`${uid}-location`} name="locationCode" value={locationCode} onChange={(e) => setLocationCode(Number(e.target.value))}>
            {locationChoices(defaultLocationCode).map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="min-w-0 space-y-1.5">
          <label htmlFor={`${uid}-language`} className="text-sm font-medium">
            Langue
          </label>
          <NativeSelect id={`${uid}-language`} name="languageCode" value={languageCode} onChange={(e) => setLanguageCode(e.target.value)}>
            {languageChoices(defaultLanguageCode).map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      {error && (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <Button type="submit" disabled={busy} className="w-full sm:w-auto">
        <Sparkles aria-hidden />
        Construire la stratégie
      </Button>
    </form>
  );
}
