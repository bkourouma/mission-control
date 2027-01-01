"use client";

import type { ReactNode } from "react";
import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Briques du formulaire de surcharge : un choix « comme le réglage général » ou « personnalisé », puis la saisie. */

const RADIO = "size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const ROW = "flex min-h-9 items-center gap-2 text-sm pointer-coarse:min-h-11";

/** Case d'option (radio natif avec son libellé cliquable). */
export function RadioOption({
  name,
  checked,
  disabled,
  onSelect,
  children,
}: {
  name: string;
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <label className={ROW}>
      <input type="radio" name={name} className={RADIO} checked={checked} disabled={disabled} onChange={onSelect} />
      <span className="min-w-0">{children}</span>
    </label>
  );
}

export interface OverrideShellProps {
  /** Ancre facultative du bloc (lien depuis l'état en tête de section). */
  anchorId?: string;
  label: string;
  hint?: string;
  /** Valeur héritée, déjà en français : « activé », « 5 par jour »… */
  inherited: string;
  custom: boolean;
  disabled: boolean;
  error?: string;
  /** Réglage qui autorise une mise en ligne automatique : bordure d'avertissement. */
  risky?: boolean;
  onCustomChange: (custom: boolean) => void;
  /** Saisie, affichée seulement en mode personnalisé. */
  children: ReactNode;
}

/** Bloc d'un réglage : héritage ou valeur propre au site. */
export function OverrideShell({ anchorId, label, hint, inherited, custom, disabled, error, risky, onCustomChange, children }: OverrideShellProps) {
  const uid = useId();
  const hintId = `${uid}-hint`;
  const errId = `${uid}-err`;
  return (
    <fieldset id={anchorId} className={cn("min-w-0 scroll-mt-24 space-y-1 rounded-lg border p-3", risky ? "border-2 border-warning/60" : "border-border")} aria-describedby={[hint ? hintId : "", error ? errId : ""].join(" ").trim() || undefined}>
      <legend className="px-1 text-sm font-medium">{label}</legend>
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      <RadioOption name={`${uid}-mode`} checked={!custom} disabled={disabled} onSelect={() => onCustomChange(false)}>
        Comme le réglage général <span className="text-muted-foreground">({inherited})</span>
      </RadioOption>
      <RadioOption name={`${uid}-mode`} checked={custom} disabled={disabled} onSelect={() => onCustomChange(true)}>
        Personnalisé pour ce site
      </RadioOption>
      {custom && <div className="space-y-2 pl-1 pt-1 sm:pl-6">{children}</div>}
      {error && (
        <p id={errId} role="alert" className="break-words text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** Choix Oui / Non d'un réglage personnalisé. */
export function BoolChoice({
  yesLabel,
  noLabel,
  value,
  disabled,
  onChange,
}: {
  yesLabel: string;
  noLabel: string;
  value: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  const uid = useId();
  return (
    <div role="radiogroup" className="space-y-0.5">
      <RadioOption name={`${uid}-bool`} checked={value} disabled={disabled} onSelect={() => onChange(true)}>
        {yesLabel}
      </RadioOption>
      <RadioOption name={`${uid}-bool`} checked={!value} disabled={disabled} onSelect={() => onChange(false)}>
        {noLabel}
      </RadioOption>
    </div>
  );
}

export interface CheckOption<T extends string> {
  value: T;
  label: string;
  /** Option non modifiable (jamais cochée) et la raison affichée. */
  lockedNote?: string;
}

/** Liste de cases à cocher ; une option verrouillée reste visible mais désactivée. */
export function CheckList<T extends string>({
  options,
  value,
  disabled,
  onChange,
}: {
  options: readonly CheckOption<T>[];
  value: readonly T[];
  disabled: boolean;
  onChange: (next: T[]) => void;
}) {
  const uid = useId();
  const toggle = (v: T, on: boolean) => onChange(options.map((o) => o.value).filter((x) => (x === v ? on : value.includes(x))));
  return (
    <div className="space-y-0.5">
      {options.map((o) => {
        const id = `${uid}-${o.value}`;
        const locked = Boolean(o.lockedNote);
        return (
          <div key={o.value} className={ROW}>
            <Checkbox id={id} checked={!locked && value.includes(o.value)} disabled={disabled || locked} onCheckedChange={(c) => toggle(o.value, c === true)} />
            <Label htmlFor={id} className="min-w-0 py-1 font-normal">
              {o.label}
              {o.lockedNote && <span className="block text-xs text-muted-foreground">{o.lockedNote}</span>}
            </Label>
          </div>
        );
      })}
    </div>
  );
}
