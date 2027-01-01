"use client";

import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import type { RankDevice } from "@/lib/seo/rank-types";
import { RANK_DEVICES } from "@/lib/seo/rank-types";
import type { LectureTop10 } from "@/lib/seo/serp-historique/lecture";
import { fetchTop10, top10ErrorMessage } from "./top10-api";
import {
  RELECTURE_DUREE_MS,
  RELECTURE_INTERVALLE_MS,
  SEMAINES_AFFICHEES,
  cleReleve,
  comparerSelection,
  datesDisponibles,
  estReduit,
  etatVue,
  libelleAppareil,
  messageVide,
  selectionnerReleves,
} from "./top10-logic";
import { Top10ReleveNow } from "./top10-releve-now";
import { Top10Reglage } from "./top10-reglage";
import { Chargement, ComparaisonVue, Erreur, LigneBlocs, MentionReduit, TableauTop10, Vide } from "./top10-views";

interface Resultat {
  cle: string;
  lecture: LectureTop10 | null;
  erreur: string | null;
}

const CLASSE_SELECT = "h-8 max-w-full pointer-coarse:h-10 rounded-lg border border-input bg-background px-2 text-sm";

/** Contenu de l'onglet « Top 10 » : données chargées à l'ouverture de l'onglet (monté seulement quand il est actif). */
export function Top10Panel({ siteId, keywordId, readOnly }: { siteId: string; keywordId: string; readOnly: boolean }) {
  const ids = useId();
  const [appareil, setAppareil] = useState<RankDevice>("desktop");
  const [resultat, setResultat] = useState<Resultat | null>(null);
  const [rechargement, setRechargement] = useState(0);
  const [relectureJusqua, setRelectureJusqua] = useState(0);
  const [cleAffichee, setCleAffichee] = useState<string | null>(null);
  const [cleAvant, setCleAvant] = useState<string | null>(null);
  const [cleApres, setCleApres] = useState<string | null>(null);

  const cle = `${siteId}|${keywordId}|${appareil}`;

  useEffect(() => {
    const controller = new AbortController();
    fetchTop10(siteId, { motCleId: keywordId, appareil, semaines: SEMAINES_AFFICHEES }, controller.signal)
      .then((lecture) => {
        if (!controller.signal.aborted) setResultat({ cle, lecture, erreur: null });
      })
      .catch((err) => {
        if (!controller.signal.aborted) setResultat({ cle, lecture: null, erreur: top10ErrorMessage(err) });
      });
    return () => controller.abort();
  }, [siteId, keywordId, appareil, cle, rechargement]);

  // Après un lancement, les résultats arrivent en quelques minutes : relecture toutes les 8 s pendant 3 minutes.
  useEffect(() => {
    if (relectureJusqua === 0) return;
    const timer = setInterval(() => {
      if (Date.now() >= relectureJusqua) {
        clearInterval(timer);
        return;
      }
      setRechargement((n) => n + 1);
    }, RELECTURE_INTERVALLE_MS);
    return () => clearInterval(timer);
  }, [relectureJusqua]);

  const actuel = resultat && resultat.cle === cle ? resultat : null;
  const lecture = actuel?.lecture ?? null;
  const releves = lecture?.releves ?? null;
  const etat = etatVue({ chargement: actuel === null, erreur: actuel?.erreur ?? null, releves });

  const reessayer = useCallback(() => {
    setResultat(null);
    setRechargement((n) => n + 1);
  }, []);

  function changerAppareil(next: RankDevice) {
    setAppareil(next);
    setCleAffichee(null);
    setCleAvant(null);
    setCleApres(null);
  }

  const selection = releves ? selectionnerReleves(releves, appareil, { cleAffichee, cleAvant, cleApres }) : null;
  const dates = releves ? datesDisponibles(releves, appareil) : [];
  const comparaison = selection ? comparerSelection(selection) : null;
  const cleAfficheeEff = selection?.affiche ? cleReleve(selection.affiche) : "";
  const cleAvantEff = selection?.avant ? cleReleve(selection.avant) : "";
  const cleApresEff = selection?.apres ? cleReleve(selection.apres) : "";
  const titreTableau = lecture ? `Top 10 Google pour « ${lecture.motCle.requete} », ${libelleAppareil(appareil).toLowerCase()}` : "Top 10 Google";

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <fieldset className="min-w-0">
          <legend className="mb-1 text-xs text-muted-foreground">Appareil</legend>
          <div className="inline-flex gap-1 rounded-lg bg-muted p-[3px]">
            {RANK_DEVICES.map((d) => (
              <label
                key={d}
                className={`cursor-pointer rounded-md px-3 py-1 text-sm font-medium pointer-coarse:py-2 has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50 ${appareil === d ? "bg-background text-foreground shadow-sm" : "text-foreground/70"}`}
              >
                <input type="radio" name={`${ids}-appareil`} value={d} checked={appareil === d} onChange={() => changerAppareil(d)} className="sr-only" />
                {libelleAppareil(d)}
              </label>
            ))}
          </div>
        </fieldset>
        {lecture ? (
          <div className="min-w-0 text-sm">
            <p className="text-xs text-muted-foreground">Lieu suivi</p>
            <p className="break-words">{lecture.motCle.libelleLieu ?? "Lieu du site"}</p>
          </div>
        ) : null}
        {dates.length > 0 ? (
          <div className="min-w-0">
            <label htmlFor={`${ids}-date`} className="mb-1 block text-xs text-muted-foreground">
              Relevé affiché
            </label>
            <select id={`${ids}-date`} className={CLASSE_SELECT} value={cleAfficheeEff} onChange={(e) => setCleAffichee(e.target.value)}>
              {dates.map((d) => (
                <option key={d.cle} value={d.cle}>
                  {d.libelle}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={reessayer} disabled={etat === "chargement"}>
          <RefreshCw data-icon="inline-start" /> Actualiser
        </Button>
      </div>

      <Top10ReleveNow siteId={siteId} keywordId={keywordId} readOnly={readOnly} onLaunched={() => setRelectureJusqua(Date.now() + RELECTURE_DUREE_MS)} />

      {etat === "chargement" ? <Chargement /> : null}
      {etat === "erreur" ? <Erreur message={actuel?.erreur ?? ""} onRetry={reessayer} /> : null}
      {etat === "vide" ? <Vide message={messageVide(lecture?.reglage ?? null)} /> : null}
      {etat === "donnees" && lecture && selection?.affiche ? (
        <div className="space-y-4">
          {estReduit(selection.affiche) ? <MentionReduit /> : null}
          <TableauTop10 releve={selection.affiche} domainesSite={lecture.domainesSite} concurrents={lecture.concurrents} titre={titreTableau} />
          <LigneBlocs blocs={selection.affiche.blocs} />

          <section aria-labelledby={`${ids}-cmp`} className="space-y-2 rounded-lg border border-border p-3">
            <h4 id={`${ids}-cmp`} className="text-sm font-medium">
              Comparer deux dates
            </h4>
            {dates.length >= 2 ? (
              <div className="flex flex-wrap gap-3">
                <div>
                  <label htmlFor={`${ids}-avant`} className="mb-1 block text-xs text-muted-foreground">
                    Avant
                  </label>
                  <select id={`${ids}-avant`} className={CLASSE_SELECT} value={cleAvantEff} onChange={(e) => setCleAvant(e.target.value)}>
                    {selection.avant ? null : <option value="">Aucun relevé précédent</option>}
                    {dates.map((d) => (
                      <option key={d.cle} value={d.cle}>
                        {d.libelle}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor={`${ids}-apres`} className="mb-1 block text-xs text-muted-foreground">
                    Après
                  </label>
                  <select id={`${ids}-apres`} className={CLASSE_SELECT} value={cleApresEff} onChange={(e) => setCleApres(e.target.value)}>
                    {dates.map((d) => (
                      <option key={d.cle} value={d.cle}>
                        {d.libelle}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : null}
            <div aria-live="polite">
              {comparaison ? <ComparaisonVue comparaison={comparaison.comparaison} phrase={comparaison.phrase} /> : <p className="text-sm text-muted-foreground">Un seul relevé pour l&apos;instant : la comparaison sera possible au prochain relevé.</p>}
            </div>
          </section>
        </div>
      ) : null}

      {lecture ? <Top10Reglage key={lecture.reglage} siteId={siteId} mode={lecture.reglage} readOnly={readOnly} /> : null}
    </div>
  );
}
