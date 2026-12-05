"use client";

/** Tableau de la liste de désaveu : type, valeur, note, date d'ajout, actions. */
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DISAVOW_TYPE_LABELS } from "@/lib/seo/backlinks/disavow";
import type { DisavowEntry } from "./disavow-logic";
import { TableFrame, Th } from "./parts";
import { formatIsoDay } from "./table-logic";

export function DisavowList({ items, onEditNote, onRemove }: { items: DisavowEntry[]; onEditNote: (entry: DisavowEntry) => void; onRemove: (entry: DisavowEntry) => void }) {
  return (
    <TableFrame caption="Liste de désaveu" minWidth="min-w-[40rem]">
      <thead className="bg-card shadow-[0_1px_0_var(--border)]">
        <tr>
          <Th title="Domaine entier ou page précise">Type</Th>
          <Th title="Domaine ou adresse de la page">Valeur</Th>
          <Th title="Votre mémo : pourquoi cette entrée est dans la liste">Note</Th>
          <Th title="Date d'ajout à la liste">Ajouté le</Th>
          <Th>
            <span className="sr-only">Actions</span>
          </Th>
        </tr>
      </thead>
      <tbody>
        {items.map((e) => (
          <tr key={e.id} className="border-t border-border align-top">
            <td className="px-3 py-2 whitespace-nowrap">{DISAVOW_TYPE_LABELS[e.type]}</td>
            <td className="max-w-[18rem] px-3 py-2 font-medium break-all">{e.value}</td>
            <td className={`max-w-[18rem] px-3 py-2 break-words ${e.note ? "" : "text-muted-foreground italic"}`}>{e.note ?? "(aucune)"}</td>
            <td className="px-3 py-2 whitespace-nowrap">{formatIsoDay(e.createdAt)}</td>
            <td className="px-3 py-2">
              <div className="flex justify-end gap-1.5">
                <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-10" onClick={() => onEditNote(e)}>
                  <Pencil aria-hidden /> Modifier la note<span className="sr-only"> de {e.value}</span>
                </Button>
                <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-10" onClick={() => onRemove(e)}>
                  <Trash2 aria-hidden /> Retirer<span className="sr-only"> {e.value} de la liste</span>
                </Button>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  );
}
