"use client";

/** Tableau de la liste de désaveu : type, valeur, note, date d'ajout, actions. En cartes sur téléphone. */
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DISAVOW_TYPE_LABELS } from "@/lib/seo/backlinks/disavow";
import type { DisavowEntry } from "./disavow-logic";
import { formatIsoDay } from "./table-logic";

export function DisavowList({
  items,
  pending,
  onEditNote,
  onRemove,
}: {
  items: DisavowEntry[];
  /** Entrées dont le retrait est en cours. */
  pending?: ReadonlySet<string>;
  onEditNote: (entry: DisavowEntry) => void;
  onRemove: (entry: DisavowEntry) => void;
}) {
  return (
    <Table mobileCards>
      <TableCaption className="sr-only">Liste de désaveu</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead title="Domaine entier ou page précise">Type</TableHead>
          <TableHead title="Domaine ou adresse de la page">Valeur</TableHead>
          <TableHead title="Votre mémo : pourquoi cette entrée est dans la liste">Note</TableHead>
          <TableHead title="Date d'ajout à la liste">Ajouté le</TableHead>
          <TableHead>
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((e) => (
          <TableRow key={e.id}>
            <TableCell label="Type">{DISAVOW_TYPE_LABELS[e.type]}</TableCell>
            <TableCell label="Valeur" className="font-medium break-all md:max-w-[18rem]">
              {e.value}
            </TableCell>
            <TableCell label="Note" className={`break-words md:max-w-[18rem] ${e.note ? "" : "text-muted-foreground italic"}`}>
              {e.note ?? "(aucune)"}
            </TableCell>
            <TableCell label="Ajouté le" className="md:whitespace-nowrap">
              {formatIsoDay(e.createdAt)}
            </TableCell>
            <TableCell>
              <div className="flex w-full flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => onEditNote(e)}>
                  <Pencil aria-hidden /> Modifier la note<span className="sr-only"> de {e.value}</span>
                </Button>
                <Button type="button" variant="outline" size="sm" loading={pending?.has(e.id)} onClick={() => onRemove(e)}>
                  <Trash2 aria-hidden /> Retirer<span className="sr-only"> {e.value} de la liste</span>
                </Button>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
