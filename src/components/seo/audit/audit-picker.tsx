"use client";

import { useId } from "react";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import { nextSelection, pickerAudits, pickerOptionLabel } from "./compare-logic";
import type { AuditChoiceView } from "./types";

/**
 * Choix de deux audits à comparer parmi les 10 derniers terminés. Composant contrôlé : le parent garde `fromId` et `toId`.
 * Choisir l'audit déjà pris de l'autre côté croise les deux sélections : on ne compare jamais un audit à lui-même.
 */
export function AuditPicker({
  audits,
  fromId,
  toId,
  onChange,
  disabled,
  className,
}: {
  audits: AuditChoiceView[];
  fromId: string;
  toId: string;
  onChange: (fromId: string, toId: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const uid = useId();
  const options = pickerAudits(audits);

  const pick = (changed: "from" | "to", value: string) => {
    const next = nextSelection(changed, value, fromId, toId);
    onChange(next.fromId, next.toId);
  };

  if (options.length < 2) {
    return <p className={cn("text-sm text-muted-foreground", className)}>Il faut au moins deux audits terminés pour les comparer.</p>;
  }

  return (
    <div className={cn("grid gap-3 sm:grid-cols-2", className)}>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${uid}-from`} className="text-xs text-muted-foreground">Audit de départ</label>
        <NativeSelect id={`${uid}-from`} value={fromId} disabled={disabled} onChange={(e) => pick("from", e.target.value)}>
          {options.map((a) => (
            <option key={a.id} value={a.id}>{pickerOptionLabel(a)}</option>
          ))}
        </NativeSelect>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${uid}-to`} className="text-xs text-muted-foreground">Audit comparé</label>
        <NativeSelect id={`${uid}-to`} value={toId} disabled={disabled} onChange={(e) => pick("to", e.target.value)}>
          {options.map((a) => (
            <option key={a.id} value={a.id}>{pickerOptionLabel(a)}</option>
          ))}
        </NativeSelect>
      </div>
    </div>
  );
}
