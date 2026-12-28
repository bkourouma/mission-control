"use client";
import { useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { OperationsData } from "@/lib/seo/operations/tableau";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import { humaniserDonnees, libelle } from "./labels";
import { verrouiller } from "./verrou";

export const DEJA_ENVOYEE = "Demande déjà envoyée, en attente de la réponse…";
/** Mention près d'un bouton dont la demande est sans réponse, y compris après avoir quitté puis rouvert l'écran. */
export function Attente({ active }: { active: boolean }) {
  return active ? <p role="status" className="type-caption text-muted-foreground">{DEJA_ENVOYEE}</p> : null;
}

type Wire<T> = T extends Date
  ? string
  : T extends Array<infer U>
    ? Wire<U>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T;
export type Data = Wire<OperationsData>;

export const show = (value: string) => libelle(value);
/** Détails JSON affichés à l'écran : aucun code interne brut. */
export const json = (value: unknown) => JSON.stringify(humaniserDonnees(value), null, 2);
export function date(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString("fr-FR") : "Aucune mesure";
}
export function parsed(text: string | null | undefined): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}

export const summaryClass =
  "cursor-pointer rounded-md py-1.5 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring pointer-coarse:min-h-11 pointer-coarse:py-3";
/** Cadre défilant des données brutes. */
export const rawClass =
  "mt-1 max-h-80 max-w-full overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface-sunken p-3 text-xs";
export const helpClass = "type-caption text-muted-foreground";

export function statusVariant(status: string): "destructive" | "success" | "warning" | "secondary" {
  if (/FAIL|ERROR|TIMEOUT/.test(status)) return "destructive";
  if (/^(DONE|SUCCESS|SUCCEEDED|VERIFIED|PASSED)$/.test(status)) return "success";
  if (/RETRY|NEEDS_REVIEW|ROLLED_BACK/.test(status)) return "warning";
  return "secondary";
}
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge variant={statusVariant(status)} className="h-auto whitespace-normal">{label ?? show(status)}</Badge>;
}

/** Bloc de page : titre, explication permanente puis contenu. `bare` : sans carte (contenu déjà encadré). */
export function Panel({
  id,
  titleId,
  title,
  description,
  bare = false,
  children,
}: {
  id?: string;
  titleId: string;
  title: string;
  description?: ReactNode;
  bare?: boolean;
  children: ReactNode;
}) {
  const body = (
    <>
      <div className="space-y-1">
        <h2 id={titleId} className="type-section-title">{title}</h2>
        {description && <div className="type-body max-w-[75ch] text-muted-foreground">{description}</div>}
      </div>
      {children}
    </>
  );
  return (
    <section id={id} aria-labelledby={titleId} className="min-w-0 scroll-mt-4">
      {bare ? (
        <div className="space-y-4">{body}</div>
      ) : (
        <Card>
          <CardContent className="min-w-0 space-y-4">{body}</CardContent>
        </Card>
      )}
    </section>
  );
}

export function Field({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1.5 text-sm font-medium", className)}>
      {label}
      {children}
    </label>
  );
}

/** Case à cocher native : la valeur envoyée par le formulaire (« on ») reste celle attendue. */
export function CheckField({ name, label }: { name: string; label: string }) {
  return (
    <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-11">
      <input type="checkbox" name={name} className="size-4 accent-primary pointer-coarse:size-5" />
      {label}
    </label>
  );
}

/**
 * Bouton qui demande une confirmation explicite avant une action qui modifie des données ou déclenche un traitement.
 * Le dialogue se ferme dès la confirmation : une requête sans réponse ne le laisse jamais sans issue. Une ouverture ne
 * peut envoyer qu'une fois (y compris pendant l'animation de fermeture), et le bouton reste occupé jusqu'à la réponse.
 */
export function ConfirmButton({
  label,
  ariaLabel,
  hint,
  title,
  description,
  disabled,
  enAttente = false,
  variant = "outline",
  onConfirm,
}: {
  label: string;
  ariaLabel?: string;
  hint?: string;
  title: string;
  description: string;
  disabled?: boolean;
  /** Cette demande est déjà partie, peut-être depuis une ouverture précédente de l'écran. */
  enAttente?: boolean;
  variant?: "default" | "outline";
  /** Renvoie la promesse de la requête : le bouton d'origine reste occupé jusqu'à sa fin. */
  onConfirm: () => unknown;
}) {
  const enCours = useRef(new Map<string, Promise<unknown>>());
  const dejaConfirme = useRef(false);
  const [envoi, setEnvoi] = useState(false);
  // Ne renvoie rien : une promesse garderait le dialogue ouvert et sans sortie tant que la requête est en attente.
  const confirmer = (): void => {
    if (dejaConfirme.current || enAttente || enCours.current.size > 0) return;
    dejaConfirme.current = true;
    setEnvoi(true);
    void verrouiller(enCours.current, "confirmation", onConfirm)
      .catch((e: unknown) => toast.error(messageEchec(e, "L'opération a échoué. Réessayez dans un instant.")))
      .finally(() => setEnvoi(false));
  };
  return (
    <>
    <ConfirmDialog
      onOpenChange={(ouvert) => {
        if (ouvert) dejaConfirme.current = false;
      }}
      trigger={
        <Button type="button" variant={variant} disabled={disabled} loading={envoi || enAttente} aria-label={ariaLabel} title={hint}>
          {label}
        </Button>
      }
      title={title}
      description={description}
      confirmLabel={label}
      onConfirm={confirmer}
    />
    <Attente active={envoi || enAttente} />
    </>
  );
}
