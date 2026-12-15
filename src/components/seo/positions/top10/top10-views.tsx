"use client";

import { AlertCircle, Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ComparaisonTop10 } from "@/lib/seo/serp-historique/comparaison";
import type { BlocSerp, ReleveTop10 } from "@/lib/seo/serp-historique/types";
import {
  LIBELLES_CLASSE,
  MESSAGE_RELEVE_REDUIT,
  blocsOrdonnes,
  estReduit,
  libelleBlocAvecRang,
  libelleRang,
  libelleRangAbsolu,
  lienSur,
  lignesTableau,
  type ClasseLigne,
} from "./top10-logic";

/** Vues d'affichage de l'onglet « Top 10 » (sans état ni réseau). Tout texte tiers est rendu en texte React, jamais en HTML. */

export function Chargement() {
  return (
    <div role="status" aria-live="polite" className="space-y-2">
      <span className="sr-only">Chargement du top 10…</span>
      <p className="flex items-center gap-2 text-xs text-muted-foreground" aria-hidden="true">
        <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> Chargement du top 10…
      </p>
      <Skeleton className="h-8 w-full" aria-hidden="true" />
      <Skeleton className="h-8 w-full" aria-hidden="true" />
      <Skeleton className="h-8 w-3/4" aria-hidden="true" />
    </div>
  );
}

export function Erreur({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-urgent/40 p-3 text-sm text-urgent">
      <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 break-words">{message}</span>
      <Button type="button" size="sm" variant="outline" onClick={onRetry}>
        Réessayer
      </Button>
    </div>
  );
}

export function Vide({ message }: { message: string }) {
  return <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">{message}</p>;
}

export function MentionReduit({ className }: { className?: string }) {
  return (
    <p role="note" className={`rounded-lg border border-border bg-muted px-3 py-2 text-xs text-foreground ${className ?? ""}`}>
      {MESSAGE_RELEVE_REDUIT}
    </p>
  );
}

const STYLE_LIGNE: Record<ClasseLigne, string> = {
  site: "bg-primary/10 border-l-4 border-l-primary",
  concurrent: "bg-muted/60 border-l-4 border-l-muted-foreground",
  neutre: "border-l-4 border-l-transparent",
};
const STYLE_PASTILLE: Record<Exclude<ClasseLigne, "neutre">, string> = {
  site: "bg-primary text-primary-foreground",
  concurrent: "border border-border bg-secondary text-secondary-foreground",
};

export function Pastille({ classe }: { classe: ClasseLigne }) {
  if (classe === "neutre") return null;
  return <span className={`inline-block shrink-0 rounded-full px-2 py-0.5 text-[0.7rem] font-medium ${STYLE_PASTILLE[classe]}`}>{LIBELLES_CLASSE[classe]}</span>;
}

/** Adresse tierce : lien seulement pour http(s), sinon simple texte. */
export function LienExterne({ url, children, className }: { url: string | null; children: ReactNode; className?: string }) {
  const href = lienSur(url);
  if (!href) return <span className={className}>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={`underline-offset-2 hover:underline focus-visible:underline ${className ?? ""}`}>
      {children}
    </a>
  );
}

/** Ligne des blocs de la page de résultats (AI Overview, Images…). */
export function LigneBlocs({ blocs }: { blocs: readonly BlocSerp[] }) {
  if (blocs.length === 0) return <p className="text-xs text-muted-foreground">Aucun bloc particulier relevé sur cette page de résultats.</p>;
  return (
    <div className="text-xs">
      <p className="mb-1 text-muted-foreground">Blocs de la page de résultats</p>
      <ul className="flex flex-wrap gap-1.5">
        {blocsOrdonnes(blocs).map((b, i) => (
          <li key={`${b.type}-${b.rang ?? "x"}-${i}`} className="rounded-full border border-border bg-background px-2 py-0.5">
            {libelleBlocAvecRang(b)}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TableauTop10({ releve, domainesSite, concurrents, titre }: { releve: ReleveTop10; domainesSite: readonly string[]; concurrents: readonly string[]; titre: string }) {
  const lignes = lignesTableau(releve, domainesSite, concurrents);
  const reduit = estReduit(releve);
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
        <caption className="sr-only">{titre}</caption>
        <thead className="bg-muted text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="w-16 px-3 py-2 font-medium">
              Rang
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Page
            </th>
            <th scope="col" className="w-40 px-3 py-2 font-medium">
              Bloc de la page de résultats
            </th>
          </tr>
        </thead>
        <tbody>
          {lignes.map(({ resultat, classe, blocsAvant }) => (
            <tr key={`${resultat.position}-${resultat.url ?? resultat.domaine}`} className={`border-t border-border align-top ${STYLE_LIGNE[classe]}`}>
              <th scope="row" className="px-3 py-2 font-semibold tabular-nums">
                {libelleRang(resultat.position)}
              </th>
              <td className="min-w-0 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <LienExterne url={resultat.url} className="min-w-0 font-medium break-words">
                    {resultat.titre ?? (reduit ? "Titre non conservé" : "Sans titre")}
                  </LienExterne>
                  <Pastille classe={classe} />
                </div>
                <p className="mt-0.5 text-xs break-all text-muted-foreground">{resultat.domaine}</p>
                {resultat.extrait ? <p className="mt-1 line-clamp-3 text-xs break-words">{resultat.extrait}</p> : null}
              </td>
              <td className="px-3 py-2 text-xs text-muted-foreground">
                {libelleRangAbsolu(resultat.rangAbsolu) || "—"}
                {blocsAvant.length > 0 ? <span className="mt-0.5 block text-foreground">Après : {blocsAvant.join(", ")}</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ListeMouvements({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <div>
      <h5 className="text-xs font-medium">{titre}</h5>
      <ul className="mt-1 space-y-1 text-xs">{children}</ul>
    </div>
  );
}

function Nom({ titre, domaine, url }: { titre: string | null; domaine: string; url: string | null }) {
  return (
    <span className="min-w-0 break-words">
      <LienExterne url={url} className="font-medium">
        {titre ?? domaine}
      </LienExterne>
      {titre ? <span className="text-muted-foreground"> · {domaine}</span> : null}
    </span>
  );
}

export function ComparaisonVue({ comparaison, phrase }: { comparaison: ComparaisonTop10; phrase: string }) {
  const c = comparaison;
  const blocs = (items: { libelle: string; domaines: string[] }[]) =>
    items.map((b, i) => (
      <li key={`${b.libelle}-${i}`}>
        {b.libelle}
        {b.domaines.length > 0 ? <span className="text-muted-foreground"> ({b.domaines.join(", ")})</span> : null}
      </li>
    ));
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium break-words">{phrase}</p>
      {c.comparaisonPartielle ? <MentionReduit /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {c.entrees.length > 0 ? (
          <ListeMouvements titre={`Entrées (${c.entrees.length})`}>
            {c.entrees.map((e) => (
              <li key={`e-${e.url ?? e.domaine}-${e.positionApres}`} className="flex gap-2">
                <span className="w-8 shrink-0 tabular-nums">{libelleRang(e.positionApres)}</span>
                <Nom titre={e.titre} domaine={e.domaine} url={e.url} />
              </li>
            ))}
          </ListeMouvements>
        ) : null}
        {c.sorties.length > 0 ? (
          <ListeMouvements titre={`Sorties (${c.sorties.length})`}>
            {c.sorties.map((e) => (
              <li key={`s-${e.url ?? e.domaine}-${e.positionAvant}`} className="flex gap-2">
                <span className="w-8 shrink-0 tabular-nums">{libelleRang(e.positionAvant)}</span>
                <Nom titre={e.titre} domaine={e.domaine} url={e.url} />
              </li>
            ))}
          </ListeMouvements>
        ) : null}
        {c.gagnantes.length > 0 ? (
          <ListeMouvements titre={`Gagnantes (${c.gagnantes.length})`}>
            {c.gagnantes.map((m) => (
              <li key={`g-${m.url ?? m.domaine}-${m.de}`} className="flex gap-2">
                <span className="shrink-0 tabular-nums">
                  {m.de} → {m.a} <span className="sr-only">(gain de {m.gain} places)</span>
                </span>
                <Nom titre={m.titre} domaine={m.domaine} url={m.url} />
              </li>
            ))}
          </ListeMouvements>
        ) : null}
        {c.perdantes.length > 0 ? (
          <ListeMouvements titre={`Perdantes (${c.perdantes.length})`}>
            {c.perdantes.map((m) => (
              <li key={`p-${m.url ?? m.domaine}-${m.de}`} className="flex gap-2">
                <span className="shrink-0 tabular-nums">
                  {m.de} → {m.a} <span className="sr-only">(perte de {m.perte} places)</span>
                </span>
                <Nom titre={m.titre} domaine={m.domaine} url={m.url} />
              </li>
            ))}
          </ListeMouvements>
        ) : null}
        {c.blocsNouveaux.length > 0 ? <ListeMouvements titre="Blocs nouveaux">{blocs(c.blocsNouveaux)}</ListeMouvements> : null}
        {c.blocsDisparus.length > 0 ? <ListeMouvements titre="Blocs disparus">{blocs(c.blocsDisparus)}</ListeMouvements> : null}
      </div>
    </div>
  );
}
