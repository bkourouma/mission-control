"use client";
import type { FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { humaniserTexte, libelle } from "./labels";
import { useShowMore } from "./show-more";
import { Attente, CheckField, ConfirmButton, date, Field, helpClass, json, Panel, parsed, rawClass, show, summaryClass, type Data } from "./parts";

/** Résultat contenant une clé de connexion ou des valeurs à recopier : affiché tel quel, sans aucune transformation. */
const jsonBrut = (value: unknown) => JSON.stringify(value, null, 2);

export type Submit = (action: string, event: FormEvent<HTMLFormElement>, build: (f: FormData) => unknown) => void;

const CAPABILITIES: { id: string; help: string }[] = [
  { id: "CODE", help: "Permet à l’autonomie de proposer des modifications du code du site. Selon les réglages de fusion, elles peuvent être mises en ligne." },
  { id: "WORDPRESS_PUBLISH", help: "Permet à l’autonomie de publier sur le WordPress du site, visible de tous, des brouillons validés et contrôlés." },
  { id: "DETERMINISTIC_METADATA", help: "Permet de petites corrections ciblées (titre, description, langue d’une page, lien redirigé) sur le code du site." },
];

export function PreparationSection({ data, busy, attente, onCapability }: { data: Data; busy: boolean; attente: ReadonlySet<string>; onCapability: (capability: string, enabled: boolean) => unknown }) {
  const blockers = parsed(data.readiness?.blockers);
  return (
    <Panel id="preparation" titleId="op-s1" title="Préparation et capacités" description="Ce que l’application sait faire sur ce site, et ce qu’elle a le droit de faire seule.">
      <p className="text-sm">
        Autonomie {data.policy.active && !data.policy.paused ? "active" : "suspendue"} · fusions {data.policy.mergeActive ? "autorisées" : "suspendues"}{data.policy.inactiveReason ? ` · ${libelle(data.policy.inactiveReason)}` : ""}
      </p>
      <p className="text-sm">
        {data.readiness ? `${libelle(data.readiness.technology)} · vérifié le ${date(data.readiness.checkedAt)}` : "Qualification à effectuer"}
      </p>
      {Array.isArray(blockers) && blockers.length > 0 && (
        <ul className="space-y-1">
          {(blockers as string[]).map((b) => (
            <li key={b} className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="warning">Blocage</Badge>
              <span className="min-w-0 break-words">{humaniserTexte(b)}</span>
            </li>
          ))}
        </ul>
      )}
      <details className="text-sm">
        <summary className={summaryClass}>Éléments découverts et preuves de rattachement</summary>
        <pre className={rawClass}>{json(parsed(data.readiness?.connections))}</pre>
      </details>
      <ul className="divide-y divide-border">
        {CAPABILITIES.map(({ id, help }) => {
          const current = data.capabilities.find((c) => c.capability === id);
          const name = libelle(id);
          const next = !current?.enabled;
          return (
            <li className="flex flex-wrap items-center justify-between gap-3 py-3" key={id}>
              <div className="min-w-0 flex-1 basis-56">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {name}
                  <Badge variant={current?.enabled ? "success" : "secondary"}>{current?.enabled ? "Activée" : "Désactivée"}</Badge>
                </p>
                <p className={helpClass}>{help}</p>
              </div>
              <ConfirmButton
                label={current?.enabled ? "Désactiver" : "Activer"}
                ariaLabel={`${current?.enabled ? "Désactiver" : "Activer"} : ${name}`}
                disabled={busy}
                enAttente={attente.has(`CAPABILITY:${id}`)}
                title={`${next ? "Activer" : "Désactiver"} « ${name} » pour ce site ?`}
                description={next ? "L’autonomie pourra agir dans ce cadre." : "L’autonomie n’agira plus dans ce cadre."}
                onConfirm={() => onCapability(id, next)}
              />
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

export function ScheduleSection({ busy, attente, onSubmit }: { busy: boolean; attente: ReadonlySet<string>; onSubmit: Submit }) {
  return (
    <Panel
      titleId="op-planif"
      title="Planifier une collecte"
      description="Une planification active relance la collecte toute seule à l’intervalle choisi. Les positions, les backlinks et la visibilité IA peuvent coûter de l’argent, dans la limite du plafond saisi."
    >
      <form
        className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-3"
        onSubmit={(e) =>
          onSubmit("SCHEDULE", e, (f) => ({
            kind: f.get("kind"),
            intervalHours: Number(f.get("interval")),
            maxCostUsd: Number(f.get("cost")),
            enabled: f.get("enabled") === "on",
          }))
        }
      >
        <Field label="Collecte">
          <NativeSelect name="kind">
            <option value="AI_VISIBILITY">Visibilité IA</option>
            <option value="BACKLINKS">Backlinks</option>
            <option value="AUDIT">Audit</option>
            <option value="SPEED">Vitesse</option>
            <option value="POSITIONS">Positions</option>
            <option value="PAGE_PROBE">Pages importantes</option>
          </NativeSelect>
        </Field>
        <Field label="Intervalle en heures">
          <Input name="interval" type="number" min="24" max="2160" defaultValue="168" required />
        </Field>
        <Field label="Plafond par collecte en USD">
          <Input name="cost" type="number" step="0.01" min="0" defaultValue="0" required />
        </Field>
        <CheckField name="enabled" label="Planification active" />
        <Button type="submit" variant="outline" loading={attente.has("SCHEDULE")} disabled={busy} className="sm:justify-self-start">
          Enregistrer
        </Button>
        <Attente active={attente.has("SCHEDULE")} />
      </form>
      <p className={helpClass}>Enregistrer remplace la planification de la collecte choisie. Sans la case cochée, elle est désactivée.</p>
    </Panel>
  );
}

export function BusinessSourcesSection({
  data,
  busy,
  attente,
  result,
  onBusiness,
}: {
  data: Data;
  busy: boolean;
  attente: ReadonlySet<string>;
  result: unknown;
  onBusiness: (event?: FormEvent<HTMLFormElement>) => unknown;
}) {
  return (
    <Panel
      id="sources-metier"
      titleId="op-s4"
      title="Sources des résultats métier"
      description="Un formulaire reçu reste distinct d’un lead qualifié. Les règles de qualification et leur source doivent être explicites. Une absence de collecte ne vaut pas zéro."
    >
      {data.businessSources.length > 0 && (
        <ul className="divide-y divide-border">
          {data.businessSources.map((s) => (
            <li className="space-y-0.5 break-words py-2 text-sm" key={s.id}>
              <p className="font-medium">
                {show(s.metric)} · {show(s.kind)} · {show(s.state)}
              </p>
              <p>{s.definition}</p>
              <p className="text-muted-foreground">
                Couverture : {s.coveredFrom ?? "absente"} → {s.coveredTo ?? "absente"} · total observé : {s.totalCount ?? "non disponible"} · révision : {date(s.reviewAt)}
              </p>
              {s.lastError && <p className="text-destructive">Erreur : {humaniserTexte(s.lastError)}</p>}
            </li>
          ))}
        </ul>
      )}
      <ConfirmButton
        label="Rechercher les sources accessibles"
        disabled={busy}
        enAttente={attente.has("SOURCES")}
        title="Rechercher les sources accessibles ?"
        description="Le système interroge les outils reliés au site et peut créer une clé de connexion, affichée une seule fois."
        onConfirm={() => onBusiness()}
      />
      <details className="text-sm">
        <summary className={summaryClass}>Configurer une source et sa règle</summary>
        <form className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={(e) => onBusiness(e)}>
          <Field label="Origine">
            <NativeSelect name="kind">
              <option value="GA4">Google Analytics</option>
              <option value="CRM">CRM</option>
              <option value="WEBHOOK">Formulaire ou application</option>
            </NativeSelect>
          </Field>
          <Field label="Résultat">
            <NativeSelect name="metric">
              <option value="FORM_SUBMISSIONS">Formulaires reçus</option>
              <option value="QUALIFIED_LEADS">Leads qualifiés</option>
              <option value="SALES">Ventes</option>
              <option value="REGISTRATIONS">Inscriptions</option>
              <option value="ORGANIC_CONVERSIONS">Conversions organiques</option>
            </NativeSelect>
          </Field>
          <Field label="Événement mesuré">
            <Input name="eventName" required maxLength={120} />
          </Field>
          <Field label="Source de la règle">
            <Input name="provenanceUrl" type="url" required />
          </Field>
          <Field label="Définition et condition de réussite" className="sm:col-span-2">
            <Textarea name="definition" required minLength={10} />
          </Field>
          <Field label="Prochaine révision">
            <Input name="reviewAt" type="date" required />
          </Field>
          <Button type="submit" variant="outline" loading={attente.has("SOURCE")} disabled={busy} className="self-end sm:justify-self-start">
            Enregistrer la source validée
          </Button>
          <Attente active={attente.has("SOURCE")} />
        </form>
      </details>
      {result !== null && (
        <details open className="text-sm">
          <summary className={summaryClass}>Résultat de la configuration ou de la recherche</summary>
          <p className={helpClass}>Si une clé de connexion est fournie, elle n’est affichée qu’à sa création et doit rester dans la configuration du serveur concerné.</p>
          <pre className={rawClass}>{jsonBrut(result)}</pre>
        </details>
      )}
    </Panel>
  );
}

export function FactsSection({ data, busy, attente, onSubmit }: { data: Data; busy: boolean; attente: ReadonlySet<string>; onSubmit: Submit }) {
  const facts = useShowMore(data.facts, "fait", "faits");
  return (
    <Panel
      titleId="op-s6"
      title="Base métier validée"
      description="Les informations vérifiées sur votre activité. La publication exige au moins un fait validé et bloque les affirmations interdites."
    >
      <form
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        onSubmit={(e) =>
          onSubmit("FACT", e, (f) => ({
            kind: f.get("kind"),
            statement: f.get("statement"),
            source: f.get("source"),
            reviewAt: f.get("reviewAt"),
            validated: f.get("validated") === "on",
          }))
        }
      >
        <Field label="Type">
          <NativeSelect name="kind">
            {["OFFER", "PRICE", "FEATURE", "MARKET", "REFERENCE", "FORBIDDEN"].map((k) => (
              <option key={k} value={k}>{show(k)}</option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Source HTTPS ou fichier base/">
          <Input name="source" required />
        </Field>
        <Field label="Fait ou affirmation interdite" className="sm:col-span-2">
          <Textarea name="statement" required />
        </Field>
        <Field label="À revoir le">
          <Input name="reviewAt" type="date" required />
        </Field>
        <CheckField name="validated" label="Source vérifiée" />
        <Button type="submit" variant="outline" loading={attente.has("FACT")} disabled={busy} className="sm:justify-self-start">
          Enregistrer le fait
        </Button>
        <Attente active={attente.has("FACT")} />
      </form>
      {data.facts.length > 0 && (
        <ul className="divide-y divide-border">
          {facts.visible.map((f) => (
            <li className="flex flex-wrap items-center gap-2 py-2 text-sm" key={f.id}>
              <Badge variant={f.validatedAt ? "success" : "warning"}>{f.validatedAt ? "Validé" : "À valider"}</Badge>
              <span className="min-w-0 break-words">
                {f.statement} · révision {date(f.reviewAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {facts.toggle}
    </Panel>
  );
}

export function GoalsSection({ data, busy, attente, onSubmit }: { data: Data; busy: boolean; attente: ReadonlySet<string>; onSubmit: Submit }) {
  return (
    <Panel titleId="op-s7" title="Objectifs métier" description="Ce que le référencement doit apporter à ce site. Sert à orienter les diagnostics.">
      <form
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
        onSubmit={(e) =>
          onSubmit("GOAL", e, (f) => ({
            name: f.get("name"),
            metric: f.get("metric"),
            targetValue: f.get("target") ? Number(f.get("target")) : null,
            country: f.get("country") || null,
            language: f.get("language") || null,
            device: f.get("device"),
            pagePath: f.get("path") || null,
            sourceId: f.get("sourceId") || null,
          }))
        }
      >
        <Field label="Nom">
          <Input name="name" required />
        </Field>
        <Field label="Mesure">
          <NativeSelect name="metric">
            <option value="QUALIFIED_LEADS">Leads qualifiés</option>
            <option value="SALES">Ventes</option>
            <option value="REGISTRATIONS">Inscriptions</option>
            <option value="ORGANIC_CONVERSIONS">Conversions organiques</option>
            <option value="FORM_SUBMISSIONS">Formulaires reçus (non qualifiés)</option>
          </NativeSelect>
        </Field>
        <Field label="Source de mesure">
          <NativeSelect name="sourceId">
            <option value="">Association automatique si prouvée</option>
            {data.businessSources.filter((s) => s.enabled).map((s) => (
              <option key={s.id} value={s.id}>{show(s.metric)} · {show(s.kind)} · {s.eventName}</option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Cible">
          <Input name="target" type="number" min="0" />
        </Field>
        <Field label="Pays ISO (2 ou 3 lettres)">
          <Input name="country" maxLength={3} placeholder="ci" />
        </Field>
        <Field label="Langue">
          <Input name="language" placeholder="fr" />
        </Field>
        <Field label="Appareil">
          <NativeSelect name="device">
            <option value="ALL">Tous</option>
            <option value="MOBILE">Mobile</option>
            <option value="DESKTOP">Ordinateur</option>
            <option value="TABLET">Tablette</option>
          </NativeSelect>
        </Field>
        <Field label="Parcours ou page">
          <Input name="path" placeholder="/demander-demo" />
        </Field>
        <Button type="submit" variant="outline" loading={attente.has("GOAL")} disabled={busy} className="self-end sm:justify-self-start">
          Enregistrer l’objectif
        </Button>
        <Attente active={attente.has("GOAL")} />
      </form>
      {data.goals.length > 0 && (
        <ul className="divide-y divide-border">
          {data.goals.map((g) => (
            <li className="break-words py-2 text-sm" key={g.id}>
              {g.name} · {show(g.metric)} · cible {g.targetValue ?? "à définir"}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
