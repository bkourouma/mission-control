import type { ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/** Petits champs réutilisés par le formulaire : chacun relie son libellé, son aide et son erreur au contrôle. */

export function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p id={id} role="alert" className="break-words text-sm text-destructive">
      {message}
    </p>
  ) : null;
}

/** Nombre saisi (entier ou montant) avec unité, aide et erreur. */
export function NumberField({
  id,
  label,
  help,
  unit,
  value,
  error,
  decimal,
  disabled,
  onChange,
  extra,
}: {
  id: string;
  label: string;
  help: string;
  unit?: string;
  value: string;
  error?: string;
  decimal?: boolean;
  disabled?: boolean;
  onChange: (v: string) => void;
  extra?: ReactNode;
}) {
  const describedBy = [`${id}-aide`, error ? `${id}-erreur` : null].filter(Boolean).join(" ");
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="leading-snug">
        {label}
      </Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="text"
          inputMode={decimal ? "decimal" : "numeric"}
          autoComplete="off"
          value={value}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className="h-10 w-28 md:h-8"
          onChange={(e) => onChange(e.target.value)}
        />
        {unit && <span className="text-sm text-muted-foreground">{unit}</span>}
      </div>
      <p id={`${id}-aide`} className="max-w-prose break-words text-xs text-muted-foreground">
        {help}
      </p>
      {extra}
      <FieldError id={`${id}-erreur`} message={error} />
    </div>
  );
}

/** Liste de cases à cocher (types d'actions, sources, priorités, efforts). */
export function CheckGroup<T extends string>({
  legend,
  help,
  idPrefix,
  options,
  selected,
  onChange,
}: {
  legend: string;
  help: string;
  idPrefix: string;
  options: { value: T; label: string; hint?: string; locked?: boolean }[];
  selected: readonly T[];
  onChange: (next: T[]) => void;
}) {
  const helpId = `${idPrefix}-aide`;
  return (
    <fieldset className="min-w-0 space-y-2" aria-describedby={helpId}>
      <legend className="text-sm font-medium">{legend}</legend>
      <p id={helpId} className="max-w-prose text-xs text-muted-foreground">
        {help}
      </p>
      <div className="space-y-1">
        {options.map((o) => {
          const id = `${idPrefix}-${o.value}`;
          const checked = !o.locked && selected.includes(o.value);
          return (
            <div key={o.value} className="flex items-start gap-3">
              <Checkbox
                id={id}
                className="mt-1.5"
                checked={checked}
                disabled={o.locked}
                aria-describedby={o.hint ? `${id}-aide` : undefined}
                onCheckedChange={(v) => onChange(v === true ? [...selected.filter((x) => x !== o.value), o.value] : selected.filter((x) => x !== o.value))}
              />
              <div className="min-w-0">
                <Label htmlFor={id} className={cn("min-h-6 py-1 leading-snug pointer-coarse:min-h-10", o.locked && "text-muted-foreground")}>
                  {o.label}
                </Label>
                {o.hint && (
                  <p id={`${id}-aide`} className="break-words text-xs text-muted-foreground">
                    {o.hint}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Interrupteur avec libellé et aide. */
export function SwitchField({
  id,
  label,
  help,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  help: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-3">
      <Switch id={id} size="sm" className="mt-1.5" checked={checked} aria-describedby={`${id}-aide`} onCheckedChange={onChange} />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2">
          <Label htmlFor={id} className="min-h-6 py-1 pointer-coarse:min-h-10">
            {label}
          </Label>
          <span className={cn("text-xs font-medium", checked ? "text-success" : "text-muted-foreground")}>{checked ? "Activé" : "Coupé"}</span>
        </div>
        <p id={`${id}-aide`} className="max-w-prose text-xs text-muted-foreground">
          {help}
        </p>
      </div>
    </div>
  );
}
