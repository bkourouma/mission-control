"use client";

import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api-client";
import type { GscPropertiesResult, UmamiWebsitesResult } from "@/lib/seo/sites-types";
import { Field } from "./field";
import { isUmamiTakenByOther, suggestGscProperty, suggestUmamiWebsite } from "./site-form-logic";

const GSC_KEY = ["seo", "sites", "gsc-properties"] as const;
const UMAMI_KEY = ["seo", "sites", "umami-websites"] as const;

/** Liste des propriétés Search Console (chargée une fois, partagée entre les champs). */
export function useGscProperties() {
  return useQuery({
    queryKey: GSC_KEY,
    queryFn: () => api<GscPropertiesResult>("/api/seo/sites/gsc-properties"),
    staleTime: 60_000,
    retry: false,
  });
}

export function useUmamiWebsites() {
  return useQuery({
    queryKey: UMAMI_KEY,
    queryFn: () => api<UmamiWebsitesResult>("/api/seo/sites/umami-websites"),
    staleTime: 60_000,
    retry: false,
  });
}

interface BaseFieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  disabled?: boolean;
}

/** Propriété Search Console : liste du compte de service avec suggestion, ou saisie libre en repli. */
export function GscPropertyField({ id, value, onChange, domain, error, disabled }: BaseFieldProps & { domain: string }) {
  const q = useGscProperties();
  const data = q.data;
  const properties = data && data.configured && !data.error ? data.properties : [];
  const suggested = suggestGscProperty(properties, domain);
  const listUsable = properties.length > 0;

  let explanation: string | null = null;
  if (q.isError) explanation = "La liste n'a pas pu être lue : saisissez la propriété à la main.";
  else if (data && !data.configured) explanation = "Search Console n'est pas encore configuré (votre prestataire technique peut le faire) : saisissez la propriété à la main.";
  else if (data?.error) explanation = `La liste n'a pas pu être lue (${data.error.replace(/\.$/, "")}) : saisissez la propriété à la main.`;
  else if (data && !listUsable) explanation = "Aucune propriété visible pour le compte de service : saisissez la propriété à la main.";

  const hint = "Au format « sc-domain:exemple.com » ou « https://exemple.com/ ».";

  return (
    <Field id={id} label="Propriété Search Console" optional hint={explanation ?? hint} error={error}>
      {q.isLoading ? (
        <Skeleton className="h-8 w-full pointer-coarse:h-10" aria-label="Chargement des propriétés Search Console" />
      ) : listUsable ? (
        <>
          <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} aria-invalid={error ? true : undefined}>
            <option value="">Aucune</option>
            {value && !properties.some((p) => p.siteUrl === value) && <option value={value}>{value} (saisie manuelle)</option>}
            {suggested && <option value={suggested}>{suggested} — Suggérée</option>}
            {properties
              .filter((p) => p.siteUrl !== suggested)
              .map((p) => (
                <option key={p.siteUrl} value={p.siteUrl}>
                  {p.siteUrl}
                </option>
              ))}
          </NativeSelect>
          {suggested && value !== suggested && (
            <button
              type="button"
              onClick={() => onChange(suggested)}
              className="rounded-sm text-left text-xs break-all text-primary underline-offset-4 pointer-coarse:min-h-11 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Utiliser la propriété suggérée : {suggested}
            </button>
          )}
        </>
      ) : (
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="sc-domain:exemple.com"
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

/** Identifiant de propriété GA4 : saisie libre avec aide. */
export function Ga4Field({ id, value, onChange, error, disabled }: BaseFieldProps) {
  return (
    <Field
      id={id}
      label="Identifiant de propriété GA4"
      optional
      hint="Identifiant numérique de la propriété, dans GA4 > Administration > Informations sur la propriété ; « properties/123456 » est accepté."
      error={error}
    >
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="123456789"
        inputMode="text"
        spellCheck={false}
        autoCapitalize="none"
        autoComplete="off"
        disabled={disabled}
        aria-invalid={error ? true : undefined}
      />
    </Field>
  );
}

/** Site Umami lié : liste des sites d'Umami (ceux déjà liés à un autre site sont désactivés), ou saisie libre. */
export function UmamiWebsiteField({
  id,
  value,
  onChange,
  domain,
  currentSiteId,
  error,
  disabled,
}: BaseFieldProps & { domain: string; currentSiteId?: string }) {
  const q = useUmamiWebsites();
  const data = q.data;
  const websites = data && data.configured && !data.error ? data.websites : [];
  const listUsable = websites.length > 0;
  const suggestion = suggestUmamiWebsite(websites, domain, currentSiteId);

  let explanation: string | null = null;
  if (q.isError) explanation = "La liste n'a pas pu être lue : saisissez l'identifiant du site Umami à la main.";
  else if (data && !data.configured) explanation = "Umami n'est pas encore configuré (votre prestataire technique peut le faire) : saisissez l'identifiant à la main.";
  else if (data?.error) explanation = `La liste n'a pas pu être lue (${data.error.replace(/\.$/, "")}) : saisissez l'identifiant à la main.`;
  else if (data && !listUsable) explanation = "Aucun site trouvé dans Umami : saisissez l'identifiant à la main.";

  return (
    <Field id={id} label="Site Umami lié" optional hint={explanation ?? "Permet de relier les visites mesurées par Umami à ce site."} error={error}>
      {q.isLoading ? (
        <Skeleton className="h-8 w-full pointer-coarse:h-10" aria-label="Chargement des sites Umami" />
      ) : listUsable ? (
        <>
          <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} aria-invalid={error ? true : undefined}>
            <option value="">Aucun</option>
            {value && !websites.some((w) => w.id === value) && <option value={value}>{value} (saisie manuelle)</option>}
            {websites.map((w) => {
              const taken = isUmamiTakenByOther(w, currentSiteId);
              return (
                <option key={w.id} value={w.id} disabled={taken}>
                  {w.name}
                  {w.domain && w.domain !== w.name ? ` — ${w.domain}` : ""}
                  {taken ? " (déjà lié à un autre site)" : suggestion?.id === w.id ? " — Suggéré" : ""}
                </option>
              );
            })}
          </NativeSelect>
          {suggestion && value !== suggestion.id && (
            <button
              type="button"
              onClick={() => onChange(suggestion.id)}
              className="rounded-sm text-left text-xs break-all text-primary underline-offset-4 pointer-coarse:min-h-11 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Utiliser le site suggéré : {suggestion.name}
            </button>
          )}
        </>
      ) : (
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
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

export interface SourcesFieldsProps {
  idPrefix: string;
  values: { gscProperty: string; ga4PropertyId: string; umamiWebsiteId: string };
  domain: string;
  currentSiteId?: string;
  onChange: (key: "gscProperty" | "ga4PropertyId" | "umamiWebsiteId", value: string) => void;
  errors?: Partial<Record<"gscProperty" | "ga4PropertyId" | "umamiWebsiteId", string | null>>;
  disabled?: boolean;
}

/** Les trois champs de sources de données, empilés (formulaire de création). */
export function SourcesFields({ idPrefix, values, domain, currentSiteId, onChange, errors, disabled }: SourcesFieldsProps) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <GscPropertyField
        id={`${idPrefix}-gsc`}
        value={values.gscProperty}
        onChange={(v) => onChange("gscProperty", v)}
        domain={domain}
        error={errors?.gscProperty}
        disabled={disabled}
      />
      <Ga4Field id={`${idPrefix}-ga4`} value={values.ga4PropertyId} onChange={(v) => onChange("ga4PropertyId", v)} error={errors?.ga4PropertyId} disabled={disabled} />
      <UmamiWebsiteField
        id={`${idPrefix}-umami`}
        value={values.umamiWebsiteId}
        onChange={(v) => onChange("umamiWebsiteId", v)}
        domain={domain}
        currentSiteId={currentSiteId}
        error={errors?.umamiWebsiteId}
        disabled={disabled}
      />
    </div>
  );
}
