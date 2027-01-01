"use client";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { NativeSelect } from "@/components/ui/native-select";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import Link from "next/link";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { libelle } from "./labels";
import { ConfirmButton, DEJA_ENVOYEE, Field, type Data } from "./parts";
import { DiagnosticsSection, PublicationsSection, TodoSection } from "./action-sections";
import { IndexationSection } from "./indexation";
import { CollectionsSection, DeploymentsSection, EffectsSection, EvidenceSection, MetricsSection, PageWatchSection } from "./history-sections";
import { BusinessSourcesSection, FactsSection, GoalsSection, PreparationSection, ScheduleSection } from "./config-sections";
import { creerRegistre } from "./verrou";

export { automaticInspectionText } from "./indexation";

const SECTIONS = [
  ["#a-traiter", "À traiter"],
  ["#publications", "Publications"],
  ["#indexation", "Indexation"],
  ["#historique", "Historique"],
  ["#configuration", "Configuration"],
] as const;

/** Demandes sans réponse. Hors du composant : quitter l'écran puis y revenir les montre toujours en attente. */
const REQUETES = creerRegistre();

export function OperationsScreen({
  sites,
  initialSiteId,
  initialData,
  initialBusinessResult,
}: {
  sites: { id: string; name: string }[];
  /** Site présélectionné (lien « Voir le détail de l'indexation ») ; à défaut, le premier de la liste. */
  initialSiteId?: string;
  /** Données déjà chargées (tests de rendu) ; absentes en usage normal. */
  initialData?: Data;
  /** Résultat déjà obtenu (tests de rendu) ; absent en usage normal. */
  initialBusinessResult?: unknown;
}) {
  const [siteId, setSiteId] = useState(
    initialSiteId && sites.some((s) => s.id === initialSiteId) ? initialSiteId : (sites[0]?.id ?? ""),
  );
  const [data, setData] = useState<Data | null>(initialData ?? null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // Vide au premier rendu du serveur comme du navigateur : seule une action de l'utilisateur remplit le registre.
  const requetes = useSyncExternalStore(REQUETES.abonner, REQUETES.liste, REQUETES.liste).filter((r) => r.site === siteId);
  const busy = requetes.length > 0;
  /** Boutons du site affiché dont la demande attend sa réponse. */
  const attente: ReadonlySet<string> = new Set(requetes.map((r) => r.bouton));
  /** Identité de cette ouverture de l'écran ; `monte` devient faux quand il est quitté. */
  const [ecran] = useState(() => ({}));
  const monte = useRef(true);
  const [refresh, setRefresh] = useState(0);
  const [editorial, setEditorial] = useState<unknown>(null);
  const [businessResults, setBusinessResults] = useState<Readonly<Record<string, unknown>>>({ [siteId]: initialBusinessResult ?? null });
  const businessResult = businessResults[siteId] ?? null;
  /** Site affiché, lisible à l'arrivée d'une réponse. */
  const siteAffiche = useRef(siteId);
  /** Augmente à chaque état du site reçu d'une écriture. */
  const version = useRef(0);
  // Arrivée par un lien « …#indexation » : la section n'existe qu'une fois les données chargées, on y amène l'utilisateur une fois.
  const scrolledToAnchor = useRef(false);
  useEffect(() => {
    if (!data || scrolledToAnchor.current || typeof window === "undefined") return;
    if (window.location.hash !== "#indexation") return;
    scrolledToAnchor.current = true;
    document.getElementById("indexation")?.scrollIntoView({ block: "start" });
  }, [data]);
  useEffect(() => {
    monte.current = true;
    // Demande partie avant que l'écran soit quitté puis rouvert : sa fin recharge les données de l'écran actuel.
    const finir = REQUETES.surFin((r) => {
      if (r.ecran !== ecran && r.site === siteAffiche.current) setRefresh((v) => v + 1);
    });
    return () => {
      monte.current = false;
      finir();
    };
  }, [ecran]);
  useEffect(() => {
    if (!siteId) return;
    const abort = new AbortController();
    const depart = version.current;
    fetch(`/api/seo/sites/${encodeURIComponent(siteId)}/operations`, {
      signal: abort.signal,
    })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        return d;
      })
      .then((d) => {
        if (version.current === depart) setData(d);
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(messageEchec(e, "Les opérations n'ont pas pu être chargées. Réessayez dans un instant."));
      });
    return () => abort.abort();
  }, [siteId, refresh]);
  /**
   * Seul point d'envoi de l'écran. La même demande n'est jamais envoyée deux fois en parallèle ; seul le site concerné est
   * occupé, donc une absence de réponse n'empêche ni de changer de site ni d'actualiser. Une réponse arrivée alors qu'un
   * autre site est affiché, ou après que l'écran a été quitté, est signalée avec le nom de son site et ne remplace pas ce qui
   * est à l'écran. `bouton` désigne la commande à montrer en attente.
   */
  function executer(bouton: string, cle: string, repli: string, action: () => Promise<{ succes?: string; appliquer: () => void }>) {
    const cible = siteId;
    const nom = sites.find((s) => s.id === cible)?.name ?? "Autre site";
    if (REQUETES.contient(cible, cle)) toast.info(DEJA_ENVOYEE);
    return REQUETES.lancer({ site: cible, bouton, ecran }, cle, async () => {
      setError("");
      setNotice("");
      try {
        const { succes, appliquer } = await action();
        const affiche = monte.current && siteAffiche.current === cible;
        if (affiche) appliquer();
        if (succes) {
          if (affiche) setNotice(succes);
          toast.success(affiche ? succes : `${nom} : ${succes}`);
        }
      } catch (e) {
        const message = messageEchec(e, repli);
        const affiche = monte.current && siteAffiche.current === cible;
        if (affiche) setError(message);
        toast.error(affiche ? message : `${nom} : ${message}`);
      }
    });
  }
  function send(action: string, value?: unknown, success?: string, bouton = action) {
    const body = JSON.stringify({ action, value });
    return executer(bouton, `operations:${body}`, "Opération impossible", async () => {
      const r = await fetch(`/api/seo/sites/${encodeURIComponent(siteId)}/operations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error ?? "Opération refusée");
      return {
        succes: success,
        appliquer: () => {
          version.current += 1; // une lecture partie avant cette écriture ne doit plus l'écraser
          setData(result);
        },
      };
    });
  }
  function business(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const form = event ? new FormData(event.currentTarget) : null;
    const cle = `business:${form ? JSON.stringify([...form.entries()]) : "recherche"}`;
    return executer(form ? "SOURCE" : "SOURCES", cle, "Source indisponible", async () => {
      const response = await fetch(`/api/seo/sites/${encodeURIComponent(siteId)}/operations/business`, form ? {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: { kind: form.get("kind"), metric: form.get("metric"), eventName: form.get("eventName"), definition: form.get("definition"), provenanceUrl: form.get("provenanceUrl"), reviewAt: new Date(String(form.get("reviewAt"))).toISOString(), enabled: true } }),
      } : undefined);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Source indisponible");
      // Rangé par site, même si un autre est affiché : une clé de connexion n'est donnée qu'une seule fois.
      setBusinessResults((avant) => ({ ...avant, [siteId]: result }));
      return { succes: form ? "Source métier enregistrée." : "Recherche des sources terminée.", appliquer: () => setRefresh((v) => v + 1) };
    });
  }
  function submit(
    action: string,
    event: FormEvent<HTMLFormElement>,
    build: (f: FormData) => unknown,
  ) {
    event.preventDefault();
    void send(action, build(new FormData(event.currentTarget)), "Enregistrement effectué.");
  }
  function publication(value: unknown, bouton: string) {
    return executer(bouton, `publications:${JSON.stringify(value)}`, "Publication impossible", async () => {
      const response = await fetch(`/api/seo/sites/${encodeURIComponent(siteId)}/operations/publications`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(value),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Publication refusée");
      return {
        succes: "Opération éditoriale effectuée.",
        appliquer: () => {
          setEditorial(result);
          setRefresh((v) => v + 1);
        },
      };
    });
  }
  function inspectUrl(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const url = new FormData(event.currentTarget).get("url");
    return executer("INSPECTION", `indexation:${url}`, "Inspection impossible", async () => {
      const response = await fetch(`/api/seo/${encodeURIComponent(siteId)}/collectes/indexation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Inspection refusée");
      return { succes: "Inspection demandée à Search Console.", appliquer: () => setRefresh((v) => v + 1) };
    });
  }
  function capability(id: string, enabled: boolean) {
    return send(
      "CAPABILITY",
      { capability: id, enabled },
      `${libelle(id)} : ${enabled ? "activée" : "désactivée"}.`,
      `CAPABILITY:${id}`,
    );
  }
  function retry() {
    setError("");
    setRefresh((v) => v + 1);
  }
  return (
    <PageShell aria-busy={busy}>
      <PageHeader
        title="Opérations SEO"
        description="Préparation, mesures, décisions et publications du site choisi."
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setData(null);
                setError("");
                setNotice("");
                setRefresh((v) => v + 1);
              }}
            >
              Actualiser
            </Button>
            <ConfirmButton
              key={siteId}
              label="Vérifier la préparation du site"
              hint="Analyse le site (technologie, accès, blocages) sans rien modifier."
              variant="default"
              disabled={busy || !siteId}
              enAttente={attente.has("QUALIFY")}
              title="Vérifier la préparation du site ?"
              description="Le site sera analysé pour détecter sa technologie et ses accès. Rien ne sera modifié sur le site."
              onConfirm={() => send("QUALIFY", undefined, "Préparation du site vérifiée.")}
            />
          </>
        }
      />
      <div className="space-y-1.5">
        <Field label="Site" className="max-w-sm">
          <NativeSelect
            id="operations-site"
            value={siteId}
            onChange={(e) => {
              siteAffiche.current = e.target.value;
              setData(null);
              setSiteId(e.target.value);
              setError("");
              setNotice("");
              setEditorial(null);
            }}
          >
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <p className="type-caption text-muted-foreground">
          « Vérifier la préparation » analyse la technologie, les accès et les blocages du site, sans le modifier. Les outils reconnus peuvent être reliés automatiquement dans ce tableau de bord.
        </p>
      </div>
      {error && data && <Alert variant="error">{error}</Alert>}
      {error && !data && <ErrorState title="Impossible de charger les opérations" description={error} onRetry={retry} />}
      <div role="status" aria-live="polite" className={notice ? undefined : "sr-only"}>
        {notice && <Alert variant="success" role="none">{notice}</Alert>}
      </div>
      {!sites.length && (
        <EmptyState
          bordered
          title="Aucun site"
          description="Ajoutez un site pour configurer ses opérations."
          action={<Link href="/seo" className={buttonVariants({ variant: "outline" })}>Voir les sites</Link>}
        />
      )}
      {siteId && !data && !error && (
        <div role="status" className="space-y-4">
          <span className="sr-only">Chargement des opérations…</span>
          <Skeleton className="h-32 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      )}
      {data && (
        <>
          <nav aria-label="Sommaire">
            <div className="flex flex-wrap items-center gap-2">
              {SECTIONS.map(([href, label]) => (
                <a key={href} href={href} className={buttonVariants({ variant: "outline", size: "sm", className: "pointer-coarse:min-h-11" })}>
                  {label}
                </a>
              ))}
            </div>
          </nav>
          <TodoSection data={data} />
          <PublicationsSection data={data} busy={busy} attente={attente} editorial={editorial} onPublication={publication} />
          <DiagnosticsSection data={data} />
          <IndexationSection data={data} busy={busy} attente={attente} onInspect={(event) => void inspectUrl(event)} />
          <div id="historique" className="flex min-w-0 scroll-mt-4 flex-col gap-6">
            <p className="type-caption border-b border-border pb-1 font-semibold uppercase tracking-wide text-muted-foreground">Historique</p>
            <MetricsSection data={data} />
            <EffectsSection data={data} siteId={siteId} />
            <CollectionsSection data={data} />
            <PageWatchSection data={data} />
            <DeploymentsSection data={data} />
            <EvidenceSection data={data} />
          </div>
          <div id="configuration" className="flex min-w-0 scroll-mt-4 flex-col gap-6">
            <p className="type-caption border-b border-border pb-1 font-semibold uppercase tracking-wide text-muted-foreground">Configuration</p>
            <PreparationSection data={data} busy={busy} attente={attente} onCapability={capability} />
            <ScheduleSection busy={busy} attente={attente} onSubmit={submit} />
            <BusinessSourcesSection data={data} busy={busy} attente={attente} result={businessResult} onBusiness={business} />
            <FactsSection data={data} busy={busy} attente={attente} onSubmit={submit} />
            <GoalsSection data={data} busy={busy} attente={attente} onSubmit={submit} />
          </div>
        </>
      )}
    </PageShell>
  );
}
