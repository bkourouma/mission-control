"use client";

/** Section « Exceptions par site » : règles propres à un site, avec ajout d'une exception. */
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type { CentreActionId, CentreRegleAuto } from "@/lib/seo/superviseur/centre/types";
import { RegleLigne } from "./automatisations-regle-ligne";
import {
  actionsDisponiblesPourSite,
  type DefAuto,
  exceptionsDeSite,
  fusionnerRegle,
  regleGlobaleDe,
  regleParDefaut,
} from "./automatisations-logic";
import { type CentreSiteRef, siteLabel } from "./centre-sites";

interface Brouillon {
  siteId: string;
  actionId: CentreActionId;
}

function RetourAuDefaut() {
  const id = useId();
  return (
    <div className="text-right">
      <Button type="button" variant="outline" size="sm" disabled aria-describedby={id}>
        Retour au défaut
      </Button>
      <p id={id} className="mt-1 max-w-48 text-xs text-muted-foreground">
        Bientôt disponible : la suppression d&apos;une exception n&apos;est pas encore possible. Vous pouvez pour l&apos;instant la désactiver.
      </p>
    </div>
  );
}

export function ExceptionsSection({
  regles,
  defs,
  sites,
}: {
  regles: readonly CentreRegleAuto[];
  defs: readonly DefAuto[];
  sites: readonly CentreSiteRef[] | undefined;
}) {
  const uid = useId();
  const [ouvert, setOuvert] = useState(false);
  const [site, setSite] = useState("");
  const [action, setAction] = useState("");
  const [brouillons, setBrouillons] = useState<Brouillon[]>([]);

  const parId = new Map(defs.map((d) => [d.id, d]));
  const existantes = exceptionsDeSite(regles);
  // Les brouillons comptent comme des exceptions déjà prises pour éviter les doublons.
  const prises: CentreRegleAuto[] = [
    ...regles,
    ...brouillons.map((b) => ({ ...regleParDefaut(parId.get(b.actionId) ?? defs[0], b.siteId), actionId: b.actionId })),
  ];
  const sitesChoix = (sites ?? []).filter((s) => !s.archived);
  const actionsChoix = site ? actionsDisponiblesPourSite(prises, site, defs) : [];
  const actionValide = actionsChoix.some((a) => a.id === action);

  const creer = () => {
    if (!site || !actionValide) return;
    setBrouillons((b) => [...b, { siteId: site, actionId: action as CentreActionId }]);
    setAction("");
    setOuvert(false);
  };

  const retirerBrouillon = (b: Brouillon) =>
    setBrouillons((l) => l.filter((x) => !(x.siteId === b.siteId && x.actionId === b.actionId)));

  const aucune = existantes.length === 0 && brouillons.length === 0;

  return (
    <section aria-labelledby={`${uid}-titre`} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${uid}-titre`} className="text-base font-semibold">
          Exceptions par site
        </h2>
        <Button type="button" variant="outline" aria-expanded={ouvert} onClick={() => setOuvert((o) => !o)}>
          Ajouter une exception
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Une exception remplace la règle globale pour un site et une action précis.
      </p>

      {ouvert && (
        <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-site`}>Site</Label>
            <NativeSelect
              id={`${uid}-site`}
              value={site}
              onChange={(e) => {
                setSite(e.target.value);
                setAction("");
              }}
            >
              <option value="">Choisir un site…</option>
              {sitesChoix.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
            {sites === undefined && <p className="text-xs text-muted-foreground">La liste des sites n&apos;a pas pu être chargée.</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-action`}>Action</Label>
            <NativeSelect id={`${uid}-action`} value={action} disabled={!site} onChange={(e) => setAction(e.target.value)} aria-describedby={`${uid}-aide`}>
              <option value="">Choisir une action…</option>
              {actionsChoix.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.libelle}
                </option>
              ))}
            </NativeSelect>
            <p id={`${uid}-aide`} className="text-xs text-muted-foreground">
              {site && actionsChoix.length === 0 ? "Ce site a déjà une exception pour chaque action." : "Les actions déjà personnalisées pour ce site n'apparaissent pas."}
            </p>
          </div>
          <Button type="button" disabled={!site || !actionValide} onClick={creer}>
            Créer
          </Button>
        </div>
      )}

      {aucune ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          Aucune exception : tous les sites suivent la règle globale. Ajoutez une exception pour qu&apos;un site ait sa propre fréquence, son propre plafond ou sa propre activation.
        </p>
      ) : (
        <ul className="space-y-3">
          {existantes.map((r) => {
            const def = parId.get(r.actionId);
            if (!def || r.siteId === null) return null;
            const globale = regleGlobaleDe(regles, r.actionId);
            const { regle, origine } = fusionnerRegle(globale, r, def);
            return (
              <RegleLigne
                key={`${r.siteId}:${r.actionId}:${JSON.stringify(r)}`}
                def={def}
                siteId={r.siteId}
                initiale={regle}
                origine={origine}
                titre={`${siteLabel(sites, r.siteId)} · ${def.libelle}`}
                actionsSupplementaires={<RetourAuDefaut />}
              />
            );
          })}
          {brouillons.map((b) => {
            const def = parId.get(b.actionId);
            if (!def) return null;
            const { regle } = fusionnerRegle(regleGlobaleDe(regles, b.actionId), undefined, def);
            return (
              <RegleLigne
                key={`brouillon:${b.siteId}:${b.actionId}`}
                def={def}
                siteId={b.siteId}
                initiale={{ ...regle, siteId: b.siteId, prochaineExecution: null, derniereExecution: null, echecsConsecutifs: 0 }}
                origine="site"
                nouvelle
                titre={`${siteLabel(sites, b.siteId)} · ${def.libelle} (nouvelle exception, à enregistrer)`}
                onSaved={() => retirerBrouillon(b)}
                actionsSupplementaires={
                  <Button type="button" variant="ghost" size="sm" onClick={() => retirerBrouillon(b)}>
                    Annuler
                  </Button>
                }
              />
            );
          })}
        </ul>
      )}
    </section>
  );
}
