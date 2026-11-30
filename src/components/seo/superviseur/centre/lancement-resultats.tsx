"use client";

import Link from "next/link";
import { CheckCircle2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { CentreActionDto, CentreLancementResultat } from "@/lib/seo/superviseur/centre/types";
import { bilanLancement, libelleResultat } from "./pilotage-logic";
import { lienRubriqueSite } from "./statut-cellule";

interface Props {
  open: boolean;
  action: CentreActionDto | null;
  resultats: CentreLancementResultat[];
  nomSite: (siteId: string) => string;
  onClose: () => void;
}

/** Phrase de synthèse de l'en-tête : « 3 sites lancés sur 4 · 1 refusé ». */
function synthese(resultats: readonly CentreLancementResultat[]): string {
  const b = bilanLancement(resultats);
  const s = (n: number) => (n > 1 ? "s" : "");
  if (b.total === 0) return "Aucun résultat.";
  if (b.refuses === 0) return `${b.lances} site${s(b.lances)} lancé${s(b.lances)} sur ${b.total}.`;
  if (b.lances === 0) return `Aucun site lancé : ${b.refuses} refus.`;
  return `${b.lances} site${s(b.lances)} lancé${s(b.lances)} sur ${b.total} · ${b.refuses} refusé${s(b.refuses)}.`;
}

/** Résultats d'un lancement : une ligne par site, les refus d'abord. */
export function LancementResultats({ open, action, resultats, nomSite, onClose }: Props) {
  // Tri stable : refus d'abord, puis l'ordre d'origine.
  const lignes = resultats.map((r, i) => ({ r, i })).sort((a, b) => Number(a.r.ok) - Number(b.r.ok) || a.i - b.i);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Résultat du lancement{action ? ` : ${action.libelle}` : ""}</DialogTitle>
          <DialogDescription aria-live="polite">{synthese(resultats)}</DialogDescription>
        </DialogHeader>
        <ul className="space-y-2">
          {lignes.map(({ r }) => (
            <li key={r.siteId} className="flex items-start gap-2 rounded-lg border px-3 py-2 text-sm">
              {r.ok ? (
                <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-emerald-600" />
              ) : (
                <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
              )}
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">
                  {nomSite(r.siteId)} <span className="sr-only">{r.ok ? "(lancé)" : "(refusé)"}</span>
                </p>
                <p className={`break-words text-xs ${r.ok ? "text-muted-foreground" : "text-destructive"}`}>{libelleResultat(r)}</p>
                {r.ok && action && (
                  <Link href={lienRubriqueSite(r.siteId, action.rubrique.suffixe)} className="text-xs underline underline-offset-2">
                    Ouvrir le suivi
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            Fermer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
