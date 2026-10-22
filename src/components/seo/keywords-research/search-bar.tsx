"use client";

import { Search } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { MAX_KEYWORD_LENGTH, type KeywordSearchParams } from "@/lib/seo/keywords-research/types";
import { cn } from "@/lib/utils";
import { languageChoices, locationChoices, validateSearchInput } from "./search-bar-logic";

/**
 * Barre de recherche d'un mot-clé : mot-clé, pays et langue. La saisie est validée ici (message sous le champ) ;
 * `onSubmit` reçoit des paramètres normalisés.
 */
export function SearchBar({
  defaultQuery = "",
  defaultLocationCode,
  defaultLanguageCode,
  submitLabel = "Rechercher",
  placeholder = "Ex. : chaussures de running",
  busy = false,
  onSubmit,
  extra,
  className,
}: {
  defaultQuery?: string;
  defaultLocationCode: number;
  defaultLanguageCode: string;
  submitLabel?: string;
  placeholder?: string;
  busy?: boolean;
  onSubmit: (params: KeywordSearchParams) => void;
  extra?: ReactNode;
  className?: string;
}) {
  const uid = useId();
  const [query, setQuery] = useState(defaultQuery);
  const [locationCode, setLocationCode] = useState(defaultLocationCode);
  const [languageCode, setLanguageCode] = useState(defaultLanguageCode);
  const [error, setError] = useState<string | null>(null);

  const queryId = `${uid}-query`;
  const errorId = `${uid}-error`;
  const hintId = `${uid}-hint`;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = validateSearchInput({ query, locationCode, languageCode });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    onSubmit(result.params);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className={cn("min-w-0 space-y-3", className)}>
      <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_11rem_9rem] lg:grid-cols-[minmax(0,1fr)_12rem_10rem_auto] lg:items-end">
        <div className="min-w-0 space-y-1.5 sm:col-span-3 lg:col-span-1">
          <label htmlFor={queryId} className="text-sm font-medium">
            Mot-clé
          </label>
          <Input
            id={queryId}
            name="query"
            type="search"
            autoComplete="off"
            value={query}
            maxLength={MAX_KEYWORD_LENGTH + 20}
            placeholder={placeholder}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${hintId} ${errorId}` : hintId}
            onChange={(e) => {
              setQuery(e.target.value);
              if (error) setError(null);
            }}
            className="pointer-coarse:h-10"
          />
        </div>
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
        <Button type="submit" disabled={busy} className="w-full sm:col-span-3 lg:col-span-1 lg:w-auto">
          <Search aria-hidden />
          {submitLabel}
        </Button>
      </div>
      <p id={hintId} className="text-xs text-muted-foreground">
        Saisissez le mot-clé tel que vos clients le tapent dans Google.
      </p>
      {error && (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {extra}
    </form>
  );
}
