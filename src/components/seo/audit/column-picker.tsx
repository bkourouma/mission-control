"use client";

import { ChevronDown, ChevronUp, Columns3 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  COLUMN_FIELDS,
  DEFAULT_EXPLORER_COLUMNS,
  MAX_EXPLORER_COLUMNS,
  REQUIRED_COLUMN,
  columnLabel,
  moveColumn,
  normalizeColumns,
  toggleColumn,
  type ExplorerColumnKey,
} from "./columns-logic";

export type ColumnPickerProps = {
  /** Colonnes affichées, dans l'ordre. */
  value: readonly ExplorerColumnKey[];
  onChange: (next: ExplorerColumnKey[]) => void;
  disabled?: boolean;
  /** Menu ouvert au premier rendu (tests, démonstrations). */
  defaultOpen?: boolean;
  className?: string;
};

/** Menu de choix des colonnes de l'explorateur : cases à cocher, ordre modifiable, remise à zéro. Tout au clavier (Échap ferme). */
export function ColumnPicker({ value, onChange, disabled = false, defaultOpen = false, className }: ColumnPickerProps) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const columns = normalizeColumns(value);
  const full = columns.length >= MAX_EXPLORER_COLUMNS;

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const others = COLUMN_FIELDS.filter((f) => !columns.includes(f.key));

  return (
    <div
      ref={rootRef}
      className={cn("relative inline-block", className)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
    >
      <Button
        ref={buttonRef}
        type="button"
        variant="outline"
        disabled={disabled}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        <Columns3 aria-hidden="true" />
        Colonnes ({columns.length})
      </Button>
      {open ? (
        <div
          id={panelId}
          role="group"
          aria-label="Colonnes affichées"
          className="absolute right-0 z-20 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-popover p-2 text-popover-foreground shadow-lg max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-50 max-md:mt-0 max-md:w-full max-md:max-w-none max-md:rounded-b-none max-md:pb-[calc(env(safe-area-inset-bottom)+0.5rem)]"
        >
          <div className="flex items-center justify-between gap-2 px-1 pb-2">
            <p className="text-xs text-muted-foreground">
              {columns.length} sur {MAX_EXPLORER_COLUMNS} colonnes au plus
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={() => onChange(normalizeColumns(DEFAULT_EXPLORER_COLUMNS))}
            >
              Réinitialiser
            </Button>
          </div>
          <ul className="max-h-80 overflow-y-auto overscroll-contain max-md:max-h-[55dvh]">
            {columns.map((key, i) => (
              <li key={key} className="flex items-center gap-1">
                <label className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-muted pointer-coarse:min-h-10">
                  <input
                    type="checkbox"
                    checked
                    disabled={disabled || key === REQUIRED_COLUMN}
                    onChange={() => onChange(toggleColumn(columns, key))}
                    className="size-4 shrink-0 accent-primary pointer-coarse:size-5"
                  />
                  <span className="truncate">{columnLabel(key)}</span>
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Monter la colonne ${columnLabel(key)}`}
                  disabled={disabled || i === 0}
                  onClick={() => onChange(moveColumn(columns, key, -1))}
                >
                  <ChevronUp aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Descendre la colonne ${columnLabel(key)}`}
                  disabled={disabled || i === columns.length - 1}
                  onClick={() => onChange(moveColumn(columns, key, 1))}
                >
                  <ChevronDown aria-hidden="true" />
                </Button>
              </li>
            ))}
            {others.map((f) => (
              <li key={f.key}>
                <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground pointer-coarse:min-h-10">
                  <input
                    type="checkbox"
                    checked={false}
                    disabled={disabled || full}
                    onChange={() => onChange(toggleColumn(columns, f.key))}
                    className="size-4 shrink-0 accent-primary pointer-coarse:size-5"
                  />
                  <span className="truncate">{f.label}</span>
                </label>
              </li>
            ))}
          </ul>
          {full ? <p className="px-2 pt-2 text-xs text-muted-foreground">Limite atteinte : décochez une colonne pour en ajouter une autre.</p> : null}
          <Button type="button" variant="outline" className="mt-2 w-full md:hidden" onClick={() => setOpen(false)}>
            Terminé
          </Button>
        </div>
      ) : null}
    </div>
  );
}
