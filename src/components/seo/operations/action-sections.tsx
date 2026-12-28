"use client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { humaniserTexte, libelle } from "./labels";
import { useShowMore } from "./show-more";
import { Attente, ConfirmButton, date, Field, helpClass, json, Panel, parsed, rawClass, show, StatusBadge, summaryClass, type Data } from "./parts";

/** Même plafond que la lecture des recommandations (lib/seo/operations/tableau.ts). */
const MAX_OUVERTES = 12;

type TodoItem = { href: string; kind: "Échec" | "À faire" | "À surveiller"; text: string };

/** Ce qui demande une action, calculé sur les éléments déjà affichés dans la page. */
export function todoItems(data: Data): TodoItem[] {
  const items: TodoItem[] = [];
  const add = (count: number, href: string, kind: TodoItem["kind"], text: string) => {
    if (count > 0) items.push({ href, kind, text: `${text} : ${count}` });
  };
  const blockers = parsed(data.readiness?.blockers);
  add(data.collections.filter((j) => j.status === "FAILED").length, "#collectes", "Échec", "Demandes de collecte échouées");
  add(data.deployments.filter((d) => /FAIL|TIMEOUT/.test(d.state)).length, "#deploiements", "Échec", "Déploiements en échec");
  add(data.schedules.filter((s) => s.lastError).length, "#collectes", "Échec", "Collectes planifiées en erreur");
  add(data.businessSources.filter((s) => s.lastError).length, "#sources-metier", "Échec", "Sources métier en erreur");
  add(data.publications.filter((p) => ["NEEDS_REVIEW", "RETRY"].includes(p.status)).length, "#publications", "À faire", "Publications à revoir ou à reprendre");
  add(data.documents.filter((d) => d.wpStatus !== "publish").length, "#publications", "À faire", "Brouillons validés non publiés");
  add(Array.isArray(blockers) ? blockers.length : 0, "#preparation", "À faire", "Blocages de préparation du site");
  if (!data.readiness) items.push({ href: "#preparation", kind: "À faire", text: "Préparation du site à vérifier" });
  add(data.indexationCoverage.filter((r) => r.signals.length > 0).length, "#indexation", "À surveiller", "Pages avec des points d’attention");
  // La liste chargée est plafonnée : au plafond, le total réel peut être plus élevé.
  const ouvertes = data.diagnostics.length;
  if (ouvertes > 0) {
    items.push({ href: "#diagnostic", kind: "À surveiller", text: `Actions ouvertes (proposées, approuvées ou en échec) : ${ouvertes >= MAX_OUVERTES ? `${MAX_OUVERTES} ou plus` : ouvertes}` });
  }
  return items;
}

export function TodoSection({ data }: { data: Data }) {
  const items = todoItems(data);
  return (
    <Panel id="a-traiter" titleId="op-todo" title="À traiter">
      {!items.length ? (
        <p className="text-sm text-muted-foreground">Aucun échec ni élément en attente parmi ce qui est affiché sur cette page.</p>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((item) => (
            <li key={item.text}>
              <a href={item.href} className="flex flex-wrap items-center gap-2 rounded-md py-2 text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring pointer-coarse:min-h-11">
                <Badge variant={item.kind === "Échec" ? "destructive" : item.kind === "À faire" ? "warning" : "info"}>{item.kind}</Badge>
                <span className="min-w-0 break-words">{item.text}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function PublicationsSection({
  data,
  busy,
  attente,
  editorial,
  onPublication,
}: {
  data: Data;
  busy: boolean;
  attente: ReadonlySet<string>;
  editorial: unknown;
  onPublication: (value: unknown, bouton: string) => unknown;
}) {
  const documents = useShowMore(data.documents, "brouillon", "brouillons");
  const publications = useShowMore(data.publications, "article", "articles");
  return (
    <Panel
      id="publications"
      titleId="op-s8"
      title="Décisions éditoriales et publications"
      description="« Publier après les contrôles » met la page en ligne sur WordPress, visible de tous. « Revenir au brouillon » la retire du site public."
    >
      <form
        className="space-y-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          onPublication({ action: "PLAN", keyword: new FormData(event.currentTarget).get("keyword") }, "PLAN");
        }}
      >
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Requête à travailler" className="flex-1 basis-64">
            <Input name="keyword" required />
          </Field>
          <Button type="submit" variant="outline" loading={attente.has("PLAN")} disabled={busy}>
            Comparer les opportunités
          </Button>
        </div>
        <Attente active={attente.has("PLAN")} />
        <p className={helpClass}>Indique s’il vaut mieux enrichir, relier, fusionner ou créer une page pour cette recherche. Rien n’est publié.</p>
      </form>
      {editorial !== null && (
        <details open className="text-sm">
          <summary className={summaryClass}>Dernier résultat</summary>
          <pre className={rawClass}>{json(editorial)}</pre>
        </details>
      )}
      {data.editorialPlans.length > 0 && (
        <div className="divide-y divide-border">
          {data.editorialPlans.map((plan) => (
            <details className="text-sm" key={plan.id}>
              <summary className={`${summaryClass} break-words`}>
                {plan.keyword} · {show(plan.action)} · valable jusqu’au {date(plan.expiresAt)}
              </summary>
              <p className="break-words">Cible : {plan.targetUrl ?? "à déterminer"}</p>
              <pre className={rawClass}>{json({ pages: parsed(plan.sourceUrls), redirections: parsed(plan.redirects), preuves: parsed(plan.evidence) })}</pre>
            </details>
          ))}
        </div>
      )}
      {!data.documents.length && <p className="text-sm text-muted-foreground">Aucun brouillon WordPress validé disponible.</p>}
      {(data.documents.length > 0 || data.publications.length > 0) && (
        <ul className="divide-y divide-border">
          {documents.visible.map((doc) => (
            <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="min-w-0 break-words text-sm">
                {doc.title} · {libelle(doc.wpStatus)}
              </span>
              <ConfirmButton
                label="Publier après les contrôles"
                ariaLabel={`Publier après les contrôles : ${doc.title}`}
                disabled={busy || doc.wpStatus === "publish"}
                enAttente={attente.has(`PUBLISH:${doc.id}`)}
                title={`Publier « ${doc.title} » sur WordPress ?`}
                description="Les contrôles de qualité s’exécutent d’abord ; la page sera visible publiquement si tout est valide. Vous pourrez revenir au brouillon ensuite."
                onConfirm={() => onPublication({ action: "PUBLISH", documentId: doc.id }, `PUBLISH:${doc.id}`)}
              />
            </li>
          ))}
          {publications.visible.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="flex min-w-0 flex-wrap items-center gap-2 break-words text-sm">
                Article {p.postId}
                <StatusBadge status={p.status} label={libelle(p.status, "publication")} />
                {p.error && <span className="min-w-0 break-words text-destructive">{humaniserTexte(p.error)}</span>}
              </span>
              <ConfirmButton
                label="Revenir au brouillon"
                ariaLabel={`Revenir au brouillon : article ${p.postId}`}
                disabled={busy || !["VERIFIED", "RETRY"].includes(p.status)}
                enAttente={attente.has(`ROLLBACK:${p.id}`)}
                title={`Remettre l’article ${p.postId} en brouillon ?`}
                description="Il ne sera plus visible publiquement."
                onConfirm={() => onPublication({ action: "ROLLBACK", publicationId: p.id }, `ROLLBACK:${p.id}`)}
              />
            </li>
          ))}
        </ul>
      )}
      {(documents.toggle || publications.toggle) && (
        <div className="flex flex-wrap gap-2">
          {documents.toggle}
          {publications.toggle}
        </div>
      )}
    </Panel>
  );
}

export function DiagnosticsSection({ data }: { data: Data }) {
  const diagnostics = useShowMore(data.diagnostics, "action", "actions");
  return (
    <Panel id="diagnostic" titleId="op-s3" title="Diagnostic croisé des actions" description={`Des hypothèses pour chaque action ouverte (proposée, approuvée ou en échec), ${MAX_OUVERTES} au plus, sans attribution de cause.`}>
      {!data.diagnostics.length && <p className="text-sm text-muted-foreground">Aucune recommandation ouverte à diagnostiquer.</p>}
      <div className="divide-y divide-border">
        {diagnostics.visible.map((d) => (
          <details className="text-sm" key={d.id}>
            <summary className={`${summaryClass} break-words`}>
              {d.title} · {show(d.diagnosis?.status ?? "INSUFFICIENT_DATA")}
            </summary>
            <p>
              Hypothèses : {d.hypotheses?.map(show).join(", ") || "Indéterminées"}. Confiance :{" "}
              {d.diagnosis ? `${Math.round(d.diagnosis.confidence * 100)} %` : "Non disponible"}. Aucune attribution causale.
            </p>
            <pre className={rawClass}>{json({ sources: d.diagnosis?.evidence, manques: d.diagnosis?.missing, objectifs: d.business, conflits: d.conflicts })}</pre>
          </details>
        ))}
      </div>
      {diagnostics.toggle}
    </Panel>
  );
}
