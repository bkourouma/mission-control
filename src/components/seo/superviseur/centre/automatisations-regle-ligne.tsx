"use client";

/**
 * Ligne d'édition d'une règle d'automatisation (globale ou d'exception par site), factorisée pour les deux sections.
 * Le brouillon vit dans la ligne ; le parent la remonte (`key`) quand la règle enregistrée change.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import type { CentreActionId, CentreReglesReponse, CentreRegleAuto } from "@/lib/seo/superviseur/centre/types";
import { exitLabel } from "@/components/seo/actions/sending-note";
import { creerVerrou } from "../verrou";
import { deleteCentreRegle, saveCentreRegle } from "./api";
import { messageErreur } from "./centre-erreurs";
import {
  aChange,
  aDesErreurs,
  type DefAuto,
  estPayante,
  formatDateRegle,
  formVersCorps,
  FREQUENCE_PERSO,
  FREQUENCES,
  type FormRegle,
  type OrigineRegle,
  libelleCout,
  libelleOrigine,
  messageBlocageActivation,
  peutActiver,
  regleVersForm,
  remplacerRegle,
  retirerRegle,
  REGLES_QUERY_KEY,
  RELANCES_MAX,
  RELANCES_MIN,
  validerForm,
  varianteBadgeCout,
  heuresDuForm,
  libelleFrequence,
  resumeEffet,
} from "./automatisations-logic";

export interface RegleLigneProps {
  def: DefAuto;
  /** `null` = règle globale. */
  siteId: string | null;
  /** Règle de départ (enregistrée, fusionnée ou par défaut). */
  initiale: CentreRegleAuto;
  origine: OrigineRegle;
  /** Titre de la ligne (nom de l'action, éventuellement précédé du site). */
  titre: ReactNode;
  /** Sites visés, pour la phrase qui décrit l'effet (ex. « sur tous vos sites »). */
  portee?: string;
  /** Pas encore enregistrée : le bouton reste actif même sans modification. */
  nouvelle?: boolean;
  /** Contenu supplémentaire à droite du titre (ex. « Retour au défaut »). */
  actionsSupplementaires?: ReactNode;
  onSaved?: (regle: CentreRegleAuto) => void;
}

export function RegleLigne({ def, siteId, initiale, origine, titre, portee = "sur les sites concernés", nouvelle = false, actionsSupplementaires, onSaved }: RegleLigneProps) {
  const uid = useId();
  const id = (s: string) => `${uid}-${s}`;
  const client = useQueryClient();
  const depart = regleVersForm(initiale);
  const [form, setForm] = useState<FormRegle>(depart);
  const [erreurServeur, setErreurServeur] = useState<string | null>(null);
  const payante = estPayante(def.cout);
  const [verrou] = useState(creerVerrou);

  const erreurs = validerForm(form, def);
  const modifie = nouvelle || aChange(depart, form);
  const blocage = messageBlocageActivation(def);
  const interrupteurBloque = payante && !form.active && !peutActiver(form, def);

  const set = (patch: Partial<FormRegle>) => {
    setErreurServeur(null);
    setForm((f) => ({ ...f, ...patch }));
  };

  const mutation = useMutation({
    mutationFn: () => saveCentreRegle(formVersCorps(siteId, def.id, form, def)),
    onSuccess: ({ regle }) => {
      client.setQueryData<CentreReglesReponse>(REGLES_QUERY_KEY, (ancien) => ({ regles: remplacerRegle(ancien?.regles ?? [], regle) }));
      setErreurServeur(null);
      toast.success(`Règle enregistrée : ${def.libelle}.`);
      onSaved?.(regle);
    },
    onError: (err) => setErreurServeur(messageErreur(err, "L'enregistrement a échoué. Réessayez.")),
    onSettled: () => verrou.liberer(),
  });

  const peutEnregistrer = modifie && !aDesErreurs(erreurs) && !mutation.isPending;
  const erreurId = id("erreur");
  const blocageId = id("blocage");

  return (
    <li className="space-y-3 rounded-xl border bg-card p-3 shadow-xs sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <h3 className="type-card-title break-words">{titre}</h3>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={payante ? "warning" : varianteBadgeCout(def.cout)}>{payante ? `Payant · ${libelleCout(def.cout)}` : libelleCout(def.cout)}</Badge>
            <Badge variant="outline">{libelleOrigine(origine)}</Badge>
            {heuresDuForm(form) !== null && <span className="text-xs text-muted-foreground">{libelleFrequence(heuresDuForm(form) as number)}</span>}
          </div>
        </div>
      </div>

      <p className="rounded-lg bg-surface-sunken px-3 py-2 text-sm">{resumeEffet(form, def, portee)}</p>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 sm:col-span-1 sm:block sm:space-y-1.5">
          <Label htmlFor={id("actif")}>
            Automatisation
            {/* Le nom accessible de l'interrupteur vient de ce libellé : sans suffixe, les sept interrupteurs porteraient le même nom. */}
            <span className="sr-only"> : {typeof titre === "string" ? titre : def.libelle}</span>
          </Label>
          <div className="flex items-center gap-2">
            <Switch
              id={id("actif")}
              aria-label={`Activer l'automatisation : ${def.libelle}`}
              aria-describedby={interrupteurBloque ? blocageId : undefined}
              checked={form.active}
              disabled={interrupteurBloque}
              onCheckedChange={(c: boolean) => set({ active: c })}
            />
            <span className="text-sm">{form.active ? "Active" : "Inactive"}</span>
          </div>
        </div>

        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={id("freq")}>Fréquence</Label>
          <NativeSelect
            id={id("freq")}
            value={form.frequence}
            onChange={(e) => set({ frequence: e.target.value })}
            aria-invalid={erreurs.intervalle ? true : undefined}
            aria-describedby={erreurs.intervalle ? id("freq-err") : undefined}
          >
            {FREQUENCES.map((f) => (
              <option key={f.value} value={f.value}>
                {f.libelle}
              </option>
            ))}
            <option value={FREQUENCE_PERSO}>Personnalisé…</option>
          </NativeSelect>
          {form.frequence === FREQUENCE_PERSO && (
            <div className="space-y-1">
              <Label htmlFor={id("heures")}>Intervalle en heures (1 à 8760)</Label>
              <Input
                id={id("heures")}
                inputMode="numeric"
                value={form.heuresPerso}
                onChange={(e) => set({ heuresPerso: e.target.value })}
                aria-invalid={erreurs.intervalle ? true : undefined}
                aria-describedby={erreurs.intervalle ? id("freq-err") : undefined}
              />
            </div>
          )}
          {erreurs.intervalle && (
            <p id={id("freq-err")} className="text-xs text-destructive">
              {erreurs.intervalle}
            </p>
          )}
        </div>

        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={id("plafond")}>Plafond par lancement ($)</Label>
          {payante ? (
            <>
              <Input
                id={id("plafond")}
                inputMode="decimal"
                placeholder="ex. 2,50"
                value={form.plafond}
                onChange={(e) => set({ plafond: e.target.value })}
                aria-invalid={erreurs.plafond ? true : undefined}
                aria-describedby={erreurs.plafond ? id("plafond-err") : undefined}
              />
              {erreurs.plafond && (
                <p id={id("plafond-err")} className="text-xs text-destructive">
                  {erreurs.plafond}
                </p>
              )}
            </>
          ) : (
            <Input id={id("plafond")} value="" placeholder="Aucun (gratuit)" disabled readOnly />
          )}
        </div>

        <div className="col-span-2 space-y-1.5 sm:col-span-1">
          <div className="flex items-center gap-2">
            <Checkbox
              id={id("relance")}
              checked={form.relanceAuto}
              onCheckedChange={(c: boolean) => set({ relanceAuto: c })}
            />
            <Label htmlFor={id("relance")}>Relancer après un échec</Label>
          </div>
          <div className="flex items-center justify-between gap-2 sm:block sm:space-y-1.5">
            <Label htmlFor={id("nb")} className="text-xs text-muted-foreground">
              Nombre de relances ({RELANCES_MIN} à {RELANCES_MAX})
            </Label>
            <Input
              id={id("nb")}
              className="w-20 sm:w-full"
            inputMode="numeric"
            value={form.maxRelances}
            disabled={!form.relanceAuto}
            onChange={(e) => set({ maxRelances: e.target.value })}
            aria-invalid={erreurs.relances ? true : undefined}
            aria-describedby={erreurs.relances ? id("nb-err") : undefined}
            />
          </div>
          {erreurs.relances && (
            <p id={id("nb-err")} className="text-xs text-destructive">
              {erreurs.relances}
            </p>
          )}
        </div>
      </div>

      {interrupteurBloque && (
        <p id={blocageId} className="text-sm text-muted-foreground">
          {blocage}
        </p>
      )}
      {erreurs.activation && (
        <p role="alert" className="text-sm text-destructive">
          {erreurs.activation}
        </p>
      )}

      <dl className="grid grid-cols-3 gap-x-3 text-xs">
        <div>
          <dt className="text-muted-foreground">Prochaine exécution</dt>
          <dd>{formatDateRegle(initiale.prochaineExecution)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Dernière exécution</dt>
          <dd>{formatDateRegle(initiale.derniereExecution)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Échecs consécutifs</dt>
          <dd className={initiale.echecsConsecutifs > 0 ? "font-medium text-destructive" : undefined}>
            {initiale.echecsConsecutifs > 0 ? `${initiale.echecsConsecutifs} (à surveiller)` : "0"}
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-start gap-3">
        <Button type="button" disabled={!peutEnregistrer} onClick={() => verrou.prendre() && mutation.mutate()} aria-describedby={erreurServeur ? erreurId : undefined}>
          {mutation.isPending ? "Enregistrement…" : "Enregistrer"}
        </Button>
        {modifie && !nouvelle && <p className="text-sm text-warning">Modifications non enregistrées : elles ne s&apos;appliquent qu&apos;après « Enregistrer ».</p>}
        {nouvelle && <p className="text-sm text-warning">Rien ne change tant que vous n&apos;avez pas enregistré.</p>}
        {actionsSupplementaires ? <div className="ml-auto max-w-full">{actionsSupplementaires}</div> : null}
      </div>
      {erreurServeur && (
        <p id={erreurId} role="alert" className="text-sm text-destructive">
          {erreurServeur}
        </p>
      )}
    </li>
  );
}

/**
 * Bouton « Retour au défaut » en deux temps (confirmation accessible au clavier) : supprime la règle enregistrée.
 * `siteId` null = règle globale (retour au comportement par défaut) ; sinon exception de site (retour à la règle globale).
 */
export function RetourAuDefautBouton({ actionId, siteId, libelle }: { actionId: CentreActionId; siteId: string | null; libelle: string }) {
  const uid = useId();
  const client = useQueryClient();
  const [confirmer, setConfirmer] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [verrou] = useState(creerVerrou);

  const mutation = useMutation({
    mutationFn: () => deleteCentreRegle(actionId, siteId),
    onSuccess: () => {
      client.setQueryData<CentreReglesReponse>(REGLES_QUERY_KEY, (ancien) => ({ regles: retirerRegle(ancien?.regles ?? [], actionId, siteId) }));
      setConfirmer(false);
      setErreur(null);
      toast.success(siteId === null ? `Règle globale supprimée : ${libelle}.` : `Exception supprimée : ${libelle}.`);
    },
    onError: (err) => setErreur(messageErreur(err, "La suppression a échoué. Réessayez.")),
    onSettled: () => verrou.liberer(),
  });

  const texte =
    siteId === null
      ? "La règle globale enregistrée sera supprimée : l'action reprendra son comportement par défaut."
      : "L'exception de ce site sera supprimée : il suivra de nouveau la règle globale (ou le comportement par défaut).";

  return (
    <div className="max-w-64 text-right">
      {!confirmer ? (
        <Button type="button" variant="outline" size="sm" aria-label={`Retour au défaut : ${libelle}`} loading={mutation.isPending} onClick={() => setConfirmer(true)}>
          Retour au défaut
        </Button>
      ) : (
        <div role="group" aria-labelledby={`${uid}-q`} className="space-y-2">
          <p id={`${uid}-q`} className="text-xs text-muted-foreground">
            {texte}
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" autoFocus onClick={() => { setConfirmer(false); setErreur(null); }}>
              {exitLabel(mutation.isPending)}
            </Button>
            <Button type="button" variant="destructive" size="sm" disabled={mutation.isPending} onClick={() => verrou.prendre() && mutation.mutate()}>
              {mutation.isPending ? "Suppression…" : "Confirmer"}
            </Button>
          </div>
        </div>
      )}
      {erreur && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {erreur}
        </p>
      )}
    </div>
  );
}
