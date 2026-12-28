"use client";

import { AlertCircle, Check, FileText, Image as ImageIcon, Loader2, X } from "lucide-react";
import { cn } from "cn";
import { etatPastille, formaterTaille, LIBELLES_PIECES, type PieceJointeApi } from "./pieces-jointes-logic";

function Icone({ mime }: { mime: string }) {
  return mime.startsWith("image/") ? <ImageIcon aria-hidden className="size-3.5 shrink-0" /> : <FileText aria-hidden className="size-3.5 shrink-0" />;
}

export interface PastilleProps {
  nom: string;
  taille: number;
  mime?: string;
  piece: PieceJointeApi | null;
  onRetirer?: () => void;
}

/** Pastille d'un fichier : nom, taille, état (icône + texte), retrait possible avant l'envoi. */
export function PastillePiece({ nom, taille, mime, piece, onRetirer }: PastilleProps) {
  const etat = piece ? etatPastille(piece) : { etat: "envoi" as const, libelle: LIBELLES_PIECES.envoiEnCours };
  const Statut = etat.etat === "envoi" || etat.etat === "lecture" ? Loader2 : etat.etat === "echec" ? AlertCircle : Check;
  return (
    <li
      data-etat={etat.etat}
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-full border bg-muted/40 py-1 pr-1.5 pl-2.5 text-xs",
        etat.etat === "echec" && "border-destructive/50",
      )}
    >
      <Icone mime={piece?.mime ?? mime ?? ""} />
      <span className="min-w-0 truncate font-medium" title={nom}>
        {nom}
      </span>
      <span className="shrink-0 text-muted-foreground">{formaterTaille(taille)}</span>
      <span className={cn("inline-flex shrink-0 items-center gap-1", etat.etat === "echec" ? "text-destructive" : "text-muted-foreground")}>
        <Statut aria-hidden className={cn("size-3", (etat.etat === "envoi" || etat.etat === "lecture") && "animate-spin motion-reduce:animate-none")} />
        <span>{etat.libelle}</span>
      </span>
      {onRetirer ? (
        <button
          type="button"
          aria-label={LIBELLES_PIECES.retirer(nom)}
          onClick={onRetirer}
          className="relative inline-flex size-6 shrink-0 pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5 items-center justify-center rounded-full outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      ) : null}
    </li>
  );
}

/** Pastilles des fichiers d'un message déjà envoyé (lecture seule). */
export function PastillesMessage({ pieces }: { pieces: readonly PieceJointeApi[] }) {
  if (pieces.length === 0) return null;
  return (
    <ul aria-label={LIBELLES_PIECES.liste} className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
      {pieces.map((p) => (
        <PastillePiece key={p.id} nom={p.nom} taille={p.taille} piece={p} />
      ))}
    </ul>
  );
}
